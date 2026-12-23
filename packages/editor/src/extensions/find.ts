/**
 * Find and Replace in the note (PEN-360). The plugin holds the query, its options, every match
 * (document ranges) and which is current; decorations mark them. A match stays inside one
 * paragraph, heading, code block or table cell. A link to a note and a file read as the name
 * they show, and a match in it is the whole link, found but never replaced: its words are the
 * note's own title. Any other embedded item (a formula, a picture) reads as one placeholder
 * character, which no match crosses. The matching itself is core's (`@penmoss/core/find`),
 * shared with the Markdown source's find.
 *
 * The current match is the editor's selection, so going to one scrolls to it and opens any fold,
 * toggle or diagram hiding it (fold.ts, hidden-content.ts). Matches follow edits from anywhere
 * as they arrive. Replace and Replace All are ordinary edits, each its own undo step.
 */
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import {
  DEFAULT_FIND_OPTIONS,
  MAX_FIND_MATCHES,
  findInText,
  findPattern,
  replacementFor,
  type FindOptions,
  type FindPattern,
  type TextMatch,
} from '@penmoss/core/find';
import { linkRefOf } from '@penmoss/core/links';
import { asOwnUndoStep } from './block-move';
import { shownLink, type LinkServices } from './wikilink';

/** A match in the note: a document range. */
interface FindMatch extends TextMatch {
  /** It holds a link or a file, whose words are not the note's to replace. */
  readonly fixed: boolean;
}

/** What Find needs from the app: the notes' titles, which are the words links show. */
type Titles = Pick<LinkServices, 'title' | 'resolve'>;

export interface FindState {
  /** The find bar is open: matches show. */
  readonly active: boolean;
  readonly query: string;
  readonly options: FindOptions;
  readonly pattern: FindPattern['kind'];
  /** Document ranges, in order. */
  readonly matches: readonly FindMatch[];
  /** The current match's index; -1 when none is. */
  readonly current: number;
  readonly decorations: DecorationSet;
}

type FindMeta =
  | {
      readonly kind: 'search';
      readonly query: string;
      readonly options: FindOptions;
      readonly at: number;
    }
  | { readonly kind: 'current'; readonly index: number }
  | { readonly kind: 'close' };

const findKey = new PluginKey<FindState>('penmossFind');

const CLOSED: FindState = {
  active: false,
  query: '',
  options: DEFAULT_FIND_OPTIONS,
  pattern: 'empty',
  matches: [],
  current: -1,
  decorations: DecorationSet.empty,
};

/** What an embedded item (a link, a formula, an image) reads as in the text searched. */
const PLACEHOLDER = '\uFFFC';

/** A run of a textblock's text, and where it is: text a character per position, or one item. */
interface Run {
  /** Where it starts in the text. */
  readonly at: number;
  readonly length: number;
  /** Where it starts in the block's content. */
  readonly offset: number;
  /** A link or a file: its words, all at one position. */
  readonly item: boolean;
}

/** The words an inline item shows, or null when it shows none to find. */
function itemWords(node: PMNode, titles: Titles | undefined): string | null {
  if (node.type.name === 'wikilink') return shownLink(linkRefOf(node.attrs), titles).label;
  if (node.type.name === 'attachment') return (node.attrs['name'] as string) || null;
  return null;
}

/** The text a textblock shows, and its runs. */
function blockText(node: PMNode, titles: Titles | undefined): { text: string; runs: Run[] } {
  let text = '';
  const runs: Run[] = [];
  node.forEach((child, offset) => {
    const words = child.isText ? null : itemWords(child, titles);
    const shown = child.text ?? words ?? (child.type.name === 'hardBreak' ? '\n' : PLACEHOLDER);
    runs.push({ at: text.length, length: shown.length, offset, item: words !== null });
    text += shown;
  });
  return { text, runs };
}

/** A match in a block's text, as a range of the block's content. */
function inBlock(runs: readonly Run[], match: TextMatch): FindMatch {
  const over = runs.filter((run) => run.at < match.to && run.at + run.length > match.from);
  const first = over[0]!;
  const last = over.at(-1)!;
  return {
    from: first.item ? first.offset : first.offset + match.from - first.at,
    to: last.item ? last.offset + 1 : last.offset + match.to - last.at,
    fixed: over.some((run) => run.item),
  };
}

