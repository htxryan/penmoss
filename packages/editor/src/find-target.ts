/**
 * What a find bar searches (PEN-360), on the Mac, the web and Android's editor page: the note's
 * editor, or the Markdown source's body. Both
 * use core's matching (`@penmoss/core/find`), so a query finds the same in either; the editor's
 * matches are its find plugin's, the source's are highlighted with the CSS Custom Highlight API.
 */
import type { Editor } from '@tiptap/core';
import {
  canReplace,
  closeFind,
  findReplace,
  findReplaceAll,
  findStateOf,
  findStep,
  replaceableMatches,
  setFindQuery,
} from './extensions/find';
import {
  findInText,
  findPattern,
  replaceAllInText,
  replacementFor,
  type FindOptions,
  type FindPattern,
  type TextMatch,
} from '@penmoss/core/find';

/** What the bar shows: whether the query is a pattern, how many matches, which is current. */
interface FindSummary {
  readonly pattern: FindPattern['kind'];
  readonly count: number;
  /** How many Replace can change: not those in a link to a note, or a file's name. */
  readonly replaceable: number;
  /** From 0; -1 when none is. */
  readonly current: number;
}

const NO_SUMMARY: FindSummary = { pattern: 'empty', count: 0, replaceable: 0, current: -1 };

export interface FindTarget {
  /** Whether Replace can change it (an editable note). */
  readonly editable: boolean;
  readonly search: (query: string, options: FindOptions) => void;
  readonly step: (dir: 1 | -1) => void;
  readonly replace: (replacement: string) => void;
  readonly replaceAll: (replacement: string) => void;
  /** Clears the matches; the editor keeps the current match selected. */
  readonly close: () => void;
  /** Puts the caret back in what was searched, after the bar closes. */
  readonly focus: () => void;
  /** Called whenever the matches change: a search, a step, a replace, an edit from anywhere. */
  readonly subscribe: (listener: () => void) => () => void;
  /** The same object until the matches change (for `useSyncExternalStore`). */
  readonly summary: () => FindSummary;
}

/** `next`, or `was` when they say the same, so an unchanged summary stays the same object. */
function same(was: FindSummary, next: FindSummary): FindSummary {
  return was.pattern === next.pattern &&
    was.count === next.count &&
    was.replaceable === next.replaceable &&
    was.current === next.current
    ? was
    : next;
}

/** The note's editor (its find plugin). */
export function editorFindTarget(editor: Editor): FindTarget {
  let last = NO_SUMMARY;
  const summary = (): FindSummary => {
    const state = findStateOf(editor.state);
    last = same(last, {
      pattern: state.pattern,
      count: state.matches.length,
      replaceable: replaceableMatches(editor.state),
      current: state.current,
    });
    return last;
  };
  return {
    get editable() {
      return editor.isEditable;
    },
    search(query, options) {
      setFindQuery(editor.view, query, options);
    },
    step(dir) {
      findStep(editor.view, dir);
    },
    replace(replacement) {
      if (canReplace(editor.view)) findReplace(editor.view, replacement);
    },
    replaceAll(replacement) {
      findReplaceAll(editor.view, replacement);
    },
    close() {
      if (!editor.isDestroyed) closeFind(editor.view);
    },
    focus() {
      if (!editor.isDestroyed) editor.view.focus();
    },
    subscribe(listener) {
      const handler = () => listener();
      editor.on('transaction', handler);
      return () => {
        editor.off('transaction', handler);
      };
    },
    summary,
  };
}

/** The highlight names the source's matches use (`::highlight(...)` in find.css). */
const SOURCE_MATCHES = 'pm-find-source';
const SOURCE_CURRENT = 'pm-find-source-current';

interface Highlights {
  set(name: string, value: unknown): void;
  delete(name: string): void;
}

