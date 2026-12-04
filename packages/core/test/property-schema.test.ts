/**
 * Select and Multi-select, and the notebook's property schema (PEN-267, B6): the schema's type
 * wins when a value fits it, options are kept clean and unique, a new value becomes an option,
 * and Edit Options… renames and deletes options in notes' values.
 */
import { describe, expect, it } from 'vitest';
import {
  convertPropertyValue,
  findOption,
  nextOptionColour,
  optionValuesOf,
  propertyFromInput,
  propertyTypeOf,
  readSchemaEntry,
  remapOptions,
  valueFitsType,
  withOptions,
  type PropertySchema,
} from '../src/properties';

const schema: PropertySchema = {
  status: {
    type: 'select',
    options: [
      { value: 'To Read', colour: 'slate' },
      { value: 'Reading', colour: 'ochre' },
    ],
  },
  genres: { type: 'multiselect', options: [{ value: 'Sci-fi', colour: 'blue' }] },
  rating: { type: 'number' },
};

describe('the schema’s type (B6)', () => {
  it('wins where the value fits it, and the value’s own type stands where it doesn’t', () => {
    expect(propertyTypeOf({ name: 'status', value: 'Reading' }, schema)).toBe('select');
    expect(propertyTypeOf({ name: 'status', value: null }, schema)).toBe('select');
    expect(propertyTypeOf({ name: 'genres', value: ['Sci-fi'] }, schema)).toBe('multiselect');
    expect(propertyTypeOf({ name: 'genres', value: 'Sci-fi' }, schema)).toBe('text');
    expect(propertyTypeOf({ name: 'rating', value: 'soon' }, schema)).toBe('text');
    expect(propertyTypeOf({ name: 'status', value: 'Reading' })).toBe('text');
    expect(propertyTypeOf({ name: 'other', value: ['a'] }, schema)).toBe('list');
  });

  it('says which values fit which types', () => {
    expect(valueFitsType('select', 'x')).toBe(true);
    expect(valueFitsType('select', ['x'])).toBe(false);
    expect(valueFitsType('multiselect', ['x', 'y'])).toBe(true);
    expect(valueFitsType('multiselect', [1])).toBe(false);
    expect(valueFitsType('date', '2026-12-03')).toBe(true);
    expect(valueFitsType('number', null)).toBe(true);
  });
});

describe('values as Select and Multi-select', () => {
  it('converts and reads input as text and a list', () => {
    expect(convertPropertyValue('Reading', 'select')).toEqual({ value: 'Reading', lossless: true });
    expect(convertPropertyValue(['a', 'b'], 'select')).toEqual({ value: 'a, b', lossless: false });
    expect(convertPropertyValue(['a'], 'multiselect')).toEqual({ value: ['a'], lossless: true });
    expect(convertPropertyValue('a', 'multiselect')).toEqual({ value: ['a'], lossless: true });
    expect(propertyFromInput('select', ' Reading ')).toBe('Reading');
    expect(propertyFromInput('select', '')).toBeNull();
    expect(propertyFromInput('multiselect', ['a', ' b', 'a', ''])).toEqual(['a', 'b']);
  });

  it('names the option texts a value holds', () => {
    expect(optionValuesOf('Reading')).toEqual(['Reading']);
    expect(optionValuesOf(['a', '', 'b'])).toEqual(['a', 'b']);
    expect(optionValuesOf(null)).toEqual([]);
    expect(optionValuesOf(4)).toEqual([]);
  });
});

describe('options', () => {
  it('reads a stored entry, dropping bad, blank and repeated options', () => {
    expect(
      readSchemaEntry({
        type: 'select',
        options: [
          { value: ' Reading ', colour: 'ochre' },
          { value: 'reading', colour: 'red' },
          { value: '', colour: 'red' },
          { value: 'Done', colour: 'purple' },
          'nonsense',
        ],
      }),
    ).toEqual({
      type: 'select',
      options: [
        { value: 'Reading', colour: 'ochre' },
        { value: 'Done', colour: 'teal' },
      ],
    });
    expect(readSchemaEntry({ type: 'number', options: [{ value: 'x' }] })).toEqual({
      type: 'number',
    });
    expect(readSchemaEntry({ type: 'other' })).toBeNull();
    expect(readSchemaEntry('select')).toBeNull();
  });

  it('adds a new value as the next option, in the palette’s next colour, and finds any case', () => {
    const entry = schema['status']!;
    expect(withOptions(entry, ['reading'])).toBe(entry);
    expect(withOptions(entry, ['Finished', ' ']).options).toEqual([
      ...entry.options!,
      { value: 'Finished', colour: 'blue' },
    ]);
    expect(withOptions(schema['rating']!, ['x'])).toBe(schema['rating']);
    expect(findOption(entry.options!, 'to read')?.value).toBe('To Read');
    expect(nextOptionColour(10)).toBe('moss');
  });

  it('renames and deletes options in a value, and says when nothing changes', () => {
    const renames = { Reading: 'Now Reading' };
    const deleted = new Set(['Abandoned']);
    expect(remapOptions('Reading', renames, deleted)).toBe('Now Reading');
    expect(remapOptions('Abandoned', renames, deleted)).toBeNull();
    expect(remapOptions('To Read', renames, deleted)).toBeUndefined();
    expect(remapOptions(['Reading', 'Abandoned', 'Now Reading'], renames, deleted)).toEqual([
      'Now Reading',
    ]);
    expect(remapOptions(['To Read'], renames, deleted)).toBeUndefined();
    expect(remapOptions(4, renames, deleted)).toBeUndefined();
  });
});
