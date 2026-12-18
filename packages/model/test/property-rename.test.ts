/**
 * Rename… across the notebook in one note (PEN-377, B4): a note that already has the new name
 * merges the two values by the rule, and each change keeps the log its Undo needs (B3).
 */
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  mergePropertyValues,
  readProperties,
  readProperty,
  removePropertyLogged,
  renameMergingProperty,
  revertPropertyEdit,
  setProperty,
} from '../src/properties';

function note(properties: Record<string, Parameters<typeof setProperty>[2]>): Y.Doc {
  const doc = new Y.Doc();
  for (const [name, value] of Object.entries(properties)) setProperty(doc, name, value);
  return doc;
}

describe('Rename…’s merge rule (B4)', () => {
  it('merges equal values, joins lists without duplicates, and fills an empty one', () => {
    expect(mergePropertyValues('Reading', 'Reading')).toBe('Reading');
    expect(mergePropertyValues(['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
    expect(mergePropertyValues(['a'], 'b')).toEqual(['a', 'b']);
    expect(mergePropertyValues(null, 'x')).toBe('x');
    expect(mergePropertyValues('x', null)).toBe('x');
  });

  it('calls two different single values a clash', () => {
    expect(mergePropertyValues('x', 'y')).toBeUndefined();
    expect(mergePropertyValues('x', ['y'])).toBeUndefined();
    expect(mergePropertyValues(3, 4)).toBeUndefined();
  });
});

describe('renameMergingProperty and its Undo (B3, B4)', () => {
  it('renames in place, keeping its order', () => {
    const doc = note({ status: 'Reading', rating: 5 });
    expect(renameMergingProperty(doc, 'status', 'stage')?.outcome).toBe('renamed');
    expect(readProperties(doc).map((each) => each.name)).toEqual(['stage', 'rating']);
  });

  it('merges into the new name, or keeps its value on a clash, and Undo puts both back', () => {
    const lists = note({ status: ['a', 'b'], stage: ['b', 'c'] });
    const merged = renameMergingProperty(lists, 'status', 'stage')!;
    expect(merged.outcome).toBe('merged');
    expect(readProperty(lists, 'stage')).toEqual(['b', 'c', 'a']);
    expect(readProperty(lists, 'status')).toBeUndefined();
    expect(revertPropertyEdit(lists, merged.log)).toBe(true);
    expect(readProperty(lists, 'status')).toEqual(['a', 'b']);
    expect(readProperty(lists, 'stage')).toEqual(['b', 'c']);

    const clash = note({ status: 'x', stage: 'y' });
    const kept = renameMergingProperty(clash, 'status', 'stage')!;
    expect(kept.outcome).toBe('kept');
    expect(readProperties(clash).map((each) => [each.name, each.value])).toEqual([['stage', 'y']]);
    expect(revertPropertyEdit(clash, kept.log)).toBe(true);
    expect(readProperty(clash, 'status')).toBe('x');
  });

  it('leaves a note edited since as it is', () => {
    const doc = note({ status: 'Reading' });
    const done = renameMergingProperty(doc, 'status', 'stage')!;
    setProperty(doc, 'stage', 'Finished');
    expect(revertPropertyEdit(doc, done.log)).toBe(false);
    expect(readProperty(doc, 'stage')).toBe('Finished');
  });

  it('logs a delete for its Undo', () => {
    const doc = note({ lent: true });
    const log = removePropertyLogged(doc, 'lent')!;
    expect(readProperty(doc, 'lent')).toBeUndefined();
    expect(revertPropertyEdit(doc, log)).toBe(true);
    expect(readProperty(doc, 'lent')).toBe(true);
    expect(removePropertyLogged(doc, 'nope')).toBeNull();
  });
});
