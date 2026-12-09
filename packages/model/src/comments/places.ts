/** Where a thread is, for agents (T52 item 5): the words around it and the headings above. */
import { itemFileNode } from '../item';
import { resolveItemPlace } from './item-places';
import * as Y from '@y/y';
import { NOTE_ROOT } from '../replica';
import { findAnchorText, type AnchorFound } from '@penmoss/core/anchor-match';
import type { DeltaJson } from '../delta';
import {
  BLANK_LINES,
  type BodyText,
  bodyText,
  comparePaths,
  inlineText,
  resolveAnchor,
  textSpan,
} from './anchors';
import { type AnchorContext, type CommentAnchor, MAX_QUOTE_CHARS, type ThreadData } from './types';
import { isNoteThread } from './write';

/** Characters of text kept before and after a thread's place, and of its block. */
const CONTEXT_CHARS = 60;
const BLOCK_CHARS = 280;
/** The most of a block's text an agent is given with a thread's place now. */
const PARAGRAPH_CHARS = 1_000;

/** Blocks that hold text (the rest hold blocks, or nothing). */
const TEXT_BLOCKS = new Set([
  'paragraph',
  'heading',
  'codeBlock',
  'tableCell',
  'tableHeader',
  'rawMarkdown',
]);

interface TextBlock {
  readonly path: readonly number[];
  /** A heading's level, else null. */
  readonly heading: number | null;
  /** Its visible text, links as their labels. */
  readonly text: string;
}

function headingLevel(node: DeltaJson): number {
  const raw = node.attrs?.['level'];
  const value = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
  return typeof value === 'number' ? value : 1;
}

/** The body's blocks of text, in document order. */
function textBlocks(doc: Y.Doc): TextBlock[] {
  const blocks: TextBlock[] = [];
  const own = (node: DeltaJson) => {
    let text = '';
    for (const op of node.children ?? []) {
      if (typeof op.insert === 'string') text += op.insert;
      else if (Array.isArray(op.insert)) {
        for (const child of op.insert) text += inlineText(child, 'label');
      }
    }
    return text;
  };
  const walk = (node: DeltaJson, path: readonly number[]) => {
    let index = 0;
    for (const op of node.children ?? []) {
      if (typeof op.insert === 'string') {
        index += op.insert.length;
        continue;
      }
      if (!Array.isArray(op.insert)) continue;
      for (const child of op.insert) {
        const at = [...path, index];
        if (child.name && TEXT_BLOCKS.has(child.name)) {
          blocks.push({
            path: at,
            heading: child.name === 'heading' ? headingLevel(child) : null,
            text: own(child),
          });
        } else if (child.children !== undefined) {
          walk(child, at);
        }
        index++;
      }
    }
  };
  walk(doc.get(NOTE_ROOT).toDeltaDeep().toJSON() as DeltaJson, []);
  return blocks;
}

const isPrefix = (prefix: readonly number[], path: readonly number[]) =>
  prefix.length < path.length && prefix.every((step, i) => step === path[i]);

/** The index of the block of text a position is in (or the last one before it), or -1. */
function blockAt(blocks: readonly TextBlock[], path: readonly number[]): number {
  let before = -1;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (isPrefix(block.path, path)) return i;
    if (comparePaths(block.path, path) < 0) before = i;
  }
  return before;
}

