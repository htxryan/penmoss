/**
 * Diacritic-insensitive, lower-case text folding shared by fuzzy matching and search operators.
 *
 * Note: FTS tokenization (`search/tokenize.ts`) keeps its own `defaultFold` pinned byte-for-byte
 * to SQLite FTS5's `unicode61` tokenizer and intentionally does not use this helper.
 */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
