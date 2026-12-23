import type { BaseDefinition } from '@penmoss/core/bases';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { readBase, setView, writeBase } from '../src/base';
import { BaseChangeError, applyBaseChange, findView } from '../src/base-edit';
import { restoreContent } from '../src/history';
import { initNote } from '../src/note';

/** A base with a Table and a Board, as the phone's sheets and the Mac's page change it (PEN-271). */
function base(): Y.Doc {
  const doc = new Y.Doc();
  initNote(doc, { id: 'B', created: '2026-12-03T09:00:00+00:00', kind: 'base' }, 'Reading');
  const definition: BaseDefinition = {
    filters: { and: ['file.inFolder("Reading")'] },
    formulas: {},
    properties: {},
    summaries: {},
    views: [
      { id: 'v1', type: 'table', name: 'Table', order: ['file.name', 'status', 'rating'] },
      {
        id: 'v2',
        type: 'kanban',
        name: 'By Status',
        groupBy: { property: 'status', direction: 'ASC' },
      },
    ],
  };
  writeBase(doc, definition);
  return doc;
}

const error = (run: () => unknown) => {
  try {
    run();
  } catch (caught) {
    return caught instanceof BaseChangeError ? caught.code : 'other';
  }
  return null;
};

describe('a base’s changes, one at a time (PEN-271)', () => {
  it('finds a view by its id or its name, in any case', () => {
    const definition = readBase(base());
    expect(findView(definition, 'v2')?.name).toBe('By Status');
    expect(findView(definition, ' by status ')?.id).toBe('v2');
    expect(findView(definition, 'Cards')).toBeUndefined();
  });

  it('adds, duplicates, renames and deletes views, refusing a clash and the last view', () => {
    const doc = base();
    const schema = { status: { type: 'select' as const, options: [] } };
    const added = applyBaseChange(doc, { op: 'addView', name: 'Lanes', layout: 'kanban' }, schema);
    // A new Board's lanes come from the first Select among the first view's columns.
    expect(readBase(doc).views.find((view) => view.id === added)?.groupBy).toEqual({
      property: 'status',
      direction: 'ASC',
    });
    expect(
      error(() => applyBaseChange(doc, { op: 'addView', name: 'table', layout: 'table' })),
    ).toBe('invalid_change');
    // A plugin's layout is named as its manifest names it (PEN-376); anything else is refused.
    expect(error(() => applyBaseChange(doc, { op: 'addView', name: 'Map', layout: 'Map!' }))).toBe(
      'invalid_change',
    );
    const copy = applyBaseChange(doc, { op: 'duplicateView', view: 'Table' });
    expect(readBase(doc).views.map((view) => view.name)).toEqual([
      'Table',
      'Table Copy',
      'By Status',
      'Lanes',
    ]);
    applyBaseChange(doc, { op: 'moveView', view: 'Lanes', before: 'Table' });
    applyBaseChange(doc, { op: 'moveView', view: 'Table Copy', before: null });
    expect(readBase(doc).views.map((view) => view.name)).toEqual([
      'Lanes',
      'Table',
      'By Status',
      'Table Copy',
    ]);
    applyBaseChange(doc, { op: 'renameView', view: copy!, name: 'Shelf' });
    applyBaseChange(doc, { op: 'deleteView', view: 'Lanes' });
    applyBaseChange(doc, { op: 'deleteView', view: 'By Status' });
    applyBaseChange(doc, { op: 'deleteView', view: 'Shelf' });
    expect(error(() => applyBaseChange(doc, { op: 'deleteView', view: 'Table' }))).toBe(
      'last_view',
    );
    expect(error(() => applyBaseChange(doc, { op: 'renameView', view: 'Nope', name: 'X' }))).toBe(
      'view_not_found',
    );
  });

  it('sets a view’s keys and settings, null taking one out, and refuses what isn’t one', () => {
    const doc = base();
    applyBaseChange(doc, { op: 'setView', view: 'Table', key: 'limit', value: 10 });
    applyBaseChange(doc, { op: 'setSetting', view: 'Table', key: 'rowHeight', value: 'tall' });
    expect(readBase(doc).views[0]).toMatchObject({ limit: 10, settings: { rowHeight: 'tall' } });
    applyBaseChange(doc, { op: 'setView', view: 'Table', key: 'limit', value: null });
    applyBaseChange(doc, { op: 'setSetting', view: 'Table', key: 'rowHeight', value: null });
    expect(readBase(doc).views[0]).toEqual({
      id: 'v1',
      type: 'table',
      name: 'Table',
      order: ['file.name', 'status', 'rating'],
    });
    expect(
      error(() =>
        applyBaseChange(doc, { op: 'setSetting', view: 'Table', key: 'order', value: [] }),
      ),
    ).toBe('invalid_change');
  });

  it('sorts by a header, again reversing it', () => {
    const doc = base();
    applyBaseChange(doc, { op: 'sortColumn', view: 'Table', property: 'rating' });
    applyBaseChange(doc, { op: 'sortColumn', view: 'Table', property: 'rating' });
    expect(readBase(doc).views[0]?.sort).toEqual([{ property: 'rating', direction: 'DESC' }]);
  });

  it('sets a filter from the builder’s tree or one expression; none, or true, clears it', () => {
    const doc = base();
    applyBaseChange(doc, {
      op: 'setFilter',
      scope: 'view',
      view: 'Table',
      tree: {
        kind: 'group',
        mode: 'all',
        items: [{ kind: 'condition', property: 'rating', op: 'atMost', value: 4 }],
      },
    });
    expect(readBase(doc).views[0]?.filters).toEqual({ and: ['rating <= 4'] });
    applyBaseChange(doc, { op: 'setFilter', scope: 'all', expression: 'status == "Reading"' });
    expect(readBase(doc).filters).toEqual({ and: ['status == "Reading"'] });
    applyBaseChange(doc, { op: 'setFilter', scope: 'all', expression: 'true' });
    applyBaseChange(doc, { op: 'setFilter', scope: 'view', view: 'Table', expression: '' });
    expect(readBase(doc).filters).toBeUndefined();
    expect(readBase(doc).views[0]?.filters).toBeUndefined();
  });

  it('sets formulas, display names and where new notes go', () => {
    const doc = base();
    applyBaseChange(doc, { op: 'setFormula', name: 'double', expression: 'rating * 2' });
    applyBaseChange(doc, { op: 'setDisplayName', property: 'formula.double', name: ' Double ' });
    applyBaseChange(doc, { op: 'setNewNotesIn', folderId: '/' });
    expect(readBase(doc)).toMatchObject({
      formulas: { double: 'rating * 2' },
      properties: { 'formula.double': { displayName: 'Double' } },
      newNotesIn: '/',
    });
    applyBaseChange(doc, { op: 'setDisplayName', property: 'formula.double', name: null });
    applyBaseChange(doc, { op: 'setFormula', name: 'double', expression: null });
    expect(readBase(doc).formulas).toEqual({});
  });
});