/** The headings above block `index` (itself excluded), outermost first. */
function headingsAbove(blocks: readonly TextBlock[], index: number): string[] {
  const stack: Array<{ level: number; text: string }> = [];
  for (let i = 0; i < index; i++) {
    const block = blocks[i]!;
    if (block.heading === null) continue;
    while (stack.length > 0 && stack[stack.length - 1]!.level >= block.heading) stack.pop();
    stack.push({ level: block.heading, text: block.text.trim() });
  }
  return stack.map((each) => each.text).filter((text) => text !== '');
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** A resolved place as offsets in the body's text: a range's characters, or a point's spot. */

/** The block a text offset is in: its index in `blocks`. */
function blockOfOffset(body: BodyText, blocks: readonly TextBlock[], offset: number): number {
  for (let i = Math.min(offset, body.chars.length - 1); i >= 0; i--) {
    const char = body.chars[i];
    if (char) return blockAt(blocks, char.path);
  }
  const next = body.chars.slice(offset).find((char) => char !== null);
  return next ? blockAt(blocks, next.path) : -1;
}

function contextAt(
  body: BodyText,
  blocks: readonly TextBlock[],
  span: { start: number; end: number },
  path: readonly number[] | null,
): AnchorContext {
  const index = path ? blockAt(blocks, path) : blockOfOffset(body, blocks, span.start);
  const block = blocks[index];
  return {
    prefix: body.text.slice(Math.max(0, span.start - CONTEXT_CHARS), span.start),
    suffix: body.text.slice(span.end, span.end + CONTEXT_CHARS),
    headings: index >= 0 ? headingsAbove(blocks, index) : [],
    block: { ordinal: index + 1, text: block ? clip(block.text, BLOCK_CHARS) : '' },
  };
}

/**
 * Where an anchor is, for keeping with a new thread (T52 item 5): the text just before and after
 * it, the headings it is under, and its block. Null when the anchor is not in the note.
 */
export function anchorContext(doc: Y.Doc, anchor: CommentAnchor | null): AnchorContext | null {
  const resolved = resolveAnchor(doc, anchor);
  if (resolved.orphaned) return null;
  const body = bodyText(doc);
  return contextAt(body, textBlocks(doc), textSpan(body, resolved), resolved.from.path);
}

/**
 * Where a thread is now, as an agent reads it (T52 item 5). `found`: `anchor`, where its anchor
 * is; `refound`, its anchor was lost (its text deleted and written again, or its block replaced)
 * and its text found it again (`how`, from core's `findAnchorText`); `note`, on the note as a
 * whole; `lost`, nowhere in the note now.
 */
export interface ThreadPlace {
  readonly found: 'anchor' | 'refound' | 'note' | 'lost';
  readonly how?: AnchorFound;
  /** How close the text found is to the quote, 0–1 (`refound` only). */
  readonly similarity?: number;
  /** The text at its place now: a range's text, empty for a point. */
  readonly text: string;
  /** Whether that is still the thread's quote (a point: whether its line still holds it). */
  readonly matches: boolean;
  /** The headings it is under now, outermost first. */
  readonly headings: readonly string[];
  /** The block of text it is in now (its first 1,000 characters), and which one it is. */
  readonly block: { readonly ordinal: number; readonly text: string } | null;
}

/** The quote as matched: without the ellipsis a long one was cut with (`keptQuote`). */
const matchable = (quote: string) =>
  quote.length >= MAX_QUOTE_CHARS - 1 && quote.endsWith('…') ? quote.slice(0, -1) : quote;

function sameText(found: string, quote: string): boolean {
  const cut = matchable(quote);
  const wanted = cut.replace(BLANK_LINES, '\n');
  return cut === quote ? found === wanted : found.startsWith(wanted);
}

/** Where each thread is now (T52 item 5), reading the body once for all of them. */
export function locateThreads(doc: Y.Doc, threads: readonly ThreadData[]): ThreadPlace[] {
  let read: { body: BodyText; blocks: TextBlock[] } | null = null;
  const body = () => (read ??= { body: bodyText(doc), blocks: textBlocks(doc) });
  return threads.map((thread): ThreadPlace => {
    if (isNoteThread(thread)) {
      return { found: 'note', text: '', matches: true, headings: [], block: null };
    }
    // On a plug-in item's file (PEN-297 T8): its text there now, found by its anchor or quote.
    if (thread.place) {
      const item = resolveItemPlace(doc, thread);
      if (!item || item.lost) {
        return { found: 'lost', text: '', matches: false, headings: [], block: null };
      }
      const at = (itemFileNode(doc, item.file)?.toString() ?? '').slice(item.from, item.to);
      return {
        found: item.refound ? 'refound' : 'anchor',
        text: at,
        matches: at === thread.quote,
        headings: [],
        block: null,
      };
    }
    const point = thread.anchor?.to == null;
    const resolved = resolveAnchor(doc, thread.anchor);
    const { body: text, blocks } = body();
    const place = (
      span: { start: number; end: number },
      path: readonly number[] | null,
    ): Omit<ThreadPlace, 'found'> => {
      const now = contextAt(text, blocks, span, path);
      const index = now.block.ordinal - 1;
      const blockText = blocks[index]?.text ?? '';
      const at = text.text.slice(span.start, span.end);
      return {
        text: at,
        matches: point
          ? thread.quote === '' || blockText.includes(thread.quote)
          : sameText(at, thread.quote),
        headings: now.headings,
        block:
          index >= 0
            ? { ordinal: now.block.ordinal, text: clip(blockText, PARAGRAPH_CHARS) }
            : null,
      };
    };
    if (!resolved.orphaned) {
      return { found: 'anchor', ...place(textSpan(text, resolved), resolved.from.path) };
    }
    // Lost: found again by its text. A point from before T52 has only its line to go by.
    const context = thread.context;
    const quote = matchable(thread.quote).replace(BLANK_LINES, '\n');
    const match = context
      ? findAnchorText(text.text, {
          quote: point ? '' : quote,
          prefix: context.prefix,
          suffix: context.suffix,
        })
      : quote
        ? findAnchorText(text.text, { quote, prefix: '', suffix: '' })
        : null;
    if (!match) {
      return { found: 'lost', text: '', matches: false, headings: [], block: null };
    }
    const span = point && !context ? { start: match.start, end: match.start } : match;
    return {
      found: 'refound',
      how: match.how,
      similarity: Math.round(match.similarity * 100) / 100,
      ...place(span, null),
    };
  });
}
