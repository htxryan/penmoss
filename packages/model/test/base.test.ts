import type { BaseDefinition } from '@penmoss/core/bases';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  isBase,
  readBase,
  removeView,
  setFilters,
  setFormula,
  setNewNotesIn,
  setPropertyConfig,
  setView,
  writeBase,
} from '../src/base';
import { initNote } from '../src/note';

function base(): Y.Doc {
  const doc = new Y.Doc();
  initNote(doc, { id: 'B', created: '2026-12-03T09:00:00+00:00', kind: 'base' }, 'Reading');
  return doc;
}

const definition: BaseDefinition = {
  filters: { and: ['file.inFolder("Reading")'] },
  formulas: { recommend: 'if(rating >= 4, "Recommend", "")', age: 'file.ctime.relative()' },
  properties: { 'formula.recommend': { displayName: 'Recommend' } },
  summaries: { spread: 'values.max() - values.min()' },
  views: [
    { id: 'v1', type: 'table', name: 'All Books', order: ['file.name', 'status'] },
    {
      id: 'v2',
      type: 'kanban',
      name: 'By Status',
      groupBy: { property: 'status', direction: 'ASC' },
    },
  ],
  newNotesIn: 'F1',
};

/** Two replicas of one document, each with its own edits, then each given the other's. */
function merge(a: Y.Doc, b: Y.Doc): void {
  const fromA = Y.encodeStateAsUpdate(a);
  const fromB = Y.encodeStateAsUpdate(b);
  Y.applyUpdate(a, fromB);
  Y.applyUpdate(b, fromA);
}

describe('a base’s definition in its document (B3)', () => {
  it('is a base, and reads back exactly what was written, in order', () => {
    const doc = base();
    expect(isBase(doc)).toBe(true);
    writeBase(doc, definition);
    expect(readBase(doc)).toEqual(definition);
    // Writing it again changes nothing.
    const before = Y.encodeStateVector(doc);
    writeBase(doc, definition);
    expect(Y.encodeStateVector(doc)).toEqual(before);
  });

  it('two devices changing different views both keep their change', () => {
    const a = base();
    writeBase(a, definition);
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    setView(a, { ...definition.views[0]!, sort: [{ property: 'rating', direction: 'DESC' }] });
    setView(b, { ...definition.views[1]!, name: 'Board' });
    setFormula(b, 'age', null);
    merge(a, b);
    expect(readBase(a)).toEqual(readBase(b));
    const merged = readBase(a);
    expect(merged.views.map((view) => view.name)).toEqual(['All Books', 'Board']);
    expect(merged.views[0]!.sort).toEqual([{ property: 'rating', direction: 'DESC' }]);
    expect(Object.keys(merged.formulas)).toEqual(['recommend']);
  });

  it('adds views last or before another, removes them, and sets the rest one part at a time', () => {
    const doc = base();
    writeBase(doc, definition);
    setView(doc, { id: 'v3', type: 'cards', name: 'Covers' });
    setView(doc, { id: 'v4', type: 'table', name: 'To Read' }, null, 'v2');
    expect(readBase(doc).views.map((view) => view.id)).toEqual(['v1', 'v4', 'v2', 'v3']);
    removeView(doc, 'v1');
    setFilters(doc, null);
    setNewNotesIn(doc, null);
    setPropertyConfig(doc, 'formula.recommend', {});
    setFormula(doc, 'new', 'now()');
    const read = readBase(doc);
    expect(read.views.map((view) => view.id)).toEqual(['v4', 'v2', 'v3']);
    expect(read.filters).toBeUndefined();
    expect(read.newNotesIn).toBeUndefined();
    expect(read.properties).toEqual({});
    expect(Object.keys(read.formulas)).toEqual(['recommend', 'age', 'new']);
  });
});
