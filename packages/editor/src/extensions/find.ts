/**
 * Find and Replace in the note (PEN-360). The plugin holds the query, its options, every match
 * (document ranges) and which is current; decorations mark them. A match stays inside one
 * paragraph, heading, code block or table cell, and never crosses an embedded item (a link, a
 * formula), which reads as one placeholder character. The matching itself is core's
 * (`@penmoss/core/find`), shared with the Markdown source's find.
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
import { asOwnUndoStep } from './block-move';

export interface FindState {
  /** The find bar is open: matches show. */
  readonly active: boolean;
  readonly query: string;
  readonly options: FindOptions;
  readonly pattern: FindPattern['kind'];
  /** Document ranges, in order. */
  readonly matches: readonly TextMatch[];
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

/** The text a textblock shows, one character per position: an inline item is one placeholder. */
function blockText(node: PMNode): string {
  let text = '';
  node.forEach((child) => {
    if (child.isText) text += child.text ?? '';
    else text += child.type.name === 'hardBreak' ? '\n' : PLACEHOLDER;
  });
  return text;
}

/** Every match in `doc`, as document ranges, at most MAX_FIND_MATCHES. */
function findInDoc(doc: PMNode, pattern: RegExp): TextMatch[] {
  const out: TextMatch[] = [];
  doc.descendants((node, pos) => {
    if (out.length >= MAX_FIND_MATCHES) return false;
    if (!node.isTextblock) return true;
    const text = blockText(node);
    for (const match of findInText(text, pattern, MAX_FIND_MATCHES - out.length)) {
      // An embedded item is one placeholder: a match never includes one.
      if (!text.slice(match.from, match.to).includes(PLACEHOLDER)) {
        out.push({ from: pos + 1 + match.from, to: pos + 1 + match.to });
      }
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

function search(doc: PMNode, query: string, options: FindOptions) {
  const pattern = findPattern(query, options);
  const matches = pattern.kind === 'pattern' ? findInDoc(doc, pattern.pattern) : [];
  return { pattern, matches };
}

function applyFind(tr: Transaction, previous: FindState, state: EditorState): FindState {
  const meta = tr.getMeta(findKey) as FindMeta | undefined;
  if (meta?.kind === 'close') return CLOSED;
  if (meta?.kind === 'search') {
    const { pattern, matches } = search(state.doc, meta.query, meta.options);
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
  const { pattern, matches } = search(state.doc, previous.query, previous.options);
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
  const next = applyFind(tr, findKey.getState(view.state) ?? CLOSED, view.state);
  goTo(tr, next.current, next.matches);
  view.dispatch(tr);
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
  return true;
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
  const text = blockText($from.parent);
  const start = $from.start();
  return replacementFor(
    text,
    { from: match.from - start, to: match.to - start },
    pattern.pattern,
    replacement,
    state.options,
  );
}

function replaceIn(tr: Transaction, match: TextMatch, text: string) {
  if (text.length === 0) tr.delete(match.from, match.to);
  else tr.insertText(text, match.from, match.to);
}

/** Replaces the current match and goes to the next. False when nothing is replaced. */
export function findReplace(view: EditorView, replacement: string): boolean {
  if (!canReplace(view)) return false;
  const state = findKey.getState(view.state)!;
  const match = state.matches[state.current]!;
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
  } else {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
  }
  return true;
}

/** Replaces every match, as one undo step; how many were replaced. */
export function findReplaceAll(view: EditorView, replacement: string): number {
  const state = findKey.getState(view.state);
  if (!view.editable || !state?.active || state.matches.length === 0) return 0;
  const matches = [...state.matches];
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

/** Find and Replace's plugin: the matches and their highlights. */
export const Find = Extension.create({
  name: 'find',

  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => CLOSED,
          apply: (tr, previous, _old, state) => applyFind(tr, previous, state),
        },
        props: {
          decorations: (state) => findKey.getState(state)?.decorations ?? DecorationSet.empty,
        },
      }),
    ];
  },
});
