/**
 * Shared ProseMirror helpers used across editor extensions: code-context checks, list node sets,
 * and a single trigger-query matcher for slash, link, footnote, and plugin suggestion menus.
 */
import type { ResolvedPos } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';
import { findSuggestionMatch, type SuggestionMatch, type Trigger } from '@tiptap/suggestion';

/** Node names of every ProseMirror list container in the editor schema. */
export const LIST_TYPES: ReadonlySet<string> = new Set(['bulletList', 'orderedList', 'taskList']);

/** Node names of every ProseMirror list item in the editor schema. */
export const LIST_ITEM_TYPES: ReadonlySet<string> = new Set(['listItem', 'taskItem']);

/** Placeholder inserted for non-text leaf nodes when scanning text before the caret. */
const LEAF = String.fromCharCode(0xfffc);

/** Whether the caret is in code: a code block, or inline code (stored or at the caret). */
export function inCode(state: EditorState): boolean {
  const { $from } = state.selection;
  if ($from.parent.type.spec.code) return true;
  return (state.storedMarks ?? $from.marks()).some((mark) => mark.type.spec.code);
}

/** Single-character trigger query options backed by TipTap's `findSuggestionMatch`. */
export interface SingleCharTriggerOptions {
  readonly kind: 'char';
  readonly allowSpaces?: boolean;
  readonly allowedPrefixes?: readonly string[] | null;
  readonly maxQuery: number;
  readonly reject?: RegExp | ((query: string) => boolean);
}

/** Multi-character trigger query options (e.g. `[[`, `[^`) scanned backward in the current textblock. */
export interface MultiCharTriggerOptions {
  readonly kind: 'prefix';
  readonly prefix: string;
  readonly optionalBefore?: string;
  readonly forbidBefore?: readonly string[];
  readonly maxQuery: number;
  readonly reject?: RegExp | ((query: string) => boolean);
}

export type TriggerQueryOptions = SingleCharTriggerOptions | MultiCharTriggerOptions;

function isRejected(
  reject: RegExp | ((query: string) => boolean) | undefined,
  query: string,
): boolean {
  if (!reject) return false;
  return typeof reject === 'function' ? reject(query) : reject.test(query);
}

/**
 * Builds a TipTap `Suggestion` `findSuggestionMatch` callback from declarative trigger options so
 * every suggestion menu shares one query-length, leaf-node, and boundary check.
 */
export function createTriggerQueryFinder(
  options: SingleCharTriggerOptions,
): (trigger: Trigger) => SuggestionMatch;
export function createTriggerQueryFinder(
  options: MultiCharTriggerOptions,
): (trigger: { $position: ResolvedPos }) => SuggestionMatch;
export function createTriggerQueryFinder(
  options: TriggerQueryOptions,
): (trigger: Trigger) => SuggestionMatch {
  if (options.kind === 'char') {
    return (trigger: Trigger): SuggestionMatch => {
      const match = findSuggestionMatch({
        ...trigger,
        ...(options.allowSpaces !== undefined ? { allowSpaces: options.allowSpaces } : {}),
        ...(options.allowedPrefixes !== undefined
          ? { allowedPrefixes: options.allowedPrefixes ? [...options.allowedPrefixes] : null }
          : {}),
      });
      if (!match) return null;
      const { query } = match;
      if (query.length > options.maxQuery || isRejected(options.reject, query)) return null;
      return match;
    };
  }

  const { prefix, optionalBefore, forbidBefore, maxQuery, reject } = options;
  return ({ $position }: { $position: ResolvedPos }): SuggestionMatch => {
    const text = $position.parent.textBetween(0, $position.parentOffset, undefined, LEAF);
    const open = text.lastIndexOf(prefix);
    if (open === -1) return null;
    const query = text.slice(open + prefix.length);
    if (query.includes(LEAF) || query.length > maxQuery || isRejected(reject, query)) return null;
    const before = text[open - 1];
    if (forbidBefore && before !== undefined && forbidBefore.includes(before)) return null;
    const start = optionalBefore !== undefined && before === optionalBefore ? open - 1 : open;
    const from = $position.start() + start;
    return { range: { from, to: $position.pos }, query, text: text.slice(start) };
  };
}
