/**
 * Diacritic-insensitive, lower-case text folding shared by fuzzy matching and search operators.
 * Curly quotes and apostrophes fold to the straight ones a keyboard types, so "ryan's" finds
 * "Ryan’s List", and the other way round.
 *
 * Note: FTS tokenization (`search/tokenize.ts`) keeps its own `defaultFold` pinned byte-for-byte
 * to SQLite FTS5's `unicode61` tokenizer and intentionally does not use this helper.
 */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase();
}
