/**
 * The notebook's property schema in the WorkspaceDoc (PEN-267, B6): one entry per property name,
 * merging on its own, so two devices editing two names' options both keep theirs; a value set in
 * a note becomes an option; Edit Options… renames and deletes options in a note's value.
 */
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { initNote } from '../src/note';
import { readProperty, remapPropertyOptions, setProperty } from '../src/properties';
import {
  addPropertyOptions,
  readPropertySchema,
  readWorkspace,
  setPropertySchemaEntry,
  WorkspaceError,
} from '../src/workspace';

function sync(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

const status = {
  type: 'select' as const,
  options: [
    { value: 'To Read', colour: 'slate' as const },
    { value: 'Reading', colour: 'ochre' as const },
  ],
};

describe('the property schema', () => {
  it('keeps each name’s type and options, cleaned, and null removes the entry', () => {
    const doc = new Y.Doc();
    expect(readWorkspace(doc).propertySchema).toBeUndefined();
    setPropertySchemaEntry(doc, 'status', status);
    setPropertySchemaEntry(doc, 'rating', { type: 'number' });
    expect(readPropertySchema(doc)).toEqual({ status, rating: { type: 'number' } });
    expect(readWorkspace(doc).propertySchema).toEqual({ status, rating: { type: 'number' } });
    setPropertySchemaEntry(doc, 'rating', null);
    expect(readPropertySchema(doc)).toEqual({ status });
    expect(() => setPropertySchemaEntry(doc, 'a/b', status)).toThrow(WorkspaceError);
  });

  it('writes nothing when an entry is unchanged', () => {
    const doc = new Y.Doc();
    setPropertySchemaEntry(doc, 'status', status);
    let updates = 0;
    doc.on('update', () => (updates += 1));
    setPropertySchemaEntry(doc, 'status', { ...status });
    expect(updates).toBe(0);
  });

  it('adds a choice’s new values as options, and leaves other types alone', () => {
    const doc = new Y.Doc();
    setPropertySchemaEntry(doc, 'status', status);
    setPropertySchemaEntry(doc, 'rating', { type: 'number' });
    expect(addPropertyOptions(doc, 'status', ['reading', 'Finished'])).toBe(true);
    expect(readPropertySchema(doc)['status']!.options!.map((option) => option.value)).toEqual([
      'To Read',
      'Reading',
      'Finished',
    ]);
    expect(addPropertyOptions(doc, 'status', ['Finished'])).toBe(false);
    expect(addPropertyOptions(doc, 'rating', ['5'])).toBe(false);
    expect(addPropertyOptions(doc, 'nothing', ['x'])).toBe(false);
  });

  it('merges two devices’ edits to two names', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    setPropertySchemaEntry(a, 'status', status);
    sync(a, b);
    addPropertyOptions(a, 'status', ['Finished']);
    setPropertySchemaEntry(b, 'genres', { type: 'multiselect', options: [] });
    addPropertyOptions(b, 'genres', ['Sci-fi']);
    sync(a, b);
    expect(readPropertySchema(a)).toEqual(readPropertySchema(b));
    expect(Object.keys(readPropertySchema(a)).sort()).toEqual(['genres', 'status']);
    expect(readPropertySchema(a)['status']!.options).toHaveLength(3);
  });
});

describe('Edit Options… on a note', () => {
  it('renames and deletes options in its value, and leaves others alone', () => {
    const doc = new Y.Doc();
    initNote(doc, { id: '01NOTE', created: '2026-12-03T09:00:00Z', kind: 'note' }, 'Dune');
    setProperty(doc, 'status', 'Reading');
    setProperty(doc, 'genres', ['Sci-fi', 'Pulp']);
    const renames = { Reading: 'Now Reading' };
    expect(remapPropertyOptions(doc, 'status', renames, new Set())).toBe(true);
    expect(readProperty(doc, 'status')).toBe('Now Reading');
    expect(remapPropertyOptions(doc, 'genres', {}, new Set(['Pulp']))).toBe(true);
    expect(readProperty(doc, 'genres')).toEqual(['Sci-fi']);
    expect(remapPropertyOptions(doc, 'genres', {}, new Set(['Pulp']))).toBe(false);
    expect(remapPropertyOptions(doc, 'missing', renames, new Set())).toBe(false);
  });
});
