import { describe, expect, it } from 'vitest';
import { TEXT_MAX } from '../../../src/bases/expr';
import { ev, problem } from './helpers';

describe('text', () => {
  it('length counts characters', () => {
    expect(ev('"hello".length')).toBe(5);
    expect(ev('"🌱a".length')).toBe(2);
    expect(ev('status.length')).toBe(7);
  });

  it('contains, containsAll and containsAny', () => {
    expect(ev('"hello".contains("ell")')).toBe(true);
    expect(ev('"hello".contains("Ell")')).toBe(false);
    expect(ev('"hello".containsAll("h", "e")')).toBe(true);
    expect(ev('"hello".containsAll("h", "x")')).toBe(false);
    expect(ev('"hello".containsAny("x", "y", "e")')).toBe(true);
    expect(ev('"hello".containsAny("x", "y")')).toBe(false);
  });

  it('startsWith and endsWith', () => {
    expect(ev('"hello".endsWith("lo")')).toBe(true);
    expect(ev('"hello".startsWith("he")')).toBe(true);
    expect(ev('"hello".startsWith("lo")')).toBe(false);
  });

  it('isEmpty', () => {
    expect(ev('"Hello world".isEmpty()')).toBe(false);
    expect(ev('"".isEmpty()')).toBe(true);
    expect(ev('missing.isEmpty()')).toBe(true);
  });

  it('lower, title, trim, reverse, repeat', () => {
    expect(ev('"HeLLo".lower()')).toBe('hello');
    expect(ev('"hello world".title()')).toBe('Hello World');
    expect(ev('"don\'t stop".title()')).toBe("Don't Stop");
    expect(ev('" hi ".trim()')).toBe('hi');
    expect(ev('"hello".reverse()')).toBe('olleh');
    expect(ev('"123".repeat(2)')).toBe('123123');
    expect(problem('"a".repeat(1.5)').at).toBe('1.5');
    expect(problem(`"ab".repeat(${TEXT_MAX})`).message).toMatch(/too long/);
  });

  it('replace: text everywhere, a regular expression once unless g', () => {
    expect(ev('"a:b:c:d".replace(":", "-")')).toBe('a-b-c-d');
    expect(ev('"a:b:c:d".replace(/:/, "-")')).toBe('a-b:c:d');
    expect(ev('"a:b:c:d".replace(/:/g, "-")')).toBe('a-b-c-d');
    expect(ev('"John Smith".replace(/(\\w+) (\\w+)/, "$2, $1")')).toBe('Smith, John');
  });

  it('slice and split', () => {
    expect(ev('"hello".slice(1, 4)')).toBe('ell');
    expect(ev('"hello".slice(2)')).toBe('llo');
    expect(ev('"a,b,c,d".split(",", 3)')).toEqual(['a', 'b', 'c']);
    expect(ev('"a,b,c,d".split(/,/, 3)')).toEqual(['a', 'b', 'c']);
    expect(ev('"a,b".split(",")')).toEqual(['a', 'b']);
  });

  it('joins with + and compares by locale, numbers inside numerically', () => {
    expect(ev('"a" + 1')).toBe('a1');
    expect(ev('1 + "a"')).toBe('1a');
    expect(ev('"Item 9" < "Item 10"')).toBe(true);
    expect(ev('status == "Reading"')).toBe(true);
    expect(ev('status != "done"')).toBe(true);
  });

  it('reads one character by index', () => {
    expect(ev('"hello"[1]')).toBe('e');
    expect(ev('"hello"[9]')).toBeNull();
  });

  it('refuses the wrong type of argument, pointing at it', () => {
    expect(problem('"hello".contains(1)')).toEqual({
      message: 'contains() needs text here, not a number.',
      at: '1',
    });
    expect(problem('"hello".upper()')).toEqual({
      message: 'Text has no function called “upper”.',
      at: 'upper',
    });
    expect(problem('"hello".Lower()').message).toMatch(/Did you mean lower\(\)/);
    expect(problem('"x".constructor()').message).toMatch(/no function/);
  });
});
