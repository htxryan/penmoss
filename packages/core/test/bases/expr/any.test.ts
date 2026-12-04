import { describe, expect, it } from 'vitest';
import { ev } from './helpers';

describe('functions on any value', () => {
  it('isTruthy', () => {
    expect(ev('(1).isTruthy()')).toBe(true);
    expect(ev('"".isTruthy()')).toBe(false);
    expect(ev('genres.isTruthy()')).toBe(true);
  });

  it('isType', () => {
    expect(ev('"example".isType("string")')).toBe(true);
    expect(ev('true.isType("boolean")')).toBe(true);
    expect(ev('genres.isType("list")')).toBe(true);
    expect(ev('author.isType("link")')).toBe(true);
    expect(ev('site.isType("url")')).toBe(true);
    expect(ev('started.isType("date")')).toBe(true);
    expect(ev('series.isType("object")')).toBe(true);
    expect(ev('file.isType("file")')).toBe(true);
    expect(ev('(1).isType("string")')).toBe(false);
  });

  it('toString', () => {
    expect(ev('(123).toString()')).toBe('123');
    expect(ev('genres.toString()')).toBe('Fiction, Climate');
    expect(ev('author.toString()')).toBe('Frank Herbert');
    expect(ev('started.toString()')).toBe('2026-11-01');
  });

  it('isEmpty on every type', () => {
    expect(ev('started.isEmpty()')).toBe(false);
    expect(ev('author.isEmpty()')).toBe(false);
    expect(ev('true.isEmpty()')).toBe(false);
  });
});
