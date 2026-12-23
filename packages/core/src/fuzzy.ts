/**
 * Fuzzy matching, the one ranking every list uses: note titles (T16 `[[` completion, Android's
 * link search) and the palette, Quick Open and the pickers (T20). Every query character must
 * appear in order in the text, ignoring case and accents; matches that start words, run together
 * or start the title rank higher, and an exact title ranks highest. DOM-free and synchronous:
 * the editor ranks the local registry on each keystroke, offline included.
 */

import { foldText } from './fold';

const BOUNDARY = /[\s\-_/.,:;()[\]{}'"#|]/;
/** Whether each character seen so far ends a word: asked of every title on every keystroke. */
const boundaries = new Map<number, boolean>();

function isBoundary(text: string, index: number): boolean {
  if (index === 0) return true;
  const code = text.charCodeAt(index - 1);
  let is = boundaries.get(code);
  if (is === undefined) boundaries.set(code, (is = BOUNDARY.test(text[index - 1]!)));
  return is;
}

/**
 * A score for `text` against `query` (higher is better), or null when the
 * query's characters do not all appear in order. An empty query scores 0.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = foldText(query.trim());
  return foldedScore(q, charsOf(q), foldText(text));
}

/** A match and where it is, for highlighting. */
export interface FuzzyMatch {
  readonly score: number;
  /** The matched characters' positions in the text (UTF-16 offsets, as `indexOf` gives). */
  readonly indices: readonly number[];
}

export interface FuzzyMatchOptions {
  /**
   * False: no match when the letters are scattered across a long text, unless the query appears
   * in it as it is (the palette and the pickers, where a few letters would match most rows).
   * Defaults to true.
   */
  readonly scattered?: boolean;
}

/**
 * `fuzzyScore` with the matched positions (the palette and pickers highlight them), or null.
 * An empty query matches with no positions.
 */
export function fuzzyMatch(
  query: string,
  text: string,
  options: FuzzyMatchOptions = {},
): FuzzyMatch | null {
  const q = foldText(query.trim());
  const { folded, origin } = foldMapped(text);
  const positions: number[] = [];
  const score = foldedScore(q, charsOf(q), folded, positions);
  if (score === null) return null;
  if (options.scattered === false && isScattered(positions, q, folded)) return null;
  return { score, indices: [...new Set(positions.map((at) => origin[at]!))] };
}

/** Whether a match's letters lie far apart, in a text that does not hold the query as it is. */
function isScattered(positions: readonly number[], q: string, folded: string): boolean {
  if (positions.length === 0) return false;
  const spread = positions.at(-1)! - positions[0]!;
  return spread > positions.length * 3 + 4 && !folded.includes(q);
}

/**
 * `fold`, one character at a time, with each folded code unit's offset in `text`: a character
 * whose folded form is longer or shorter (an accent typed as its own mark) keeps the map true.
 */
function foldMapped(text: string): { folded: string; origin: number[] } {
  let folded = '';
  const origin: number[] = [];
  let at = 0;
  for (const char of text) {
    const part = foldText(char);
    folded += part;
    for (let i = 0; i < part.length; i++) origin.push(at);
    at += char.length;
  }
  return { folded, origin };
}

/** Splits text into runs, marking the matched characters (`indices`, as `fuzzyMatch` gives). */
export function highlightRuns(
  text: string,
  indices: readonly number[],
): Array<{ readonly text: string; readonly match: boolean }> {
  const matched = new Set(indices);
  const runs: Array<{ text: string; match: boolean }> = [];
  let at = 0;
  for (const char of text) {
    const match = matched.has(at);
    at += char.length;
    const last = runs.at(-1);
    if (last && last.match === match) last.text += char;
    else runs.push({ text: char, match });
  }
  return runs;
}

/** The characters of a folded query to look for. */
const charsOf = (q: string): readonly string[] => [...q].filter((char) => char !== ' ');

/**
 * `fuzzyScore` for a query (and its `charsOf`) and text already folded (`fold`); `positions`,
 * when given, gets the matched offsets in `t`.
 */
function foldedScore(
  q: string,
  chars: readonly string[],
  t: string,
  positions?: number[],
): number | null {
  if (q === '') return 0;
  if (t === q) {
    for (let i = 0; i < t.length; i++) if (t[i] !== ' ') positions?.push(i);
    return 1000;
  }
  // Greedy, preferring word starts: for each query character, the next word
  // start holding it if there is one before a plain occurrence would be used.
  let score = 0;
  let from = 0;
  let previous = -2;
  for (let n = 0; n < chars.length; n++) {
    const char = chars[n]!;
    let at = t.indexOf(char, from);
    if (at === -1) return null;
    if (at !== previous + 1) {
      for (let i = t.indexOf(char, at + 1); i !== -1; i = t.indexOf(char, i + 1)) {
        if (isBoundary(t, i) && !isBoundary(t, at) && isSubsequence(chars, n + 1, t, i + 1)) {
          at = i;
          break;
        }
      }
    }
    if (at === previous + 1) score += 6;
    if (isBoundary(t, at)) score += 8;
    if (at === 0) score += 10;
    score -= Math.min(at - from, 10) * 0.5;
    positions?.push(at);
    previous = at;
    from = at + 1;
  }
  if (t.startsWith(q)) score += 40;
  else if (t.includes(q)) score += 20;
  // Shorter titles win ties: the match covers more of them.
  return score - t.length * 0.05;
}

function isSubsequence(chars: readonly string[], from: number, text: string, at: number): boolean {
  let position = at;
  for (let i = from; i < chars.length; i++) {
    position = text.indexOf(chars[i]!, position);
    if (position === -1) return false;
    position++;
  }
  return true;
}

/** `items` matching `query`, best first (ties keep their order), at most `limit`. */
export function fuzzyFilter<T>(
  items: readonly T[],
  query: string,
  text: (item: T) => string,
  limit = Infinity,
): T[] {
  return rank(items, foldText(query.trim()), (item) => foldText(text(item)), limit);
}

function rank<T>(
  items: readonly T[],
  query: string,
  folded: (item: T) => string,
  limit: number,
): T[] {
  if (limit <= 0) return [];
  const chars = charsOf(query);
  const best = new BestOf<T>(limit);
  for (const item of items) {
    const score = foldedScore(query, chars, folded(item));
    if (score !== null) best.add(item, score);
  }
  return best.take();
}

/**
 * The `limit` best of the items added, best first; ties keep the order they were added in. A list
 * of eight suggestions never sorts every title.
 */
export class BestOf<T> {
  private scored: Scored<T>[] = [];
  /** The worst score still wanted, once more than enough are kept. */
  private floor = -Infinity;
  private added = 0;
  private readonly enough: number;

  constructor(private readonly limit: number) {
    this.enough = Math.max(limit * 8, 256);
  }

  add(item: T, score: number): void {
    // One that only ties the worst came later, so it ranks after it.
    if (score <= this.floor) return;
    this.scored.push({ item, score, index: this.added++ });
    if (this.scored.length < this.enough) return;
    this.cut();
    this.floor = this.scored.at(-1)!.score;
  }

  take(): T[] {
    this.cut();
    return this.scored.map((entry) => entry.item);
  }

  private cut(): void {
    this.scored = this.scored
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, this.limit);
  }
}

