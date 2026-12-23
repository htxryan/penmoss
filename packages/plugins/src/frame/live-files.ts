/**
 * A text file edited live in a frame (PEN-297 T6): Pages' Source editor, while others and agents
 * edit the same file. The host is the authority: the frame opens a file and gets its text and a
 * version, sends its changes against the version it has, and hears every other change as one
 * replacement with the next version. A change against an older version is refused as stale;
 * by then the frame has heard what it missed, maps its change over that and sends it again.
 * The frame never gets the file's Yjs (A1820), only its text.
 */
import { cutsPair, textEdit } from '@penmoss/core/text-edit';
import { checkItemRoom, ItemFileError, readItemText } from '@penmoss/model/item';
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import * as Y from '@y/y';

/** One replacement in a file: the text between `from` and `to` (UTF-16 offsets) becomes `insert`. */
export type FileChange = readonly [from: number, to: number, insert: string];

/** The files a frame may keep open at once. */
const MAX_OPEN = 50;

interface Open {
  version: number;
  text: string;
}

/** The one replacement that turns `before` into `after`: their common start and end kept. */
export function spanChange(before: string, after: string): FileChange | null {
  const edit = textEdit(before, after);
  return edit && [edit.from, edit.to, edit.insert];
}

/**
 * `changes` as Yjs can take them: a frame that counts by UTF-16 units may cut an emoji in half,
 * and then the whole change goes as one edit that doesn't.
 */
function wholeCharacters(
  before: string,
  after: string,
  changes: readonly FileChange[],
): readonly FileChange[] {
  if (!changes.some(([from, to]) => cutsPair(before, from) || cutsPair(before, to))) return changes;
  const change = spanChange(before, after);
  return change ? [change] : [];
}

/** Checked changes: in order, not overlapping, inside a text of `length`. */
function readChanges(value: unknown, length: number): FileChange[] {
  if (!Array.isArray(value) || value.length > 10_000) {
    throw new FrameError('bad_request', 'changes must be a list');
  }
  const changes: FileChange[] = [];
  let last = 0;
  for (const each of value as unknown[]) {
    if (
      !Array.isArray(each) ||
      each.length !== 3 ||
      !Number.isInteger(each[0]) ||
      !Number.isInteger(each[1]) ||
      typeof each[2] !== 'string'
    ) {
      throw new FrameError('bad_request', 'Each change is [from, to, insert]');
    }
    const [from, to, insert] = each as [number, number, string];
    if (from < last || to < from || to > length) {
      throw new FrameError('bad_request', 'Changes must be in order, inside the file');
    }
    changes.push([from, to, insert]);
    last = to;
  }
  return changes;
}

/** `text` with `changes` (in its own coordinates) made. */
function applied(text: string, changes: readonly FileChange[]): string {
  let out = '';
  let at = 0;
  for (const [from, to, insert] of changes) {
    out += text.slice(at, from) + insert;
    at = to;
  }
  return out + text.slice(at);
}

/**
 * The calls for live files, for one frame: `item.files.open`, `item.files.change` and
 * `item.files.close`, and `item.file.changed` events. `origin` marks the frame's own edits.
 */
export function liveFiles(
  doc: Y.Doc,
  origin: object,
): {
  readonly handlers: Record<string, Handler>;
  readonly started: (frame: StartedFrame) => void;
  readonly dispose: () => void;
} {
  const open = new Map<string, Open>();
  let frame: StartedFrame | null = null;
  const onUpdate = () => {
    for (const [path, file] of open) {
      const now = readItemText(doc, path);
      if (now === null) {
        open.delete(path);
        frame?.emit('item.file.changed', { path, deleted: true });
        continue;
      }
      const change = spanChange(file.text, now);
      if (!change) continue;
      file.text = now;
      file.version++;
      frame?.emit('item.file.changed', { path, version: file.version, change });
    }
  };
  doc.on('update', onUpdate);
  const pathOf = (params: unknown): string => {
    const value = (params as { path?: unknown } | null)?.path;
    if (typeof value !== 'string') throw new FrameError('bad_request', 'path must be a string');
    return value;
  };
  const handlers: Record<string, Handler> = {
    'item.files.open': (params) => {
      const path = pathOf(params);
      const text = readItemText(doc, path);
      if (text === null) throw new FrameError('not_found', 'No such text file in this item');
      if (!open.has(path) && open.size >= MAX_OPEN) {
        throw new FrameError('bad_request', `A frame keeps at most ${MAX_OPEN} files open`);
      }
      const file = open.get(path) ?? { version: 0, text };
      file.text = text;
      open.set(path, file);
      return { text, version: file.version };
    },
    'item.files.close': (params) => {
      open.delete(pathOf(params));
      return null;
    },
    'item.files.change': (params) => {
      const path = pathOf(params);
      const file = open.get(path);
      if (!file) throw new FrameError('not_found', 'Open the file first');
      const version = (params as { version?: unknown }).version;
      if (version !== file.version) return { stale: true, version: file.version };
      const changes = readChanges((params as { changes?: unknown }).changes, file.text.length);
      const next = applied(file.text, changes);
      const node: unknown = doc.get('files').getAttr(path);
      if (!(node instanceof Y.Node)) throw new FrameError('not_found', 'No such text file');
      // Known before the update fires, so it isn't heard as someone else's change.
      const before = file.text;
      file.text = next;
      file.version++;
      try {
        checkItemRoom(doc, path, next.length);
        doc.transact(() => {
          // Last first, so each change's offsets still hold.
          for (const [from, to, insert] of [...wholeCharacters(before, next, changes)].reverse()) {
            if (to > from) node.delete(from, to - from);
            if (insert) node.insert(from, insert);
          }
        }, origin);
      } catch (error) {
        file.text = before;
        file.version--;
        if (error instanceof ItemFileError) throw new FrameError('bad_request', error.message);
        throw error;
      }
      return { version: file.version };
    },
  };
  return {
    handlers,
    started: (started) => {
      // A frame that reloads opens its files again.
      open.clear();
      frame = started;
    },
    dispose: () => {
      doc.off('update', onUpdate);
      open.clear();
      frame = null;
    },
  };
}
