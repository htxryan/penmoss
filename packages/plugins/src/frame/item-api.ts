/**
 * What a plug-in's viewer may ask about the item it was opened for (PEN-296 T3, API v1): its
 * files (list, read, write, delete, rename), its Yjs state and updates both ways, its own
 * storage (`penmoss-data.json`), and the app's toasts, notes and links. Each call is checked
 * here; the frame is trusted with nothing it didn't ask for by name. Every platform's host runs
 * this same code; only what a `ui.*` call does is the platform's ([UiActions]).
 */
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import {
  deleteItemFile,
  ItemFileError,
  readItemFiles,
  readItemText,
  renameItemFile,
  validItemPath,
  writeItemText,
} from '@penmoss/model/item';
import { readTitle } from '@penmoss/model/note';
import * as Y from '@y/y';

/** The frame's own origin for its edits, so its updates aren't echoed back to it. */
const FRAME_ORIGIN = Symbol('plugin frame');

const STORAGE = 'penmoss-data.json';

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
export function storageHandlers(doc: Y.Doc): Record<string, Handler> {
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
      fileCall(() => writeItemText(doc, STORAGE, text, FRAME_ORIGIN));
      return null;
    },
  };
}

/** What the app does for a frame's `ui.*` calls, on each platform; each takes checked values. */
export interface UiActions {
  readonly toast: (text: string, tone: 'done' | 'error') => void;
  readonly openNote: (id: string) => void;
  readonly openLink: (url: string) => void;
}

/** The `ui.*` calls: a toast, a note opened by its id, a web link in the browser. */
function uiHandlers(ui: UiActions): Record<string, Handler> {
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
      if (!/^https?:\/\//i.test(url)) throw new FrameError('bad_request', 'Only web links open');
      ui.openLink(url);
      return null;
    },
  };
}

/** The calls about the item, and the events that follow it; `dispose` stops the events. */
export function itemApi(
  doc: Y.Doc,
  ui: UiActions,
): {
  readonly handlers: Record<string, Handler>;
  readonly started: (frame: StartedFrame) => void;
  readonly dispose: () => void;
} {
  const frames = new Set<StartedFrame>();
  let title = readTitle(doc);
  const onUpdate = (update: Uint8Array, origin: unknown) => {
    const now = readTitle(doc);
    if (now !== title) {
      title = now;
      for (const frame of frames) frame.emit('item.meta', { title: now });
    }
    if (origin === FRAME_ORIGIN) return;
    for (const frame of frames) frame.emit('item.update', update);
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
      fileCall(() => writeItemText(doc, at, text, FRAME_ORIGIN));
      return null;
    },
    'item.files.delete': (params) =>
      fileCall(() => deleteItemFile(doc, path(params), FRAME_ORIGIN)),
    'item.files.rename': (params) => {
      const from = stringParam(params, 'from');
      const to = stringParam(params, 'to');
      fileCall(() => renameItemFile(doc, from, to, FRAME_ORIGIN));
      return null;
    },
    'item.state': () => Y.encodeStateAsUpdate(doc),
    'item.update': (params) => {
      const update = (params as { update?: unknown } | null)?.update;
      if (!(update instanceof Uint8Array))
        throw new FrameError('bad_request', 'update must be bytes');
      try {
        Y.applyUpdate(doc, update, FRAME_ORIGIN);
      } catch {
        throw new FrameError('bad_request', 'That update doesn’t apply to this item');
      }
      return null;
    },
    ...storageHandlers(doc),
    ...uiHandlers(ui),
    'frame.problem': () => null,
  };
  return {
    handlers,
    started: (frame) => frames.add(frame),
    dispose: () => {
      doc.off('update', onUpdate);
      frames.clear();
    },
  };
}
