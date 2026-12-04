import { describe, expect, it } from 'vitest';
import { ev, problem } from './helpers';

describe('numbers', () => {
  it('abs, ceil, floor', () => {
    expect(ev('(-5).abs()')).toBe(5);
    expect(ev('(2.1).ceil()')).toBe(3);
    expect(ev('(2.9).floor()')).toBe(2);
  });

  it('isEmpty is false', () => {
    expect(ev('(5).isEmpty()')).toBe(false);
    expect(ev('(0).isEmpty()')).toBe(false);
  });

  it('round to a whole number or to decimal places, as written', () => {
    expect(ev('(2.5).round()')).toBe(3);
    expect(ev('(2.3333).round(2)')).toBe(2.33);
    expect(ev('(1.005).round(2)')).toBe(1.01);
    expect(ev('(-2.5).round()')).toBe(-2);
    expect(problem('(1).round(-1)').at).toBe('-1');
  });

  it('toFixed writes a fixed number of decimals', () => {
    expect(ev('(3.14159).toFixed(2)')).toBe('3.14');
    expect(
      ev('(price / age).toFixed(2)', { file: { ...base(), properties: { price: 10, age: 3 } } }),
    ).toBe('3.33');
    expect(problem('(1).toFixed(200)').message).toMatch(/0 to 100/);
  });

  it('arithmetic, with JavaScript precedence and division', () => {
    expect(ev('radius * (2 * 3.14)', { file: { ...base(), properties: { radius: 2 } } })).toBe(
      12.56,
    );
    expect(ev('1 + 2 * 3')).toBe(7);
    expect(ev('7 % 3')).toBe(1);
    expect(ev('1 / 0')).toBe(Number.POSITIVE_INFINITY);
    expect(ev('pages - 12')).toBe(400);
    expect(ev('-pages')).toBe(-412);
  });

  it('compares', () => {
    expect(ev('rating > 4')).toBe(true);
    expect(ev('rating >= 4.5')).toBe(true);
    expect(ev('rating <= 4')).toBe(false);
    expect(ev('pages == 412')).toBe(true);
    expect(ev('pages == "412"')).toBe(false);
  });

  it('refuses arithmetic that makes no sense, pointing at it', () => {
    expect(problem('pages * genres')).toEqual({
      message: "A number can't be multiplied by a list.",
      at: 'pages * genres',
    });
    expect(problem('true - 1').message).toBe("A number can't be taken from a checkbox.");
  });
});

function base() {
  return {
    id: 'x',
    name: 'X.md',
    path: 'X.md',
    folder: '',
    ext: 'md',
    size: 0,
    ctime: 0,
    mtime: 0,
    tags: [],
    links: [],
  };
}
