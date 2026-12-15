/**
 * What a plugin's viewer may ask about the item it was opened for (PEN-296 T3, API v1): its
 * files (list, read, write, delete, rename) and which of them others changed, its own storage
 * (`penmoss-data.json`), and the app's toasts, notes and links. Each call is checked here; the
 * frame is trusted with nothing it didn't ask for by name. It never gets or sends the item's Yjs:
 * that holds its comments and what kind it is, which a raw update could read or forge (A1820).
 * Every platform's host runs this same code; only what a `ui.*` call does is the platform's
 * ([UiActions]).
 */
import { parseDeepLinkUrl } from '@penmoss/core/penmoss-links';
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import {
  deleteItemFile,
  ItemFileError,
  readItemFiles,
  readItemText,
  renameItemFile,
  validItemPath,
  writeItemAttachment,
  writeItemText,
} from '@penmoss/model/item';
import { liveFiles } from './live-files';
import { readTitle } from '@penmoss/model/note';
import type * as Y from '@y/y';

const STORAGE = 'penmoss-data.json';

/** The biggest file a frame may add. */
const MAX_UPLOAD = 20 * 1024 * 1024;

/** The longest link a frame may ask to open. */
const MAX_LINK = 2000;

/** Each file's text or attachment, to tell which ones a change touched. */
function fileStamps(doc: Y.Doc): Map<string, string> {
  return new Map(
    readItemFiles(doc).map((file) => [
      file.path,
      file.kind === 'text' ? `t:${file.text}` : `a:${file.attachment}`,
    ]),
  );
}

/** The paths whose file was added, changed or removed between two stamps. */
function changedPaths(before: Map<string, string>, after: Map<string, string>): string[] {
  const paths = new Set<string>();
  for (const [path, stamp] of after) if (before.get(path) !== stamp) paths.add(path);
  for (const path of before.keys()) if (!after.has(path)) paths.add(path);
  return [...paths].sort();
}

function stringParam(params: unknown, name: string): string {
  const value = (params as Record<string, unknown> | null)?.[name];
  if (typeof value !== 'string') throw new FrameError('bad_request', `${name} must be a string`);
  return value;
}

function path(params: unknown): string {
  const value: string = stringParam(params, 'path');
  if (validItemPath(value)) return value;
  throw new FrameError('bad_request', 'That isn’t a path in this item');
}

function fileCall<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof ItemFileError) throw new FrameError('bad_request', error.message);
    throw error;
  }
}

/** A frame's own data, kept in the item as `penmoss-data.json` (a page's `penmoss.storage`). */
export function storageHandlers(doc: Y.Doc, origin: object = {}): Record<string, Handler> {
  return {
    'storage.get': () => {
      const text = readItemText(doc, STORAGE);
      if (text === null) return null;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    },
    'storage.set': (params) => {
      const value = (params as { value?: unknown } | null)?.value;
      const text = JSON.stringify(value ?? null, null, 2);
      if (text.length > 1_000_000)
        throw new FrameError('bad_request', 'Storage holds at most 1 MB');
      fileCall(() => writeItemText(doc, STORAGE, text, origin));
      return null;
    },
  };
}

/**
 * What the app does for a frame's `ui.*` calls, on each platform; each takes checked values.
 * `openLink` asks first, naming the link (a frame could otherwise send the item's words to any
 * site in a URL), and ignores further links while it asks.
 */
export interface UiActions {
  readonly toast: (text: string, tone: 'done' | 'error') => void;
  readonly openNote: (id: string) => void;
  readonly openLink: (url: string) => void;
}

