import { emptyBase } from '@penmoss/core/bases';
import type { PropertySchema } from '@penmoss/core/properties';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { writeBase } from '../src/base';
import { initNote } from '../src/note';
import { carryPropertyTypes, crossedNote } from '../src/property-carry';
import { readPropertySchema, setPropertySchemaEntry } from '../src/workspace';

const THEIRS: PropertySchema = {
  status: {
    type: 'select',
    options: [
      { value: 'Later', colour: 'slate' },
      { value: 'Done', colour: 'rose' },
    ],
  },
  rating: { type: 'number' },
  due: { type: 'date' },
};
const note = (properties: Record<string, string | number | string[] | null>) => ({
  properties,
  base: null,
});

describe('property types that cross with notes', () => {
  it('come with the options in their order and colours, only those the notes use', () => {
    const doc = new Y.Doc();
    carryPropertyTypes(doc, THEIRS, [note({ status: 'Done', rating: null, plain: 'x' })], []);
    expect(readPropertySchema(doc)).toEqual({
      status: THEIRS['status'],
      rating: { type: 'number' },
    });
  });

  it('leave a type this notebook gives, and add the options the notes hold', () => {
    const doc = new Y.Doc();
    const ours = { type: 'multiselect', options: [{ value: 'open', colour: 'moss' }] } as const;
    setPropertySchemaEntry(doc, 'status', ours);
    setPropertySchemaEntry(doc, 'rating', { type: 'text' });
    const crossed = [note({ status: 'Done', rating: 4 }), note({ status: ['Open', 'New'] })];
    carryPropertyTypes(doc, THEIRS, crossed, []);
    expect(readPropertySchema(doc)).toEqual({
      status: {
        type: 'multiselect',
        options: [
          { value: 'open', colour: 'moss' },
          { value: 'Done', colour: 'rose' },
          { value: 'New', colour: 'blue' },
        ],
      },
      rating: { type: 'text' },
    });
  });

  it('make the values notes here hold options of a Select that is new here', () => {
    const doc = new Y.Doc();
    const here = [{ properties: { status: 'Waiting' } }, {}];
    carryPropertyTypes(doc, THEIRS, [note({ status: 'Done' })], here);
    expect(readPropertySchema(doc)['status']!.options!.map((option) => option.value)).toEqual([
      'Later',
      'Done',
      'Waiting',
    ]);
  });

  it('come with a base that names them, though no note crosses', () => {
    const base = new Y.Doc();
    initNote(base, { id: 'b', created: '2026-12-23T09:00:00Z', kind: 'base' }, 'Board');
    const { views, ...definition } = emptyBase('v', 'rating > 3');
    const groupBy = { property: 'note.status', direction: 'ASC' } as const;
    writeBase(base, { ...definition, views: [{ ...views[0]!, groupBy }] });
    const doc = new Y.Doc();
    const crossed = crossedNote({ kind: 'base', update: Y.encodeStateAsUpdate(base) });
    carryPropertyTypes(doc, THEIRS, [crossed], []);
    expect(Object.keys(readPropertySchema(doc)).sort()).toEqual(['rating', 'status']);
  });
});
