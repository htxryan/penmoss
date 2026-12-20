/** `text` with every regular-expression character escaped, to match as written. */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * `name` as a whole word in any case: no letter, digit or `_` just before or after it. The
 * scrubbers that remove known names (feedback reports and usage analytics) use it.
 */
export function wholeWord(name: string): RegExp {
  return new RegExp(asWholeWord(escapeRegExp(name)), 'giu');
}

/** A pattern's `source` matched only as a whole word (Find's Whole Word, PEN-360, too). */
export function asWholeWord(source: string): string {
  return `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
}

/**
 * A whole-word, case-ignoring pattern matching any of `names` (longest first so `"Penmoss Plan"`
 * wins over `"Penmoss"`), treating `_` as a word character like `wholeWord` and Find's Whole Word.
 * Returns null when no name holds a letter or digit.
 */
export function mentionPattern(names: readonly string[], flags = 'giu'): RegExp | null {
  const wanted = [
    ...new Set(names.map((name) => name.trim()).filter((name) => WORD_CHAR.test(name))),
  ].sort((a, b) => b.length - a.length);
  if (wanted.length === 0) return null;
  return new RegExp(asWholeWord(wanted.map(escapeRegExp).join('|')), flags);
}
