import { describe, expect, it } from 'vitest';
import type { BaseDefinition, BaseView } from '../../src/bases';
import {
  columnWidth,
  directionWords,
  duplicateView,
  formulaCheck,
  newView,
  showsSummaries,
  sortByColumn,
  withSetting,
} from '../../src/bases';

const table: BaseView = { id: 'v1', type: 'table', name: 'Table', order: ['file.name', 'status'] };
const base: BaseDefinition = {
  formulas: { age: 'file.ctime.relative()' },
  properties: {},
  summaries: {},
  views: [table],
};

describe('a view’s helpers, shared by the Mac and the phone (PEN-271)', () => {
  it('sorts by a header: again reverses, with add it joins the sorts', () => {
    expect(sortByColumn(table, 'status', false)).toEqual([
      { property: 'status', direction: 'ASC' },
    ]);
    const sorted = { ...table, sort: [{ property: 'status', direction: 'ASC' as const }] };
    expect(sortByColumn(sorted, 'status', false)).toEqual([
      { property: 'status', direction: 'DESC' },
    ]);
    expect(sortByColumn(sorted, 'rating', true)).toEqual([
      { property: 'status', direction: 'ASC' },
      { property: 'rating', direction: 'ASC' },
    ]);
    expect(
      directionWords({ id: 'rating', label: 'rating', source: 'note', type: 'number' }),
    ).toEqual(['Low to High', 'High to Low']);
  });

  it('makes views: a Board’s lanes from the first Select, a copy named uniquely', () => {
    const board = newView(
      base,
      ' Lanes ',
      'kanban',
      { status: { type: 'select', options: [] } },
      'v2',
    );
    expect(board).toEqual({
      id: 'v2',
      type: 'kanban',
      name: 'Lanes',
      order: ['file.name', 'status'],
      groupBy: { property: 'status', direction: 'ASC' },
    });
    const copied = { ...base, views: [table, { ...table, id: 'v3', name: 'Table Copy' }] };
    expect(duplicateView(copied, table, 'v4').name).toBe('Table Copy 2');
  });

  it('keeps settings and widths as the file writes them', () => {
    const tall = withSetting(table, 'rowHeight', 'tall');
    expect(tall.settings).toEqual({ rowHeight: 'tall' });
    expect(withSetting(tall, 'rowHeight', undefined).settings).toBeUndefined();
    expect(showsSummaries(withSetting(table, 'penmossSummaryRow', false))).toBe(false);
    const sized = withSetting(table, 'columnSize', { 'note.status': 220 });
    expect(columnWidth(sized, 'status', undefined)).toBe(220);
    expect(columnWidth(table, 'file.name', undefined)).toBe(260);
  });

  it('checks Add Formula’s name and formula, then says what it gives on the first row', () => {
    expect(formulaCheck(base, '', 'rating', null).message).toBe(
      'Give the formula a name, such as age.',
    );
    expect(formulaCheck(base, '2x', 'rating', null).ok).toBe(false);
    expect(formulaCheck(base, 'age', 'rating', null).message).toBe(
      'This base already has a formula called “age”.',
    );
    expect(formulaCheck(base, 'double', '', null).message).toBe(
      'Write a formula, such as file.ctime.relative().',
    );
    expect(formulaCheck(base, 'double', 'rating *', null).message).toMatch(
      /^Can’t read this formula: /,
    );
    expect(formulaCheck(base, 'double', 'rating * 2', null)).toEqual({
      ok: true,
      message: 'Reads as a formula.',
    });
  });
});
