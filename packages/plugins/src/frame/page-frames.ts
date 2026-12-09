/**
 * Page frames (PEN-296 T3, P5): a viewer with the contentFrames permission asks for a frame that
 * runs its item's own files (`frames.page`), and gets the runner URL to put in an iframe of its
 * own. The page is started by the app, not by the viewer: it says hello to the app's window with
 * its own token, which the viewer never sees, so the viewer can't take the page's port. A page
 * is sealed (no network) until T7 lets a page ask for hosts.
 */
import { readItemFiles, readItemText } from '@penmoss/model/item';
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import type { FrameHost } from '@penmoss/plugin-runner/host';
import type { FrameTheme } from '@penmoss/plugin-runner/protocol';
import type * as Y from '@y/y';
import { storageHandlers } from './item-api';

/** A page's entry when its page.json names none. */
const DEFAULT_ENTRY = 'index.html';
/** The page frames one viewer keeps; an older one's port closes. */
const MAX_PAGE_FRAMES = 4;

/** The entry page.json names, if it names a file the page has. */
function entryOf(doc: Y.Doc): string {
  const text = readItemText(doc, 'page.json');
  if (text) {
    try {
      const entry = (JSON.parse(text) as { entry?: unknown }).entry;
      if (typeof entry === 'string' && readItemText(doc, entry) !== null) return entry;
    } catch {
      // A page.json that doesn't parse names nothing: the default entry.
    }
  }
  return DEFAULT_ENTRY;
}

/** Where a page was scrolled, to open its next frame there (a reload keeps its place). */
function scrollOf(params: unknown): { scroll?: { x: number; y: number } } {
  const at = (params as { scroll?: { x?: unknown; y?: unknown } } | null)?.scroll;
  const x = at?.x;
  const y = at?.y;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x + y)) return {};
  return { scroll: { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) } };
}

/** A runner URL and its token, signed by the platform for a frame; null where frames can't run. */
export type FrameSigner = (request: {
  readonly kind: 'plugin' | 'page';
  readonly network: readonly string[];
  readonly frames: boolean;
  /** A shipped plug-in's folder on the app's origin, its files loaded by URL (P11). */
  readonly assets?: string;
}) => Promise<{ readonly url: string; readonly token: string } | null>;

/** What a platform gives its frames: its host, its signer, its theme and attachments' bytes. */
export interface FramePlatform {
  readonly host: () => FrameHost;
  readonly sign: FrameSigner;
  readonly theme: () => FrameTheme;
  /** An attachment's bytes (`attachments/<sha256>.<ext>`), or null when this device lacks it. */
  readonly attachment: (ref: string) => Promise<Uint8Array | null>;
  /** Keeps bytes as an attachment, `attachments/<sha256>.<ext>`; absent where it can't. */
  readonly store?: (bytes: Uint8Array, ext: string) => Promise<string>;
}

/** The page's files as the runner takes them: text as UTF-8, attachments' bytes. */
async function pageFiles(platform: FramePlatform, doc: Y.Doc): Promise<[string, Uint8Array][]> {
  const encoder = new TextEncoder();
  const files: [string, Uint8Array][] = [];
  for (const file of readItemFiles(doc)) {
    if (file.kind === 'text') {
      files.push([file.path, encoder.encode(file.text)]);
    } else {
      const bytes = await platform.attachment(file.attachment);
      if (bytes) files.push([file.path, bytes]);
    }
  }
  return files;
}

/**
 * The `frames.page` call for a viewer, and `dispose`, which ends every page frame it made. Each
 * page's problems (errors, refused requests) reach the viewer as `page.problem` events.
 */
export function pageFrames(options: {
  readonly platform: FramePlatform;
  readonly doc: Y.Doc;
  readonly item: { readonly id: string; readonly kind: string; readonly title: string };
  readonly allowed: boolean;
  readonly viewer: () => StartedFrame | null;
}): { readonly handlers: Record<string, Handler>; readonly dispose: () => void } {
  // The newest few: a viewer that reloads its page makes a new frame each time.
  const made: (() => void)[] = [];
  const handlers: Record<string, Handler> = {
    'frames.page': async (params) => {
      if (!options.allowed) {
        throw new FrameError('not_allowed', 'It needs Show Content of Its Own.');
      }
      const { platform } = options;
      const signed = await platform.sign({ kind: 'page', network: [], frames: false });
      if (!signed) throw new FrameError('failed', 'Pages can’t open here.');
      const undo = platform.host().expect(signed.token, {
        start: {
          kind: 'page',
          entry: entryOf(options.doc),
          files: await pageFiles(platform, options.doc),
          theme: platform.theme(),
          context: { item: options.item },
          ...scrollOf(params),
        },
        handlers: {
          ...storageHandlers(options.doc),
          'frame.problem': (problem) => {
            options.viewer()?.emit('page.problem', problem);
            return null;
          },
          'frame.scroll': (at) => {
            const scroll = scrollOf({ scroll: at }).scroll;
            if (scroll) options.viewer()?.emit('page.scroll', scroll);
            return null;
          },
        },
      });
      made.push(undo);
      if (made.length > MAX_PAGE_FRAMES) made.shift()?.();
      return { url: signed.url };
    },
  };
  return {
    handlers,
    dispose: () => {
      for (const undo of made.splice(0)) undo();
    },
  };
}