/** Every match in `doc`, as document ranges, at most MAX_FIND_MATCHES. */
function findInDoc(doc: PMNode, pattern: RegExp, titles: Titles | undefined): FindMatch[] {
  const out: FindMatch[] = [];
  doc.descendants((node, pos) => {
    if (out.length >= MAX_FIND_MATCHES) return false;
    if (!node.isTextblock) return true;
    const { text, runs } = blockText(node, titles);
    for (const match of findInText(text, pattern, MAX_FIND_MATCHES - out.length)) {
      // A match never includes a placeholder.
      if (text.slice(match.from, match.to).includes(PLACEHOLDER)) continue;
      const found = inBlock(runs, match);
      const range = { from: pos + 1 + found.from, to: pos + 1 + found.to, fixed: found.fixed };
      // A link that holds the query twice is one match.
      if (out.at(-1)?.from !== range.from || !range.fixed) out.push(range);
    }
    return false;
  });
  return out;
}

function decorate(doc: PMNode, matches: readonly TextMatch[], current: number): DecorationSet {
  if (matches.length === 0) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    matches.map((match, index) =>
      Decoration.inline(match.from, match.to, {
        class: index === current ? 'pm-find-match pm-find-current' : 'pm-find-match',
      }),
    ),
  );
}

/** The first match at or after `pos`, or the first match (wrapping); -1 when there is none. */
function firstFrom(matches: readonly TextMatch[], pos: number): number {
  if (matches.length === 0) return -1;
  const index = matches.findIndex((match) => match.from >= pos);
  return index < 0 ? 0 : index;
}

function search(doc: PMNode, query: string, options: FindOptions, titles: Titles | undefined) {
  const pattern = findPattern(query, options);
  const matches = pattern.kind === 'pattern' ? findInDoc(doc, pattern.pattern, titles) : [];
  return { pattern, matches };
}

function applyFind(
  tr: Transaction,
  previous: FindState,
  state: EditorState,
  titles: Titles | undefined,
): FindState {
  const meta = tr.getMeta(findKey) as FindMeta | undefined;
  if (meta?.kind === 'close') return CLOSED;
  if (meta?.kind === 'search') {
    const { pattern, matches } = search(state.doc, meta.query, meta.options, titles);
    const current = firstFrom(matches, meta.at);
    return {
      active: true,
      query: meta.query,
      options: meta.options,
      pattern: pattern.kind,
      matches,
      current,
      decorations: decorate(state.doc, matches, current),
    };
  }
  if (!previous.active) return previous;
  if (meta?.kind === 'current') {
    return {
      ...previous,
      current: meta.index,
      decorations: decorate(state.doc, previous.matches, meta.index),
    };
  }
  if (!tr.docChanged) return previous;
  // The note changed (typing, a replace, an agent or another device): find again, keeping the
  // current match where it went.
  const { pattern, matches } = search(state.doc, previous.query, previous.options, titles);
  const was = previous.matches[previous.current];
  const current = was ? firstFrom(matches, tr.mapping.map(was.from, -1)) : -1;
  return {
    ...previous,
    pattern: pattern.kind,
    matches,
    current: matches.length === 0 ? -1 : current,
    decorations: decorate(state.doc, matches, current),
  };
}

/** Puts match `index` in the selection, scrolled into view (opening any fold that hides it). */
function goTo(tr: Transaction, index: number, matches: readonly TextMatch[]) {
  const match = matches[index];
  if (!match) return;
  tr.setSelection(TextSelection.create(tr.doc, match.from, match.to)).scrollIntoView();
}

/**
 * Brings the current match into view while the find bar has the focus: ProseMirror scrolls to a
 * selection only while the page's own selection is in the note. In the middle, with what is
 * around it, when it was out of sight; where it is otherwise.
 */
function reveal(view: EditorView) {
  const mark = view.dom.querySelector<HTMLElement>('.pm-find-current');
  if (!mark || view.hasFocus()) return;
  const { top, bottom } = mark.getBoundingClientRect();
  let from = 0;
  let to = view.dom.ownerDocument.documentElement.clientHeight;
  for (let each = view.dom.parentElement; each; each = each.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(each).overflowY)) continue;
    const box = each.getBoundingClientRect();
    from = Math.max(from, box.top);
    to = Math.min(to, box.bottom);
  }
  if (top < from || bottom > to) mark.scrollIntoView?.({ block: 'center', inline: 'nearest' });
}

/**
 * Searches for `query`: every match shows, and the first at or after the selection becomes
 * current and selected. An empty query clears the matches but keeps the bar open.
 */
export function setFindQuery(view: EditorView, query: string, options: FindOptions): FindState {
  // From the current match while searching (so typing more stays on it), else the selection.
  const previous = findKey.getState(view.state);
  const at = previous?.matches[previous.current]?.from ?? view.state.selection.from;
  const tr = view.state.tr.setMeta(findKey, {
    kind: 'search',
    query,
    options,
    at,
  } satisfies FindMeta);
  const next = applyFind(tr, previous ?? CLOSED, view.state, titlesOf(view.state));
  goTo(tr, next.current, next.matches);
  view.dispatch(tr);
  reveal(view);
  return findKey.getState(view.state) ?? CLOSED;
}

