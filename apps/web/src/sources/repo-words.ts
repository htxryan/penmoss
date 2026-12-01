/**
 * Words for the notebook steps' repository and folder screens (T81, #229, A1562):
 * FirstRunRepos.tsx, which the first run and Add Notebook both show.
 */
import { timeAgo } from '@penmoss/core/words';

/** "2 min ago", "Nov 7", "Mar 2, 2024": when a repository was last pushed (core's `timeAgo`). */
export function pushedWords(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never pushed';
  const at = Date.parse(iso);
  return Number.isFinite(at) ? timeAgo(at, now) : '';
}
