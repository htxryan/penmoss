/** Anchors (A771): where a thread is in the body, and keeping it there across edits (A1096). */
import * as Y from '@y/y';
import { NOTE_ROOT } from '../replica';
import { linkLabel, type LinkRef } from '@penmoss/core/links';
import { formatWikiReference } from '@penmoss/core/wikilinks';
import { diffWithin } from '@penmoss/core/diff';
import type { DeltaJson } from '../delta';
import { readThreads } from './read';
import { type CommentAnchor, type RelativePositionJson, type ThreadData } from './types';
import { isNoteThread, keptQuote, setThreadAnchor } from './write';
import { resolveItemPlace, type ItemPlaceNow } from './item-places';

/** A position in the body's tree, as lib0's delta positions and @y/prosemirror take it. */
export interface BodyPosition {
  readonly path: readonly number[];
  readonly assoc: -1 | 1;
}

/** One character of the body's text, with where it is. */
interface TextChar {
  /** The path to its block, then its index there (an inline node's, for its label). */
  readonly path: readonly number[];
}

/**
 * The body's visible text, blocks joined by line breaks, with each character's place: what a
 * quote is matched against. A link reads as its label (`labels`) or as its markdown, `[[Bob]]`,
 * as read_note shows it; its characters all sit at the link. A hard break is a line break. Runs
 * of line breaks (blank lines between blocks) read as one. Other inline nodes have no text.
 */
export interface BodyText {
  readonly text: string;
  /** One entry per UTF-16 code unit of `text`; null for the joining line breaks. */
  readonly chars: ReadonlyArray<TextChar | null>;
}

