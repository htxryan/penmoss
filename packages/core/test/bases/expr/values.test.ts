import { describe, expect, it } from 'vitest';
import {
  compareValues,
  date,
  duration,
  fromProperty,
  isEmptyValue,
  isTruthy,
  objectFrom,
  parseDateText,
  sortOrder,
  toJson,
  toText,
  typeOf,
  valuesEqual,
} from '../../../src/bases/expr';
import { local, note } from './helpers';

describe('values', () => {
  it('reads a property: wikilinks are links, URLs URLs, Date properties dates', () => {
    expect(fromProperty('[[Frank Herbert]]')).toEqual({ kind: 'link', target: 'Frank Herbert' });
    expect(fromProperty('[[Dune|the book]]')).toEqual({
      kind: 'link',
      target: 'Dune',
      display: 'the book',
    });
    expect(fromProperty('https://obsidian.md')).toEqual({
      kind: 'url',
      href: 'https://obsidian.md',
    });
    expect(fromProperty('2026-11-01', 'date')).toEqual(date(local(2026, 11, 1), false));
    expect(fromProperty('2026-11-01')).toBe('2026-11-01');
    expect(fromProperty(['[[A]]', 2])).toEqual([{ kind: 'link', target: 'A' }, 2]);
    expect(typeOf(fromProperty({ a: 1 }))).toBe('object');
  });

  it('keeps `__proto__` as a key like any other', () => {
    const o = objectFrom([['__proto__', 1]]);
    expect(Object.keys(o.entries)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(o.entries)).toBe(Object.prototype);
  });

  it('reads dates as local time, offsets as written, and refuses what is not a day', () => {
    expect(parseDateText('2026-12-03')).toEqual(date(local(2026, 12, 3), false));
    expect(parseDateText('2026-12-03 09:30')).toEqual(date(local(2026, 12, 3, 9, 30)));
    expect(parseDateText('2026-12-03T09:30:15')).toEqual(date(local(2026, 12, 3, 9, 30, 15)));
    expect(parseDateText('2026-12-03T09:30:00Z')!.ms).toBe(Date.UTC(2026, 11, 3, 9, 30));
    expect(parseDateText('2026-12-03T09:30:00+02:00')!.ms).toBe(Date.UTC(2026, 11, 3, 7, 30));
    expect(parseDateText('2026-02-31')).toBeNull();
    expect(parseDateText('2026-13-01')).toBeNull();
    expect(parseDateText('next week')).toBeNull();
  });

  it('decides truth as JavaScript does', () => {
    expect([null, false, 0, Number.NaN, ''].map(isTruthy)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect([true, 1, 'a', [], objectFrom([])].map(isTruthy)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it('decides emptiness', () => {
    expect([null, '', '  ', [], objectFrom([])].every(isEmptyValue)).toBe(true);
    expect([0, false, date(0)].some(isEmptyValue)).toBe(false);
  });

  it('compares by value, a link with the file it points at', () => {
    expect(valuesEqual([1, 'a'], [1, 'a'])).toBe(true);
    expect(valuesEqual(objectFrom([['a', 1]]), objectFrom([['a', 1]]))).toBe(true);
    expect(valuesEqual({ kind: 'link', target: 'Dune' }, { kind: 'file', file: note() })).toBe(
      true,
    );
    expect(
      valuesEqual(
        { kind: 'link', target: 'Reading/Sci-Fi/Dune.md' },
        { kind: 'file', file: note() },
      ),
    ).toBe(true);
    expect(valuesEqual({ kind: 'link', target: 'Dune#Plot' }, 'dune')).toBe(true);
    expect(valuesEqual(date(local(2026, 1, 1), false), '2026-01-01')).toBe(true);
    expect(valuesEqual(1, '1')).toBe(false);
    expect(valuesEqual(null, 0)).toBe(false);
    expect(valuesEqual(duration(1, 0), duration(1, 0))).toBe(true);
  });

  it('orders numbers, dates, durations and text; empty last in a sort', () => {
    expect(compareValues(1, 2)).toBeLessThan(0);
    expect(compareValues('item 10', 'item 9')).toBeGreaterThan(0);
    expect(compareValues(date(1), date(2))).toBeLessThan(0);
    expect(compareValues(date(local(2026, 1, 2)), '2026-01-01')).toBeGreaterThan(0);
    expect(compareValues(duration(0, 1000), duration(0, 60_000))).toBeLessThan(0);
    expect(compareValues(1, 'a')).toBeNull();
    expect(compareValues(null, 1)).toBeNull();
    expect([3, null, 1, '', 2].sort(sortOrder)).toEqual([1, 2, 3, null, '']);
  });

  it('says a value as text and as JSON', () => {
    expect(toText(3)).toBe('3');
    expect(toText(0.1 + 0.2)).toBe('0.3');
    expect(toText([1, 'a'])).toBe('1, a');
    expect(toText(date(local(2026, 12, 3), false))).toBe('2026-12-03');
    expect(toText(date(local(2026, 12, 3, 9, 5)))).toBe('2026-12-03 09:05');
    expect(toText(duration(14, 2 * 86_400_000 + 3_600_000))).toBe('1 year 2 months 2 days 1 hour');
    expect(toText(duration(0, 0))).toBe('0 seconds');
    expect(toText({ kind: 'link', target: 'People/Frank Herbert.md' })).toBe('Frank Herbert');
    expect(toText({ kind: 'link', target: 'X', display: 'Shown' })).toBe('Shown');
    expect(toText({ kind: 'regexp', source: 'a', flags: 'g' })).toBe('/a/g');
    expect(toJson({ kind: 'link', target: 'X', display: 'Y' })).toBe('[[X|Y]]');
    expect(toJson(date(local(2026, 12, 3), false))).toBe('2026-12-03');
    expect(toJson({ kind: 'file', file: note() })).toBe('Reading/Sci-Fi/Dune.md');
    expect(toJson(objectFrom([['a', [1]]]))).toEqual({ a: [1] });
  });
});
