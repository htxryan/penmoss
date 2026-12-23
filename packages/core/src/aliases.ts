/**
 * Note aliases (PEN-365): Obsidian's `aliases` property, the other names a note goes by
 * (`aliases: [PM, Penmoss Plan]`, or one name as text). `[[` completion, Quick Open, Search and
 * Unlinked Mentions match a note by any of them. A link to an alias keeps the note's title as
 * its target and shows the alias (`[[Title|Alias]]`), so `[[Alias]]` alone does not resolve.
 */
import { foldText } from './search/operators';

/** The property that holds a note's aliases. */
export const ALIASES_PROPERTY = 'aliases';

/** The most aliases read from one note. */
export const MAX_ALIASES = 20;

/** A note's aliases from its properties: a list, or one text; trimmed, each once. */
export function aliasesOf(properties: Readonly<Record<string, unknown>> | undefined): string[] {
  const value = properties?.[ALIASES_PROPERTY];
  if (value === undefined || value === null) return [];
  const raw = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const each of raw) {
    if (typeof each !== 'string' && typeof each !== 'number') continue;
    const alias = String(each).trim();
    const key = alias.toLowerCase();
    if (!alias || seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
    if (out.length === MAX_ALIASES) break;
  }
  return out;
}

/** How well an alias matches: 3 the whole alias, 2 its start, 1 the start of one of its words. */
function aliasScore(alias: string, query: string): number {
  const folded = foldText(alias);
  if (folded === query) return 3;
  if (folded.startsWith(query)) return 2;
  return folded.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(query)) ? 1 : 0;
}

/**
 * The alias a query names (the best match: the whole alias, then its start, then a word's
 * start), or null. The query matches as typed, ignoring case and accents.
 */
export function aliasHit(aliases: readonly string[], query: string): string | null {
  const wanted = foldText(query.trim());
  if (!wanted) return null;
  let best: string | null = null;
  let bestScore = 0;
  for (const alias of aliases) {
    const score = aliasScore(alias, wanted);
    if (score > bestScore) {
      best = alias;
      bestScore = score;
    }
  }
  return best;
}

/** How a search result found by an alias says so (its snippet), with the alias marked. */
export const aliasSnippet = (alias: string): string => `Also Called \u0002${alias}\u0003`;