/** The page's CSS highlight registry, or null where the browser has none (tests, old ones). */
function highlights(): { registry: Highlights; make: (ranges: Range[]) => unknown } | null {
  const css = globalThis.CSS as unknown as { highlights?: Highlights } | undefined;
  const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown })
    .Highlight;
  if (!css?.highlights || !Highlight) return null;
  return { registry: css.highlights, make: (ranges) => new Highlight(...ranges) };
}

/** A DOM range over `element`'s text from `from` to `to` (offsets into its textContent). */
function rangeOver(element: HTMLElement, from: number, to: number): Range | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let at = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.nodeValue?.length ?? 0;
    if (!started && from <= at + length) {
      range.setStart(node, from - at);
      started = true;
    }
    if (started && to <= at + length) {
      range.setEnd(node, to - at);
      return range;
    }
    at += length;
  }
  return null;
}

/**
 * The Markdown source's body (MarkdownSource): its text is searched, the matches highlighted,
 * and a replace writes the new body through `apply`, as typing there does.
 */
export function sourceFindTarget(
  body: () => HTMLElement | null,
  apply: (text: string) => void,
  editable: boolean,
): FindTarget {
  let query = '';
  let options: FindOptions | null = null;
  let pattern: FindPattern = { kind: 'empty' };
  let matches: TextMatch[] = [];
  let current = -1;
  const listeners = new Set<() => void>();

  const text = () => body()?.textContent ?? '';
  const paint = () => {
    const element = body();
    const registry = highlights();
    if (!registry) return;
    if (!element || matches.length === 0) {
      registry.registry.delete(SOURCE_MATCHES);
      registry.registry.delete(SOURCE_CURRENT);
      return;
    }
    const ranges = matches.map((match) => rangeOver(element, match.from, match.to));
    registry.registry.set(
      SOURCE_MATCHES,
      registry.make(ranges.filter((range): range is Range => range !== null)),
    );
    const now = ranges[current];
    if (now) {
      registry.registry.set(SOURCE_CURRENT, registry.make([now]));
      const box = now.getBoundingClientRect();
      const start = now.startContainer.parentElement;
      if (start && (box.top < 0 || box.bottom > window.innerHeight)) {
        start.scrollIntoView?.({ block: 'center' });
      }
    } else registry.registry.delete(SOURCE_CURRENT);
  };
  const refind = (at: number) => {
    pattern = options ? findPattern(query, options) : { kind: 'empty' };
    matches = pattern.kind === 'pattern' ? findInText(text(), pattern.pattern) : [];
    const index = matches.findIndex((match) => match.from >= at);
    current = matches.length === 0 ? -1 : index < 0 ? 0 : index;
    paint();
  };
  let last = NO_SUMMARY;
  const summary = (): FindSummary => {
    const count = matches.length;
    last = same(last, { pattern: pattern.kind, count, replaceable: count, current });
    return last;
  };
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const write = (next: string, at: number) => {
    const element = body();
    if (element) element.textContent = next;
    apply(next);
    refind(at);
  };

  return {
    editable,
    search(nextQuery, nextOptions) {
      query = nextQuery;
      options = nextOptions;
      refind(matches[current]?.from ?? 0);
      changed();
    },
    step(dir) {
      if (matches.length > 0) {
        current = current < 0 ? 0 : (current + dir + matches.length) % matches.length;
        paint();
        changed();
      }
    },
    replace(replacement) {
      const match = matches[current];
      if (!editable || !match || pattern.kind !== 'pattern' || !options) return;
      const before = text();
      const piece = replacementFor(before, match, pattern.pattern, replacement, options);
      write(
        before.slice(0, match.from) + piece + before.slice(match.to),
        match.from + piece.length,
      );
      changed();
    },
    replaceAll(replacement) {
      if (!editable || pattern.kind !== 'pattern' || !options || matches.length === 0) return;
      write(replaceAllInText(text(), pattern.pattern, replacement, options).text, 0);
      changed();
    },
    close() {
      matches = [];
      current = -1;
      paint();
      changed();
    },
    focus() {
      body()?.focus();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    summary,
  };
}
