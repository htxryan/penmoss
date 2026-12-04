import { describe, expect, it } from 'vitest';
import { ev } from './helpers';

describe('objects', () => {
  it('a map in a property is an object, read by field or key', () => {
    expect(ev('series.name')).toBe('Dune Chronicles');
    expect(ev('series["book"]')).toBe(1);
    expect(ev('series.missing')).toBeNull();
    expect(ev('series.constructor')).toBeNull();
  });

  it('isEmpty, keys and values', () => {
    expect(ev('series.isEmpty()')).toBe(false);
    expect(ev('{}.isEmpty()')).toBe(true);
    expect(ev('series.keys()')).toEqual(['name', 'book']);
    expect(ev('series.values()')).toEqual(['Dune Chronicles', 1]);
    expect(ev('file.properties.keys().contains("rating")')).toBe(true);
  });

  it('literals, and equality by value', () => {
    expect(ev('{a: 1, "b c": [2]}["b c"]')).toEqual([2]);
    expect(ev('{a: 1} == {a: 1}')).toBe(true);
    expect(ev('{a: 1} == {a: 2}')).toBe(false);
  });
});
