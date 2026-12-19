/** `text` with every regular-expression character escaped, to match as written. */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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
