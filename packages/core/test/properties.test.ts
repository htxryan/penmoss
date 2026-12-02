import { describe, expect, it } from 'vitest';
import {
  convertPropertyValue,
  propertyFromInput,
  propertyNameProblem,
  propertyType,
  propertyValueProblem,
} from '../src/properties';

describe('property types, read from the value as Obsidian reads them (PEN-208)', () => {
  it.each([
    ['Richard Powers', 'text'],
    [null, 'text'],
    [4.5, 'number'],
    [false, 'checkbox'],
    ['2026-12-02', 'date'],
    ['2026-12-02T09:30', 'datetime'],
    ['2026-12-02T09:30:00+01:00', 'datetime'],
    ['2026-13-02', 'text'],
    [['a', 'b'], 'list'],
    [[], 'list'],
    [[1, 2], 'other'],
    [{ shop: 'Daunt' }, 'other'],
  ] as const)('%j is %s', (value, type) => {
    expect(propertyType(value)).toBe(type);
  });
});

describe('property names and values', () => {
  it('refuses Penmoss’s own fields, slashes, line breaks, padding and long names', () => {
    expect(propertyNameProblem('status')).toBeNull();
    expect(propertyNameProblem('date created')).toBeNull();
    expect(propertyNameProblem('aliases')).toBeNull();
    for (const bad of ['', ' status', 'a/b', 'a\nb', 'ID', 'ai-description', 'x'.repeat(65)]) {
      expect(propertyNameProblem(bad)).not.toBeNull();
    }
  });

  it('takes JSON only, at most 4 kB', () => {
    expect(propertyValueProblem({ a: [1, 'b', null] })).toBeNull();
    expect(propertyValueProblem(Number.NaN)).not.toBeNull();
    expect(propertyValueProblem(new Date())).not.toBeNull();
    expect(propertyValueProblem('x'.repeat(4097))).not.toBeNull();
  });
});

describe('changing a property’s type', () => {
  it('keeps what it can and says when it loses something', () => {
    expect(convertPropertyValue('4.5', 'number')).toEqual({ value: 4.5, lossless: true });
    expect(convertPropertyValue('soon', 'number')).toEqual({ value: null, lossless: false });
    expect(convertPropertyValue('a', 'list')).toEqual({ value: ['a'], lossless: true });
    expect(convertPropertyValue(['a', 'b'], 'text')).toEqual({ value: 'a, b', lossless: false });
    expect(convertPropertyValue('2026-12-02', 'datetime')).toEqual({
      value: '2026-12-02T00:00',
      lossless: true,
    });
    expect(convertPropertyValue('2026-12-02T09:30', 'date')).toEqual({
      value: '2026-12-02',
      lossless: false,
    });
    expect(convertPropertyValue(null, 'checkbox')).toEqual({ value: false, lossless: true });
    expect(convertPropertyValue('', 'number')).toEqual({ value: null, lossless: true });
  });
});

describe('a property from what was typed (the apps’ fields)', () => {
  it('reads each type, empty as null, and refuses what can’t be one', () => {
    expect(propertyFromInput('text', ' Richard Powers ')).toBe('Richard Powers');
    expect(propertyFromInput('text', '  ')).toBeNull();
    expect(propertyFromInput('number', '4.5')).toBe(4.5);
    expect(propertyFromInput('number', 'soon')).toBeUndefined();
    expect(propertyFromInput('number', '')).toBeNull();
    expect(propertyFromInput('checkbox', 'true')).toBe(true);
    expect(propertyFromInput('checkbox', '')).toBe(false);
    expect(propertyFromInput('date', '2026-11-30')).toBe('2026-11-30');
    expect(propertyFromInput('date', '30/11/2026')).toBeUndefined();
    expect(propertyFromInput('datetime', '2026-11-30T09:30')).toBe('2026-11-30T09:30');
    expect(propertyFromInput('list', ['a', ' b ', '', 'a'])).toEqual(['a', 'b']);
    expect(propertyFromInput('list', 'a, b')).toEqual(['a', 'b']);
  });
});