interface Scored<T> {
  readonly item: T;
  readonly score: number;
  readonly index: number;
}

/**
 * Folded texts a matcher keeps; past this many it starts again (renames leave old ones behind).
 * Well above the notes of a big notebook (50,000): below that, every keystroke folded them all.
 */
const MAX_FOLDED = 200_000;

/**
 * `fuzzyFilter` for ranking the same texts on every keystroke (`[[`
 * completion over the whole workspace): each text is folded once and kept.
 */
export class FuzzyMatcher {
  private readonly folded = new Map<string, string>();
  /** The last query asked of `score`, as it is matched. */
  private asked = { query: '', q: '', chars: [] as readonly string[] };
  private readonly positions: number[] = [];

  filter<T>(items: readonly T[], query: string, text: (item: T) => string, limit = Infinity): T[] {
    return rank(items, foldText(query.trim()), (item) => this.fold(text(item)), limit);
  }

  /** `fuzzyMatch`'s score with `scattered: false`: what a picker ranks thousands of rows by. */
  score(query: string, text: string): number | null {
    if (this.asked.query !== query) {
      const q = foldText(query.trim());
      this.asked = { query, q, chars: charsOf(q) };
    }
    const { q, chars } = this.asked;
    const folded = this.fold(text);
    this.positions.length = 0;
    const score = foldedScore(q, chars, folded, this.positions);
    return score === null || isScattered(this.positions, q, folded) ? null : score;
  }

  private fold(text: string): string {
    let folded = this.folded.get(text);
    if (folded === undefined) {
      if (this.folded.size >= MAX_FOLDED) this.folded.clear();
      folded = foldText(text);
      this.folded.set(text, folded);
    }
    return folded;
  }
}