function attrText(node: DeltaJson, name: string): string | null {
  const raw = node.attrs?.[name];
  const value = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** What an inline node reads as in the body's text. */
export function inlineText(node: DeltaJson, links: 'label' | 'markdown'): string {
  if (node.name === 'hardBreak') return '\n';
  if (node.name !== 'wikilink') return '';
  const ref: LinkRef = {
    noteId: attrText(node, 'noteId'),
    target: attrText(node, 'target') ?? '',
    heading: attrText(node, 'heading'),
    alias: attrText(node, 'alias'),
  };
  if (!ref.target && !ref.alias) return '';
  return links === 'label' ? linkLabel(ref, null) : `[[${formatWikiReference(ref, false)}]]`;
}

export function bodyText(doc: Y.Doc, links: 'label' | 'markdown' = 'label'): BodyText {
  let text = '';
  const chars: Array<TextChar | null> = [];
  const add = (part: string, at: readonly number[] | null) => {
    for (const char of part) {
      if (char === '\n' && (text.length === 0 || text.endsWith('\n'))) continue;
      text += char;
      for (let unit = 0; unit < char.length; unit++) chars.push(at ? { path: at } : null);
    }
  };
  const walk = (node: DeltaJson, path: readonly number[]) => {
    let index = 0;
    let started = false;
    const start = () => {
      if (!started) add('\n', null);
      started = true;
    };
    for (const op of node.children ?? []) {
      if (typeof op.insert === 'string') {
        start();
        for (let i = 0; i < op.insert.length; i++) {
          text += op.insert[i]!;
          chars.push({ path: [...path, index + i] });
        }
        index += op.insert.length;
      } else if (Array.isArray(op.insert)) {
        for (const child of op.insert) {
          const own = child.children === undefined ? inlineText(child, links) : '';
          if (own) {
            start();
            add(own, [...path, index]);
          } else {
            walk(child, [...path, index]);
          }
          index++;
        }
      }
    }
  };
  walk(doc.get(NOTE_ROOT).toDeltaDeep().toJSON() as DeltaJson, []);
  return collapseBlankLines({ text, chars });
}

/** Runs of blank lines read as one break, in the quote as in the note (a code block's too). */
export const BLANK_LINES = /\n(?:[ \t]*\n)+/g;

function collapseBlankLines(body: BodyText): BodyText {
  let text = '';
  const chars: Array<TextChar | null> = [];
  let from = 0;
  for (const run of body.text.matchAll(BLANK_LINES)) {
    // Keeps the run's first break, mapped to its own place.
    const keep = run.index + 1;
    text += body.text.slice(from, keep);
    chars.push(...body.chars.slice(from, keep));
    from = run.index + run[0].length;
  }
  text += body.text.slice(from);
  chars.push(...body.chars.slice(from));
  return { text, chars };
}

/** Relative positions for body positions (null where one cannot be anchored). */
function anchorPositions(
  doc: Y.Doc,
  positions: readonly BodyPosition[],
): Array<RelativePositionJson | null> {
  const root = doc.get(NOTE_ROOT);
  const made = Y.createRelativePositionsFromDeltaPositions(
    root,
    positions.map((pos) => ({ path: [...pos.path], assoc: pos.assoc })),
    { renderer: null },
  );
  return made.map((rpos) =>
    rpos ? (Y.relativePositionToJSON(rpos) as RelativePositionJson) : null,
  );
}

/**
 * The anchor for body positions: a range from `from` (bound to the character after it) to `to`
 * (bound to the character before it), or a point at `from` when `to` is absent or the same.
 */
export function anchorBetween(
  doc: Y.Doc,
  from: BodyPosition,
  to?: BodyPosition | null,
): CommentAnchor | null {
  const point = !to || samePlace(from, to);
  const [start, end] = anchorPositions(
    doc,
    point
      ? [from]
      : [
          { path: from.path, assoc: 1 },
          { path: to.path, assoc: -1 },
        ],
  );
  if (!start) return null;
  if (point) return { from: start, to: null };
  return end ? { from: start, to: end } : null;
}

function samePlace(a: BodyPosition, b: BodyPosition): boolean {
  return a.path.length === b.path.length && a.path.every((step, i) => step === b.path[i]);
}

/** Where a quote's `occurrence` (1st, 2nd…) is in the body's text, with how many there are. */
export interface QuoteMatch {
  readonly anchor: CommentAnchor;
  readonly quote: string;
  readonly occurrences: number;
}

export type QuoteFailure =
  | { readonly error: 'not_found'; readonly occurrences: 0 }
  | { readonly error: 'occurrence'; readonly occurrences: number };

/**
 * The anchor for a quote of the body's visible text (A775): the `occurrence`th match (1-based),
 * a range over exactly the quoted characters. Line breaks in a quote match block boundaries and
 * hard breaks, and blank lines count as one; a link matches as its label or as `[[…]]`; runs of
 * spaces match as written.
 */
export function anchorForQuote(
  doc: Y.Doc,
  quote: string,
  occurrence = 1,
): QuoteMatch | QuoteFailure {
  // Blank lines read as one break, in the quote as in the note.
  const wanted = quote.replace(/\r\n?/g, '\n').replace(BLANK_LINES, '\n');
  // A link as the note shows it, else as read_note's markdown shows it (`[[Bob]]`).
  let found: QuoteMatch | QuoteFailure = { error: 'not_found', occurrences: 0 };
  for (const links of ['label', 'markdown'] as const) {
    if (links === 'markdown' && !wanted.includes('[[')) break;
    found = matchQuote(doc, bodyText(doc, links), wanted, occurrence);
    if (!('error' in found) || found.error === 'occurrence') return found;
  }
  return found;
}

function matchQuote(
  doc: Y.Doc,
  body: BodyText,
  wanted: string,
  occurrence: number,
): QuoteMatch | QuoteFailure {
  const starts: number[] = [];
  if (wanted.length > 0) {
    for (let at = body.text.indexOf(wanted); at >= 0; at = body.text.indexOf(wanted, at + 1)) {
      starts.push(at);
    }
  }
  if (starts.length === 0) return { error: 'not_found', occurrences: 0 };
  const start = starts[occurrence - 1];
  if (start === undefined) return { error: 'occurrence', occurrences: starts.length };
  const first = body.chars[start];
  const last = body.chars[start + wanted.length - 1];
  if (!first || !last) return { error: 'not_found', occurrences: 0 };
  const lastPath = [...last.path];
  lastPath[lastPath.length - 1]! += 1;
  const anchor = anchorBetween(doc, { path: first.path, assoc: 1 }, { path: lastPath, assoc: -1 });
  if (!anchor) return { error: 'not_found', occurrences: 0 };
  return { anchor, quote: keptQuote(wanted), occurrences: starts.length };
}

/** A point at the start of the note's body (a thread with no quote, A775). */
export function anchorAtStart(doc: Y.Doc): CommentAnchor | null {
  const root = doc.get(NOTE_ROOT);
  // Inside the first block when there is one, so it reads as a place in the text.
  const first: unknown = root.length > 0 ? root.get(0) : null;
  return anchorBetween(doc, { path: first instanceof Y.Node ? [0, 0] : [0], assoc: 1 });
}

/** Whether `type` or any node above it in the body was deleted. */
function inDeletedNode(type: Y.Node): boolean {
  for (let node: Y.Node | null = type; node; node = node.parent) {
    if (node._item?.deleted) return true;
  }
  return false;
}

function toPosition(doc: Y.Doc, json: RelativePositionJson, follow: boolean): BodyPosition | null {
  const rpos = Y.createRelativePositionFromJSON(json);
  const absolute = Y.createAbsolutePositionFromRelativePosition(rpos, doc, follow);
  if (!absolute || inDeletedNode(absolute.type as Y.Node)) return null;
  const [delta] = Y.createDeltaPositionsFromRelativePositions(doc.get(NOTE_ROOT), [rpos], {
    renderer: null,
    followUndoneDeletions: follow,
  });
  if (!delta) return null;
  const path = delta.path.filter((step): step is number => typeof step === 'number');
  if (path.length !== delta.path.length) return null;
  return { path, assoc: delta.assoc };
}

/** Where an anchor is now. */
export type ResolvedAnchor =
  | { readonly orphaned: true }
  | {
      readonly orphaned: false;
      readonly from: BodyPosition;
      /** Null for a point. */
      readonly to: BodyPosition | null;
    };

export interface ResolveOptions {
  /**
   * Follow text an Undo or Redo made again (Yjs's `followUndoneDeletions`). Only the client that
   * undid knows where that text went, so every other reader leaves this off and agrees on the
   * same answer; the undoing client writes a fresh anchor instead (`reanchorAfterUndo`).
   */
  readonly followUndone?: boolean;
}

/**
 * Where an anchor is now (A771): its positions, or orphaned when its text was deleted (a range
 * with nothing left between its ends) or its block is gone.
 */
export function resolveAnchor(
  doc: Y.Doc,
  anchor: CommentAnchor | null,
  options: ResolveOptions = {},
): ResolvedAnchor {
  if (!anchor) return { orphaned: true };
  const follow = options.followUndone === true;
  const from = toPosition(doc, anchor.from, follow);
  if (!from) return { orphaned: true };
  if (!anchor.to) return { orphaned: false, from, to: null };
  const to = toPosition(doc, anchor.to, follow);
  if (!to) return { orphaned: true };
  if (comparePositions(from, to) >= 0) return { orphaned: true };
  return { orphaned: false, from, to };
}

/** A thread this client re-anchored, with the anchor it had. */
export interface Reanchored {
  readonly id: string;
  readonly previous: CommentAnchor;
}

/**
 * After this client's own Undo or Redo (A771): each thread the Undo left orphaned whose text it
 * brought back gets a fresh anchor on that text. Yjs's relative positions do not follow text an
 * Undo makes again on other clients (only the undoing client knows where it went), so without
 * this a deleted sentence came back without its thread. `earlier` holds anchors a thread had
 * before this client re-anchored it (a block move moves its threads to the block's copy, and
 * undoing the move brings back the original), tried after the thread's own.
 */
export function reanchorAfterUndo(
  doc: Y.Doc,
  earlier: ReadonlyMap<string, readonly CommentAnchor[]> = new Map(),
  origin: unknown = null,
): Reanchored[] {
  const fresh: Array<Reanchored & { readonly anchor: CommentAnchor }> = [];
  for (const thread of readThreads(doc)) {
    if (!thread.anchor || !resolveAnchor(doc, thread.anchor).orphaned) continue;
    for (const candidate of [thread.anchor, ...[...(earlier.get(thread.id) ?? [])].reverse()]) {
      const found = resolveAnchor(doc, candidate, { followUndone: true });
      if (found.orphaned) continue;
      const anchor = anchorBetween(doc, found.from, found.to);
      if (!anchor || resolveAnchor(doc, anchor).orphaned) continue;
      fresh.push({ id: thread.id, previous: thread.anchor, anchor });
      break;
    }
  }
  if (fresh.length > 0) {
    doc.transact(() => {
      for (const each of fresh) setThreadAnchor(doc, each.id, each.anchor, origin);
    }, origin);
  }
  return fresh.map(({ id, previous }) => ({ id, previous }));
}

/** A changed run of the body's text: `[oldStart, oldEnd)` became `[newStart, newEnd)`. */
interface TextHunk {
  readonly oldStart: number;
  readonly oldEnd: number;
  readonly newStart: number;
  readonly newEnd: number;
}

/** Words, runs of spaces and single other characters: what an edit is compared by (A1096). */
const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
/** Past this many words deleted and added, the changed middle is one run, not compared word by word. */
const MAX_TOKEN_EDITS = 4_000;

/** The changed runs between two texts, compared word by word (core's Myers diff). */
function textHunks(before: string, after: string): TextHunk[] {
  const a = before.match(TOKEN) ?? [];
  const b = after.match(TOKEN) ?? [];
  const ops = diffWithin(a, b, MAX_TOKEN_EDITS);
  if (!ops) {
    // Too much changed to compare: one run from the first token that differs to the last.
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (
      tail < a.length - head &&
      tail < b.length - head &&
      a[a.length - 1 - tail] === b[b.length - 1 - tail]
    ) {
      tail++;
    }
    const length = (tokens: readonly string[], end: number) =>
      tokens.slice(0, end).reduce((sum, token) => sum + token.length, 0);
    return [
      {
        oldStart: length(a, head),
        oldEnd: before.length - length(a.slice(a.length - tail), tail),
        newStart: length(b, head),
        newEnd: after.length - length(b.slice(b.length - tail), tail),
      },
    ];
  }
  const hunks: TextHunk[] = [];
  let oldAt = 0;
  let newAt = 0;
  let open: { oldStart: number; newStart: number } | null = null;
  for (const op of ops) {
    if (op.op === 'same') {
      if (open) hunks.push({ ...open, oldEnd: oldAt, newEnd: newAt });
      open = null;
      oldAt += op.line.length;
      newAt += op.line.length;
      continue;
    }
    open ??= { oldStart: oldAt, newStart: newAt };
    if (op.op === 'del') oldAt += op.line.length;
    else newAt += op.line.length;
  }
  if (open) hunks.push({ ...open, oldEnd: oldAt, newEnd: newAt });
  return hunks;
}

/** Where an old offset is in the new text: a start or an end inside a changed run widens to it. */
function mapOffset(hunks: readonly TextHunk[], at: number, edge: 'start' | 'end') {
  let shift = 0;
  for (const hunk of hunks) {
    const inside =
      edge === 'start'
        ? at >= hunk.oldStart && at < hunk.oldEnd
        : at > hunk.oldStart && at <= hunk.oldEnd;
    if (inside) return { at: edge === 'start' ? hunk.newStart : hunk.newEnd, touched: true };
    if (hunk.oldEnd <= at) shift = hunk.newEnd - hunk.oldEnd;
    else break;
  }
  return { at: at + shift, touched: false };
}

/**
 * Runs `edit` (a rewrite of the body, such as an agent's replace_text) and keeps each thread on
 * the words that took its words' place (A1096). The body's diff is by character, so a thread on
 * a word that was rewritten kept only the characters the old and new words share ("scratch" to
 * "test" left it on the "s"). Comparing the text before and after word by word, a thread whose
 * start or end fell inside a changed run is anchored again from the start of that run's new
 * words, or to their end; other threads keep their anchors. Words deleted with nothing in their
 * place leave their thread orphaned, as before.
 */
export function reanchorAcrossEdit<T>(doc: Y.Doc, edit: () => T, origin: unknown = null): T {
  const before = bodyText(doc);
  const spans = new Map<string, { start: number; end: number }>();
  for (const thread of readThreads(doc)) {
    if (!thread.anchor?.to) continue;
    const resolved = resolveAnchor(doc, thread.anchor);
    if (resolved.orphaned || !resolved.to) continue;
    spans.set(thread.id, textSpan(before, resolved));
  }
  const result = edit();
  if (spans.size === 0) return result;
  const after = bodyText(doc);
  if (after.text === before.text) return result;
  const hunks = textHunks(before.text, after.text);
  const fresh: Array<{ id: string; anchor: CommentAnchor }> = [];
  for (const [id, span] of spans) {
    const start = mapOffset(hunks, span.start, 'start');
    const end = mapOffset(hunks, span.end, 'end');
    if (!start.touched && !end.touched) continue;
    let from = start.at;
    let to = end.at;
    while (from < to && !after.chars[from]) from++;
    while (to > from && !after.chars[to - 1]) to--;
    if (from >= to) continue;
    const first = after.chars[from]!.path;
    const last = after.chars[to - 1]!.path;
    const anchor = anchorBetween(
      doc,
      { path: first, assoc: 1 },
      { path: [...last.slice(0, -1), last[last.length - 1]! + 1], assoc: -1 },
    );
    if (anchor) fresh.push({ id, anchor });
  }
  if (fresh.length > 0) {
    doc.transact(() => {
      for (const each of fresh) setThreadAnchor(doc, each.id, each.anchor, origin);
    }, origin);
  }
  return result;
}

/** Document order of two body positions. */
function comparePositions(a: BodyPosition, b: BodyPosition): number {
  return comparePaths(a.path, b.path);
}

export function comparePaths(a: readonly number[], b: readonly number[]): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const difference = a[i]! - b[i]!;
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/** What a thread on an item's file gives as its anchor when found: it has no body position. */
const ITEM_PLACED: ResolvedAnchor = { orphaned: false, from: { path: [], assoc: 1 }, to: null };

/** A thread as the Comments panel lists it: where it is now, and whether it is orphaned. */
export interface PlacedThread {
  readonly thread: ThreadData;
  /** For a thread on an item's file, only whether it is orphaned: its place is `item`. */
  readonly anchor: ResolvedAnchor;
  /** Where a thread on an item's file is now (PEN-297 T8). */
  readonly item?: ItemPlaceNow;
}

/**
 * The threads the editor draws: the open ones, and the one picked even when resolved. Threads on
 * the note as a whole have no passage, so no marker either (T52 item 5).
 */
export function shownInNote(
  threads: readonly PlacedThread[],
  active: string | null,
): Array<Pick<ThreadData, 'id' | 'anchor'>> {
  return threads
    .filter((placed) => !isNoteThread(placed.thread) && !placed.thread.place)
    .filter((placed) => placed.thread.status === 'open' || placed.thread.id === active)
    .map((placed) => ({ id: placed.thread.id, anchor: placed.thread.anchor }));
}

/**
 * Threads in document order, orphans last (oldest first), as the panel and agents list them
 * (A777: resolved threads are kept, listed after the open ones only when asked for).
 */
export function orderThreads(doc: Y.Doc, threads: readonly ThreadData[]): PlacedThread[] {
  const placed: PlacedThread[] = threads.map((thread) => {
    const item = resolveItemPlace(doc, thread);
    if (!item) return { thread, anchor: resolveAnchor(doc, thread.anchor) };
    // An element found by its selector is placed even when its source isn't.
    const orphaned = item.lost && !thread.place?.element;
    return { thread, item, anchor: orphaned ? { orphaned: true } : ITEM_PLACED };
  });
  return placed.sort((a, b) => {
    // Threads on an item's files after those on the whole item, by file and line (PEN-297 T8).
    if (a.item || b.item) {
      if (!a.item) return -1;
      if (!b.item) return 1;
      return (
        a.item.file.localeCompare(b.item.file) ||
        (a.item.lost ? 1 : 0) - (b.item.lost ? 1 : 0) ||
        (a.item.lost || b.item.lost ? 0 : a.item.from - b.item.from) ||
        a.thread.created - b.thread.created ||
        a.thread.id.localeCompare(b.thread.id)
      );
    }
    // Threads on the note as a whole first (T52 item 5), oldest first: they have no place.
    const noteA = isNoteThread(a.thread);
    const noteB = isNoteThread(b.thread);
    if (noteA || noteB) {
      if (!noteB) return -1;
      if (!noteA) return 1;
      return a.thread.created - b.thread.created || a.thread.id.localeCompare(b.thread.id);
    }
    if (a.anchor.orphaned || b.anchor.orphaned) {
      if (!a.anchor.orphaned) return -1;
      if (!b.anchor.orphaned) return 1;
      return a.thread.created - b.thread.created || a.thread.id.localeCompare(b.thread.id);
    }
    return (
      comparePositions(a.anchor.from, b.anchor.from) ||
      a.thread.created - b.thread.created ||
      a.thread.id.localeCompare(b.thread.id)
    );
  });
}

/** The visible text an anchor covers now (empty for a point or an orphan). */
export function anchoredText(doc: Y.Doc, resolved: ResolvedAnchor): string {
  if (resolved.orphaned || !resolved.to) return '';
  const body = bodyText(doc);
  const from = resolved.from.path;
  const to = resolved.to.path;
  // From the first character at or after `from`, to just after the last one before `to`.
  const start = body.chars.findIndex((char) => char !== null && comparePaths(char.path, from) >= 0);
  if (start < 0) return '';
  let end = start;
  for (let i = start; i < body.chars.length; i++) {
    const char = body.chars[i];
    if (!char) continue;
    if (comparePaths(char.path, to) >= 0) break;
    end = i + 1;
  }
  return body.text.slice(start, end);
}

export function textSpan(body: BodyText, resolved: Exclude<ResolvedAnchor, { orphaned: true }>) {
  const from = resolved.from.path;
  if (!resolved.to) {
    // After the last character before the point.
    let at = 0;
    body.chars.forEach((char, i) => {
      if (char && comparePaths(char.path, from) < 0) at = i + 1;
    });
    return { start: at, end: at };
  }
  const to = resolved.to.path;
  let start = body.chars.findIndex((char) => char !== null && comparePaths(char.path, from) >= 0);
  if (start < 0) start = body.text.length;
  let end = start;
  for (let i = start; i < body.chars.length; i++) {
    const char = body.chars[i];
    if (!char) continue;
    if (comparePaths(char.path, to) >= 0) break;
    end = i + 1;
  }
  return { start, end };
}
