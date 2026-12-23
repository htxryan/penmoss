/**
 * Find and Replace inside one note (PEN-360): the matching every surface shares, the editor's
 * find (each paragraph, heading or cell on its own) and the Markdown source's (the body's text).
 * Plain text by default, or a regular expression; Match Case and Whole Word as options.
 */
import { asWholeWord, escapeRegExp } from './whole-word';

export interface FindOptions {
  /** Upper and lower case differ. */
  readonly matchCase: boolean;
  /** No letter, digit or `_` just before or after a match. */
  readonly wholeWord: boolean;
  /** The query is a regular expression, and the replacement may use `$1`, `$&` and `$<name>`. */
  readonly regex: boolean;
}

export const DEFAULT_FIND_OPTIONS: FindOptions = {
  matchCase: false,
  wholeWord: false,
  regex: false,
};

/** A match, as offsets into the text searched (`to` exclusive). */
export interface TextMatch {
  readonly from: number;
  readonly to: number;
}

/** The query, ready to search: a pattern, nothing to search for, or not a valid pattern. */
export type FindPattern =
  | { readonly kind: 'pattern'; readonly pattern: RegExp }
  | { readonly kind: 'empty' }
  | { readonly kind: 'invalid' };

/** Longest query searched for, so a paste of a whole note doesn't build a huge pattern. */
export const MAX_FIND_QUERY = 1000;

/** Matches found in one note at most; a count past it reads as "1,000+" (`findCountLabel`). */
export const MAX_FIND_MATCHES = 1000;

/** `source` with each quote or apostrophe matching its straight and curly forms alike. */
const anyQuotes = (source: string): string =>
  source.replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]');

/**
 * The pattern for `query` with `options`, or why there is none. Plain text finds "don’t" for
 * "don't", as a browser's find does; Match Case and a regular expression take quotes as typed.
 */
export function findPattern(
  query: string,
  options: FindOptions = DEFAULT_FIND_OPTIONS,
): FindPattern {
  if (query.length === 0) return { kind: 'empty' };
  if (query.length > MAX_FIND_QUERY) return { kind: 'invalid' };
  let source = options.regex ? query : escapeRegExp(query);
  if (!options.regex && !options.matchCase) source = anyQuotes(source);
  if (options.wholeWord) source = asWholeWord(source);
  try {
    return { kind: 'pattern', pattern: new RegExp(source, `gmu${options.matchCase ? '' : 'i'}`) };
  } catch {
    return { kind: 'invalid' };
  }
}

/**
 * Every match of `pattern` in `text`, in order, at most `limit`. A pattern that can match
 * nothing (`a*`, `^`) skips its empty matches: there is nothing to show or replace there.
 */
export function findInText(text: string, pattern: RegExp, limit = MAX_FIND_MATCHES): TextMatch[] {
  const out: TextMatch[] = [];
  const global = pattern.global ? pattern : new RegExp(pattern.source, `${pattern.flags}g`);
  global.lastIndex = 0;
  for (;;) {
    const match = global.exec(text);
    if (!match) break;
    if (match[0].length === 0) {
      // Step past the empty match, a whole code point at a time (the `u` flag).
      const code = text.codePointAt(global.lastIndex);
      global.lastIndex += code !== undefined && code > 0xffff ? 2 : 1;
      if (global.lastIndex > text.length) break;
      continue;
    }
    out.push({ from: match.index, to: match.index + match[0].length });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * What replaces the match `text[match.from, match.to)`: `replacement` as typed, or with a
 * regular expression's `$1`, `$&` and `$<name>` filled in. The match is tried again on the whole
 * text, so lookarounds (Whole Word) see what is around it.
 */
export function replacementFor(
  text: string,
  match: TextMatch,
  pattern: RegExp,
  replacement: string,
  options: FindOptions,
): string {
  if (!options.regex) return replacement;
  const sticky = new RegExp(pattern.source, pattern.flags.replace('g', '') + 'y');
  sticky.lastIndex = match.from;
  const found = sticky.exec(text);
  if (!found || found[0].length !== match.to - match.from) return replacement;
  return expand(found, replacement);
}

/** `replacement` with `$$`, `$&`, `$1`…`$99` and `$<name>` filled in from `found`. */
function expand(found: RegExpExecArray, replacement: string): string {
  return replacement.replace(
    /\$(\$|&|\d{1,2}|<([^>]*)>)/g,
    (whole, token: string, name?: string) => {
      if (token === '$') return '$';
      if (token === '&') return found[0];
      if (name !== undefined) return found.groups?.[name] ?? '';
      const index = Number(token);
      if (index > 0 && index < found.length) return found[index] ?? '';
      return whole;
    },
  );
}

/** `text` with every match of `pattern` replaced, and how many were. */
export function replaceAllInText(
  text: string,
  pattern: RegExp,
  replacement: string,
  options: FindOptions,
): { readonly text: string; readonly count: number } {
  const matches = findInText(text, pattern, Number.POSITIVE_INFINITY);
  let out = '';
  let at = 0;
  for (const match of matches) {
    out += text.slice(at, match.from) + replacementFor(text, match, pattern, replacement, options);
    at = match.to;
  }
  return { text: out + text.slice(at), count: matches.length };
}

/** The find bar's count: "3 of 12", "No Matches", "Not a Valid Pattern", or nothing yet. */
export function findCountLabel(state: {
  readonly pattern: FindPattern['kind'];
  readonly count: number;
  /** The current match, from 0; -1 when none is. */
  readonly current: number;
}): string {
  if (state.pattern === 'empty') return '';
  if (state.pattern === 'invalid') return 'Not a Valid Pattern';
  if (state.count === 0) return 'No Matches';
  const total =
    state.count >= MAX_FIND_MATCHES
      ? `${MAX_FIND_MATCHES.toLocaleString('en-GB')}+`
      : String(state.count);
  if (state.current >= 0) return `${state.current + 1} of ${total}`;
  return state.count === 1 ? '1 Match' : `${total} Matches`;
}