/** The `ui.*` calls: a toast, a note opened by its id, a web link in the browser. */
export function uiHandlers(ui: UiActions): Record<string, Handler> {
  return {
    'ui.toast': (params) => {
      const text = stringParam(params, 'text').slice(0, 200);
      const tone = (params as { tone?: unknown }).tone === 'error' ? 'error' : 'done';
      ui.toast(text, tone);
      return null;
    },
    'ui.openNote': (params) => {
      const id = stringParam(params, 'id');
      if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id))
        throw new FrameError('bad_request', 'That isn’t a note id');
      ui.openNote(id);
      return null;
    },
    'ui.openLink': (params) => {
      const url = stringParam(params, 'url');
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new FrameError('bad_request', 'Only web links open');
      }
      const isPenmossNote =
        parsed.protocol === 'penmoss:' && parseDeepLinkUrl(url)?.kind === 'note';
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && !isPenmossNote)
        throw new FrameError('bad_request', 'Only web links open');
      if (url.length > MAX_LINK) throw new FrameError('bad_request', 'That link is too long');
      ui.openLink(url);
      return null;
    },
  };
}

/** The calls about the item, and the events that follow it; `dispose` stops the events. */
export function itemApi(
  doc: Y.Doc,
  ui: UiActions,
  /** Keeps a file's bytes as an attachment, where this platform can: `attachments/<hash>.<ext>`. */
  store?: (bytes: Uint8Array, ext: string) => Promise<string>,
): {
  readonly handlers: Record<string, Handler>;
  readonly started: (frame: StartedFrame) => void;
  readonly dispose: () => void;
} {
  const frames = new Set<StartedFrame>();
  // This frame's own edits, so they aren't echoed back to it (another frame still hears them).
  const origin = {};
  const live = liveFiles(doc, origin);
  let title = readTitle(doc);
  let stamps = fileStamps(doc);
  const onUpdate = (_update: Uint8Array, by: unknown) => {
    const now = readTitle(doc);
    if (now !== title) {
      title = now;
      for (const frame of frames) frame.emit('item.meta', { title: now });
    }
    if (frames.size === 0) return;
    const next = fileStamps(doc);
    const paths = changedPaths(stamps, next);
    stamps = next;
    // Its own writes aren't news to it; a change outside the files (comments) isn't its to see.
    if (by === origin || paths.length === 0) return;
    for (const frame of frames) frame.emit('item.files', { paths });
  };
  doc.on('update', onUpdate);
  const handlers: Record<string, Handler> = {
    'item.files.list': () =>
      readItemFiles(doc).map((file) =>
        file.kind === 'text'
          ? { path: file.path, kind: 'text', size: file.text.length }
          : { path: file.path, kind: 'attachment', attachment: file.attachment },
      ),
    'item.files.read': (params) => {
      const text = readItemText(doc, path(params));
      if (text === null) throw new FrameError('not_found', 'No such text file in this item');
      return text;
    },
    'item.files.write': (params) => {
      const at = path(params);
      const text = stringParam(params, 'text');
      fileCall(() => writeItemText(doc, at, text, origin));
      return null;
    },
    'item.files.delete': (params) => fileCall(() => deleteItemFile(doc, path(params), origin)),
    'item.files.rename': (params) => {
      const from = stringParam(params, 'from');
      const to = stringParam(params, 'to');
      fileCall(() => renameItemFile(doc, from, to, origin));
      return null;
    },
    'item.files.upload': async (params) => {
      const at = path(params);
      const bytes = (params as { bytes?: unknown }).bytes;
      if (!(bytes instanceof Uint8Array))
        throw new FrameError('bad_request', 'bytes must be bytes');
      if (bytes.length > MAX_UPLOAD)
        throw new FrameError('bad_request', 'A file holds at most 20 MB');
      if (!store) throw new FrameError('failed', 'Files can’t be added here.');
      const ext = /\.([a-z0-9]{1,10})$/i.exec(at)?.[1]?.toLowerCase() ?? 'bin';
      const ref = await store(bytes, ext);
      fileCall(() => writeItemAttachment(doc, at, ref, origin));
      return null;
    },
    ...live.handlers,
    ...storageHandlers(doc, origin),
    ...uiHandlers(ui),
    'frame.problem': () => null,
  };
  return {
    handlers,
    started: (frame) => {
      if (frames.size === 0) stamps = fileStamps(doc);
      frames.add(frame);
      live.started(frame);
    },
    dispose: () => {
      doc.off('update', onUpdate);
      live.dispose();
      frames.clear();
    },
  };
}
