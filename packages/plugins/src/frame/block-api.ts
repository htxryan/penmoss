/**
 * A plug-in's block editor (PEN-296 T10, P10): the full-window frame that makes or edits one of
 * its blocks, a picture linked to its source file. The app opens it with the block's source (or
 * none, for a new one); the frame gives back the source and its picture when the app's Done asks
 * (`block.finish`), or cancels. The app stores both as attachments and points the note's picture
 * at them; the frame never touches the note. Every platform's host runs this same code.
 */
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import type { BlockPicture } from '../manifest';
import { uiHandlers, type UiActions } from './item-api';

/** The most a block's source or picture may weigh. */
const MAX_BLOCK_BYTES = 50 * 1024 * 1024;
/** The most a file the frame saves (Save To…, Export Image…) may weigh. */
const MAX_SAVE_BYTES = 100 * 1024 * 1024;

/** What Done gives back: the source, its picture, and the picture's alt text if it says. */
export interface BlockResult {
  readonly source: Uint8Array;
  readonly picture: Uint8Array;
  readonly alt: string | null;
}

/** What the app does for a block editor, on each platform. */
export interface BlockActions {
  /** The frame is saving (its Done is busy), or has finished. */
  readonly saving: (busy: boolean) => void;
  /** Done: the source and its picture, checked; the editor closes once they're stored. */
  readonly done: (result: BlockResult) => Promise<void>;
  /** The frame closed itself without a change (a new block left empty). */
  readonly cancel: () => void;
  /**
   * What the editor shows now, in words for assistive technology (`Rectangle tool, 2 shapes`): the
   * app puts it on its dialog.
   */
  readonly status?: (text: string) => void;
  /** Save To… and Export Image…: a file the person picks a place for; absent where there are none. */
  readonly saveFile?: (file: { name: string; type: string; bytes: Uint8Array }) => void;
}

function bytesParam(params: unknown, name: string): Uint8Array {
  const value = (params as Record<string, unknown> | null)?.[name];
  if (!(value instanceof Uint8Array)) throw new FrameError('bad_request', `${name} must be bytes`);
  return value;
}

const startsWith = (bytes: Uint8Array, at: number, ascii: string) =>
  [...ascii].every((char, i) => bytes[at + i] === char.charCodeAt(0));

/** Whether `bytes` are a picture of `type`: its signature, or an SVG's root element. */
export function isPicture(bytes: Uint8Array, type: BlockPicture): boolean {
  switch (type) {
    case 'png':
      return bytes[0] === 0x89 && startsWith(bytes, 1, 'PNG\r\n\u001a\n');
    case 'webp':
      return startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WEBP');
    case 'svg': {
      const head = new TextDecoder().decode(bytes.subarray(0, 4096)).trimStart();
      return /^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(
        head,
      );
    }
  }
}

/** A file name a frame may save under: its own words, no folders, an extension. */
function fileName(params: unknown): string {
  const value = (params as Record<string, unknown> | null)?.['name'];
  if (typeof value !== 'string') throw new FrameError('bad_request', 'name must be a string');
  const name = value
    .replace(/[/\\:*?"<>|]/g, '-')
    .replace(/\p{Cc}/gu, '-')
    .replace(/^[.\s-]+/, '')
    .trim()
    .slice(0, 120);
  if (!/\.[A-Za-z0-9]{1,10}$/.test(name) || name.startsWith('.'))
    throw new FrameError('bad_request', 'A file name needs a name and an extension');
  return name;
}

/** The block editor's calls, and the event that asks it to finish. */
export function blockApi(options: {
  /** What it opens: the source's bytes (null for a new block), its title, the app's mode. */
  readonly open: {
    readonly source: Uint8Array | null;
    readonly title: string;
    readonly dark: boolean;
  };
  readonly picture: BlockPicture;
  readonly actions: BlockActions;
  readonly ui: UiActions;
}): {
  readonly handlers: Record<string, Handler>;
  readonly started: (frame: StartedFrame) => void;
  /** The app's Done: the frame answers with `block.done`, or `block.cancel`. */
  readonly finish: () => boolean;
} {
  const { actions } = options;
  const ui = uiHandlers(options.ui);
  let frame: StartedFrame | null = null;
  let finished = false;
  const handlers: Record<string, Handler> = {
    'block.open': () => ({
      source: options.open.source,
      title: options.open.title,
      dark: options.open.dark,
      picture: options.picture,
      saveFile: actions.saveFile !== undefined,
    }),
    'block.saving': (params) => {
      actions.saving((params as { saving?: unknown } | null)?.saving === true);
      return null;
    },
    'block.done': async (params) => {
      if (finished) throw new FrameError('bad_request', 'This block is already done');
      const source = bytesParam(params, 'source');
      const picture = bytesParam(params, 'picture');
      if (source.length > MAX_BLOCK_BYTES || picture.length > MAX_BLOCK_BYTES)
        throw new FrameError('bad_request', 'A block holds at most 50 MB');
      if (!isPicture(picture, options.picture))
        throw new FrameError('bad_request', `The picture must be ${options.picture.toUpperCase()}`);
      const alt = (params as { alt?: unknown }).alt;
      finished = true;
      try {
        await actions.done({
          source,
          picture,
          alt: typeof alt === 'string' && alt.trim() ? alt.trim().slice(0, 200) : null,
        });
      } catch (error) {
        finished = false;
        throw error;
      }
      return null;
    },
    'block.status': (params) => {
      const text = (params as { text?: unknown } | null)?.text;
      if (typeof text !== 'string') throw new FrameError('bad_request', 'text must be a string');
      actions.status?.(text.replace(/\s+/g, ' ').trim().slice(0, 200));
      return null;
    },
    'block.cancel': () => {
      if (!finished) {
        finished = true;
        actions.cancel();
      }
      return null;
    },
    // A toast, and a link in the block opened once asked (A1820); never another note.
    'ui.toast': ui['ui.toast']!,
    'ui.openLink': ui['ui.openLink']!,
    'ui.saveFile': (params) => {
      if (!actions.saveFile) throw new FrameError('not_allowed', 'Files can’t be saved here');
      const name = fileName(params);
      const bytes = bytesParam(params, 'bytes');
      if (bytes.length > MAX_SAVE_BYTES)
        throw new FrameError('bad_request', 'That file is too big');
      const type = (params as { type?: unknown }).type;
      actions.saveFile({
        name,
        bytes,
        type:
          typeof type === 'string' && /^[a-z]+\/[a-z0-9.+-]+$/i.test(type)
            ? type
            : 'application/octet-stream',
      });
      return null;
    },
    'frame.problem': () => null,
  };
  return {
    handlers,
    started: (started) => {
      frame = started;
    },
    finish: () => {
      if (!frame || finished) return false;
      frame.emit('block.finish');
      return true;
    },
  };
}