describe('restoring a base version (PEN-311 item 11)', () => {
  it('brings back its views, filter and order', () => {
    const doc = base();
    const version = new Y.Doc();
    Y.applyUpdate(version, Y.encodeStateAsUpdate(doc));
    applyBaseChange(doc, { op: 'moveView', view: 'By Status', before: 'Table' });
    applyBaseChange(doc, { op: 'renameView', view: 'Table', name: 'Shelf' });
    applyBaseChange(doc, { op: 'addView', name: 'Covers', layout: 'cards' });
    expect(restoreContent(doc, version)).toBe(true);
    expect(readBase(doc).views.map((view) => view.name)).toEqual(['Table', 'By Status']);
    expect(readBase(doc).filters).toEqual({ and: ['file.inFolder("Reading")'] });
  });
});

describe('views two devices added at once', () => {
  it('still take one between them', () => {
    const one = base();
    const two = new Y.Doc();
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one));
    // Both go last, with one order key.
    setView(one, { id: 'v3', type: 'table', name: 'Mine' });
    setView(two, { id: 'v4', type: 'table', name: 'Theirs' });
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two));
    setView(one, { id: 'v5', type: 'cards', name: 'Between' }, null, 'v4');
    expect(readBase(one).views.map((view) => view.id)).toEqual(['v1', 'v2', 'v3', 'v5', 'v4']);
  });
});
