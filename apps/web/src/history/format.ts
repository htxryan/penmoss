/**
 * History's words for writers and line counts (Ryan's review of #192, finding 13): the one-line
 * rows under each day's heading. Its days and times are core's (`dayLabel`, `clockTime`,
 * `shortWhen` in `@penmoss/core/words`), as Android's are.
 */
import { splitFrontmatter } from '@penmoss/core/frontmatter-fence';
import type { HistoryAuthor } from './source';

/** Midnight of the day `ms` falls on, here: the key History groups its versions by. */
export function startOfDay(ms: number): number {
  const day = new Date(ms);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
}

/** `+3 −1 lines` as its two numbers; null for any other summary (`Title changed`). */
export function lineCounts(summary: string): { added: number; removed: number } | null {
  const match = /^\+(\d+) −(\d+) lines?$/.exec(summary);
  return match ? { added: Number(match[1]), removed: Number(match[2]) } : null;
}

/** A writer's name as History's tooltip says it: `Agent · Claude Code`, `Penmoss for Mac`. */
export const authorName = (author: HistoryAuthor) =>
  author.kind === 'agent' ? `Agent · ${author.label}` : author.label;

/** A version's markdown without its frontmatter (the title and tags): what Copy Text copies. */
export function bodyOf(markdown: string): string {
  return splitFrontmatter(markdown).body;
}
