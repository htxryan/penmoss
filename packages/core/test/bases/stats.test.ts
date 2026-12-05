import { describe, expect, it } from 'vitest';
import type { BaseDefinition, BaseView, QueryResult } from '../../src/bases';
import { baseStats } from '../../src/bases';

const now = Date.UTC(2026, 11, 5, 15, 0);
type Row = QueryResult['rows'][number];
const row = (id: string, mtime: number) => ({ id, file: { mtime }, values: {} }) as unknown as Row;
const view: BaseView = { id: 'v1', type: 'table', name: 'All Systems', order: ['file.name'] };
const base: BaseDefinition = {
  formulas: {},
  properties: { rank: { displayName: 'Rank' } },
  summaries: {},
  views: [view],
};

describe('a base’s header stats, the same on the Mac and Android (PEN-278)', () => {
  it('says only how many notes when the view has no filter, sort or group', () => {
    expect(baseStats(base, view, { rows: [], total: 0 }, undefined, now)).toEqual(['0 Notes']);
    expect(
      baseStats(base, view, { rows: [row('a', now - 30_000)], total: 1 }, undefined, now),
    ).toEqual(['1 Note', 'Updated just now']);
  });

  it('names the filter, the sort, the group and the latest change, in that order', () => {
    const filtered: BaseView = {
      ...view,
      filters: { and: ['status == "Planned"'] },
      sort: [{ property: 'rank', direction: 'ASC' }],
      groupBy: { property: 'status', direction: 'ASC' },
    };
    const rows = [row('a', now - 3 * 3_600_000 - 60_000), row('b', now - 5 * 3_600_000)];
    expect(
      baseStats(
        { ...base, filters: 'file.inFolder("Systems")' },
        filtered,
        { rows, total: 61 },
        undefined,
        now,
      ),
    ).toEqual([
      '2 of 61 Notes',
      '2 Filters',
      'Sorted by Rank',
      'Grouped by status',
      'Updated 3 h ago',
    ]);
  });

  it('names a property as the caller does', () => {
    const sorted: BaseView = { ...view, sort: [{ property: 'size', direction: 'DESC' }] };
    expect(baseStats(base, sorted, { rows: [], total: 0 }, () => 'Size', now)).toEqual([
      '0 Notes',
      'Sorted by Size',
    ]);
  });
});
