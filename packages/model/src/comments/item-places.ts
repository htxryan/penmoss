/**
 * Threads on a plug-in item's files (PEN-297 T8): on lines of one of its text files, or on an
 * element of the page it renders. A thread keeps its place as relative positions in the file's
 * text (`anchor`), so it follows edits there; an element also keeps its CSS selector and its text
 * (P8), which the viewer finds it by in the rendered page, and the quote finds it again by in the
 * source when its positions are lost (a rewrite, a rename). A thread on the item as a whole is a
 * note thread (`scope: 'note'`).
 */
import * as Y from '@y/y';
import { itemFileNode } from '../item';
import type { CommentAnchor, ItemPlace, RelativePositionJson, ThreadData } from './types';

/**
 * A thread on lines of an item's file, or on an element of its page, being written: the
 * composer shows `label` and writes the thread with `place`, `anchor` and `quote`.
 */
export interface ItemDraft {
  readonly place: ItemPlace;
  readonly anchor: CommentAnchor | null;
  readonly quote: string;
  readonly label: string;
}

/** Where a thread on an item's file is now: its offsets and lines, or lost. */
export type ItemPlaceNow =
  | { readonly lost: true; readonly file: string }
  | {
      readonly lost: false;
      readonly file: string;
      /** Offsets in the file's text, `to` exclusive. */
      readonly from: number;
      readonly to: number;
      /** 1-based, `toLine` the line its last character is on. */
      readonly fromLine: number;
      readonly toLine: number;
      /** Found again by its quote, its positions lost. */
      readonly refound: boolean;
    };

const fileNode = itemFileNode;

/** The anchor for `from`–`to` of a text file: bound to its first and last characters. */
export function itemAnchor(
  doc: Y.Doc,
  file: string,
  from: number,
  to: number,
): CommentAnchor | null {
  const node = fileNode(doc, file);
  if (!node || from < 0 || to <= from || to > node.length) return null;
  const json = (index: number, assoc: number) =>
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(node, index, assoc),
    ) as RelativePositionJson;
  return { from: json(from, 0), to: json(to, -1) };
}

/** The 1-based line `offset` is on. */
function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function placed(
  text: string,
  file: string,
  from: number,
  to: number,
  refound: boolean,
): ItemPlaceNow {
  return {
    lost: false,
    file,
    from,
    to,
    fromLine: lineAt(text, from),
    toLine: lineAt(text, Math.max(from, to - 1)),
    refound,
  };
}

function absolute(doc: Y.Doc, json: RelativePositionJson, node: Y.Node): number | null {
  const position = Y.createAbsolutePositionFromRelativePosition(
    Y.createRelativePositionFromJSON(json),
    doc,
  );
  return position && position.type === node ? position.index : null;
}

/** Where a thread on an item's file is now (null for any other thread). */
export function resolveItemPlace(
  doc: Y.Doc,
  thread: Pick<ThreadData, 'anchor' | 'quote' | 'place'>,
): ItemPlaceNow | null {
  const place = thread.place;
  if (!place) return null;
  const node = fileNode(doc, place.file);
  const text = node?.toString() ?? '';
  if (node && thread.anchor?.to) {
    const from = absolute(doc, thread.anchor.from, node);
    const to = absolute(doc, thread.anchor.to, node);
    // A range with nothing left between its ends was deleted: its ends meet.
    if (from !== null && to !== null && to > from) {
      return placed(text, place.file, from, to, false);
    }
  }
  // Its positions are lost (the file rewritten whole, or renamed): its quote, where it is once.
  const quote = thread.quote;
  if (quote && node) {
    const at = text.indexOf(quote);
    if (at >= 0 && text.indexOf(quote, at + 1) < 0) {
      return placed(text, place.file, at, at + quote.length, true);
    }
  }
  return { lost: true, file: place.file };
}

/** “app.js, lines 2–5”, “Element: “Rain This Week””: where a thread is, as the panel says it. */
export function itemPlaceLabel(place: ItemPlace, now: ItemPlaceNow | null): string {
  if (place.element) return `Element: “${place.element.text || place.element.selector}”`;
  if (!now || now.lost) return place.file;
  return now.fromLine === now.toLine
    ? `${place.file}, line ${now.fromLine}`
    : `${place.file}, lines ${now.fromLine}–${now.toLine}`;
}

/** The lines `from`–`to` cover, whole: what a thread on lines quotes and anchors to. */
export function wholeLines(text: string, from: number, to: number): { from: number; to: number } {
  const start = text.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
  const last = Math.max(from, to - 1);
  const end = text.indexOf('\n', last);
  return { from: start, to: end < 0 ? text.length : end };
}
