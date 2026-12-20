import { timeAgo } from '../ui-data/words';
import { conditionCount, filterTree } from './conditions';
import type { BaseDefinition, BaseView } from './definition';
import { propertyLabel, type QueryResult } from './query';

/**
 * A view's facts for the base's header (PEN-278), in order: how many notes it shows ("61 Notes",
 * "12 of 61 Notes"), its filter conditions ("1 Filter"), its sort ("Sorted by Rank"), its group
 * ("Grouped by Status") and when a note in it last changed ("Updated 3 h ago"). A fact the view
 * doesn't have is left out. The Mac and Android join them with " · ". `labelOf` names a property as
 * the view's tools do; by default its `displayName`, else its name.
 */
export function baseStats(
  base: BaseDefinition,
  view: BaseView,
  result: Pick<QueryResult, 'rows' | 'total'>,
  labelOf: (id: string) => string = (id) => propertyLabel(base, id),
  now: number = Date.now(),
  timeZone?: string,
): string[] {
  const { total } = result;
  const shown = result.rows.length;
  const notes = total === 1 ? 'Note' : 'Notes';
  const stats = [shown === total ? `${total} ${notes}` : `${shown} of ${total} ${notes}`];
  const filters =
    conditionCount(filterTree(base.filters)) + conditionCount(filterTree(view.filters));
  if (filters > 0) stats.push(`${filters} ${filters === 1 ? 'Filter' : 'Filters'}`);
  const sorts = (view.sort ?? []).map((sort) => labelOf(sort.property));
  if (sorts.length > 0) stats.push(`Sorted by ${sorts.join(', ')}`);
  const group = view.groupBy?.property;
  if (group) stats.push(`Grouped by ${labelOf(group)}`);
  let updated = 0;
  for (const row of result.rows) updated = Math.max(updated, row.file.mtime);
  if (updated > 0) stats.push(`Updated ${timeAgo(updated, now, timeZone)}`);
  return stats;
}
