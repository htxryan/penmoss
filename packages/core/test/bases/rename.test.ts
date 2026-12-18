import { describe, expect, it } from 'vitest';
import { emptyBase, renameInBase, renameInExpression, type BaseDefinition } from '../../src/bases';

describe('renaming a property in a base (PEN-377)', () => {
  it('renames the note’s property in expressions, and nothing else', () => {
    expect(renameInExpression('status == "status"', 'status', 'stage')).toBe('stage == "status"');
    expect(renameInExpression('note.status != null && file.status', 'status', 'stage')).toBe(
      'note.stage != null && file.status',
    );
    expect(renameInExpression('note["status"].contains("x")', 'status', 'stage')).toBe(
      'note.stage.contains("x")',
    );
    expect(renameInExpression('formula.status + status', 'status', 'my stage')).toBe(
      'formula.status + note["my stage"]',
    );
    // A function of that name is a function, not the property.
    expect(renameInExpression('max(rating, 3)', 'max', 'top')).toBe('max(rating, 3)');
    // Unparsable text is left alone.
    expect(renameInExpression('status ==', 'status', 'stage')).toBe('status ==');
  });

  it('renames columns, sorts, groups, summaries, settings, filters and formulas', () => {
    const base: BaseDefinition = {
      filters: { and: ['status != "Done"', 'file.inFolder("Reading")'] },
      formulas: { late: 'if(status == "Reading", 1, 0)' },
      properties: { status: { displayName: 'Status' } },
      summaries: {},
      views: [
        {
          id: 'v1',
          type: 'table',
          name: 'Table',
          order: ['file.name', 'note.status', 'rating'],
          sort: [{ property: 'status', direction: 'ASC' }],
          groupBy: { property: 'note.status', direction: 'DESC' },
          summaries: { status: 'Unique' },
          settings: { coordinates: 'note.status', label: 'status' },
        },
      ],
    };
    const next = renameInBase(base, 'status', 'stage')!;
    expect(next.filters).toEqual({ and: ['stage != "Done"', 'file.inFolder("Reading")'] });
    expect(next.formulas).toEqual({ late: 'if(stage == "Reading", 1, 0)' });
    expect(Object.keys(next.properties)).toEqual(['stage']);
    const view = next.views[0]!;
    expect(view.order).toEqual(['file.name', 'note.stage', 'rating']);
    expect(view.sort).toEqual([{ property: 'stage', direction: 'ASC' }]);
    expect(view.groupBy).toEqual({ property: 'note.stage', direction: 'DESC' });
    expect(view.summaries).toEqual({ stage: 'Unique' });
    expect(view.settings).toEqual({ coordinates: 'note.stage', label: 'status' });
  });

  it('merges into a property the base names already: one column, one sort, its own settings (B4)', () => {
    const base: BaseDefinition = {
      formulas: {},
      properties: { status: { displayName: 'Status' }, rating: { displayName: 'Stars' } },
      summaries: {},
      views: [
        {
          id: 'v1',
          type: 'table',
          name: 'Table',
          order: ['file.name', 'note.status', 'rating'],
          sort: [
            { property: 'status', direction: 'ASC' },
            { property: 'note.rating', direction: 'DESC' },
          ],
          summaries: { rating: 'Average', status: 'Unique' },
        },
      ],
    };
    const next = renameInBase(base, 'rating', 'status')!;
    expect(next.properties).toEqual({ status: { displayName: 'Status' } });
    const view = next.views[0]!;
    expect(view.order).toEqual(['file.name', 'note.status']);
    expect(view.sort).toEqual([{ property: 'status', direction: 'ASC' }]);
    expect(view.summaries).toEqual({ status: 'Unique' });
  });

  it('says when a base doesn’t name the property', () => {
    expect(renameInBase(emptyBase('v1'), 'status', 'stage')).toBeNull();
  });
});