/** Next (1) or previous (-1) match, wrapping; false when there is none. */
export function findStep(view: EditorView, dir: 1 | -1): boolean {
  const state = findKey.getState(view.state);
  if (!state?.active || state.matches.length === 0) return false;
  const count = state.matches.length;
  const index =
    state.current < 0 ? (dir > 0 ? 0 : count - 1) : (state.current + dir + count) % count;
  const tr = view.state.tr.setMeta(findKey, { kind: 'current', index } satisfies FindMeta);
  goTo(tr, index, state.matches);
  view.dispatch(tr);
  reveal(view);
  return true;
}

/** How many matches Replace can change: those that are the note's own words. */
export function replaceableMatches(state: EditorState): number {
  return findStateOf(state).matches.filter((match) => !match.fixed).length;
}

/** Whether Replace can act: an editable note with a current match. */
export function canReplace(view: EditorView): boolean {
  const state = findKey.getState(view.state);
  return view.editable && !!state?.active && state.current >= 0;
}

function replacementText(
  view: EditorView,
  match: TextMatch,
  state: FindState,
  replacement: string,
) {
  const pattern = findPattern(state.query, state.options);
  if (pattern.kind !== 'pattern' || !state.options.regex) return replacement;
  const $from = view.state.doc.resolve(match.from);
  const { text, runs } = blockText($from.parent, titlesOf(view.state));
  // Where the match is in the text, past any link before it, whose words take one position.
  const from = match.from - $from.start();
  const run = runs.findLast((each) => each.offset <= from)!;
  const at = run.at + from - run.offset;
  return replacementFor(
    text,
    { from: at, to: at + match.to - match.from },
    pattern.pattern,
    replacement,
    state.options,
  );
}

function replaceIn(tr: Transaction, match: TextMatch, text: string) {
  if (text.length === 0) tr.delete(match.from, match.to);
  else tr.insertText(text, match.from, match.to);
}

/**
 * Replaces the current match and goes to the next. False when nothing is replaced: one in a link
 * or a file is passed over.
 */
export function findReplace(view: EditorView, replacement: string): boolean {
  if (!canReplace(view)) return false;
  const state = findKey.getState(view.state)!;
  const match = state.matches[state.current]!;
  if (match.fixed) {
    findStep(view, 1);
    return false;
  }
  const text = replacementText(view, match, state, replacement);
  asOwnUndoStep(view, () => {
    const tr = view.state.tr;
    replaceIn(tr, match, text);
    view.dispatch(tr);
  });
  // On to the match after what was replaced.
  const after = findKey.getState(view.state)!;
  const end = match.from + text.length;
  const index = firstFrom(after.matches, end);
  if (index >= 0) {
    const tr = view.state.tr.setMeta(findKey, { kind: 'current', index } satisfies FindMeta);
    goTo(tr, index, after.matches);
    view.dispatch(tr);
    reveal(view);
  } else {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
  }
  return true;
}

/** Replaces every match, as one undo step; how many were replaced. */
export function findReplaceAll(view: EditorView, replacement: string): number {
  const state = findKey.getState(view.state);
  if (!view.editable || !state?.active) return 0;
  const matches = state.matches.filter((match) => !match.fixed);
  if (matches.length === 0) return 0;
  asOwnUndoStep(view, () => {
    const tr = view.state.tr;
    // From the end, so earlier positions stay put.
    for (const match of matches.reverse()) {
      replaceIn(tr, match, replacementText(view, match, state, replacement));
    }
    view.dispatch(tr);
  });
  return matches.length;
}

/** Closes find: the matches go, and the current match stays selected. */
export function closeFind(view: EditorView): void {
  if (!findKey.getState(view.state)?.active) return;
  view.dispatch(view.state.tr.setMeta(findKey, { kind: 'close' } satisfies FindMeta));
}

/** The find state of `state`: closed when the plugin is missing. */
export function findStateOf(state: EditorState): FindState {
  return findKey.getState(state) ?? CLOSED;
}

/** The titles the editor's Find was given. */
function titlesOf(state: EditorState): Titles | undefined {
  return (findKey.get(state)?.spec as { titles?: Titles } | undefined)?.titles;
}

/** Find and Replace's plugin: the matches and their highlights. */
export const Find = Extension.create<{ titles: Titles | undefined }>({
  name: 'find',

  addOptions() {
    return { titles: undefined };
  },

  addProseMirrorPlugins() {
    const { titles } = this.options;
    return [
      new Plugin<FindState>({
        key: findKey,
        titles,
        state: {
          init: () => CLOSED,
          apply: (tr, previous, _old, state) => applyFind(tr, previous, state, titles),
        },
        props: {
          decorations: (state) => findKey.getState(state)?.decorations ?? DecorationSet.empty,
        },
      }),
    ];
  },
});
