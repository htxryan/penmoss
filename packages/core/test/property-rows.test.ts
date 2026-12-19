import { describe, expect, it } from 'vitest';
import { propertyRows } from '../src/properties';

describe('propertyRows (PEN-377)', () => {
  it('counts each property’s notes, types it, and lists the schema’s too', () => {
    const rows = propertyRows(
      [
        { status: 'Reading', rating: 5 },
        { status: 'Done', rating: 4, due: '2026-12-01' },
        { rating: 'n/a' },
      ],
      {
        status: { type: 'select', options: [{ value: 'Reading', colour: 'blue' }] },
        archived: { type: 'checkbox' },
      },
    );
    expect(rows.map((row) => [row.name, row.type, row.notes])).toEqual([
      ['archived', 'checkbox', 0],
      ['due', 'date', 1],
      ['rating', 'number', 3],
      ['status', 'select', 2],
    ]);
    expect(rows[3]!.options).toEqual([{ value: 'Reading', colour: 'blue' }]);
  });
});
