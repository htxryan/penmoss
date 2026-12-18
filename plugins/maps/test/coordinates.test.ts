/**
 * Marker Coordinates as Obsidian's Maps reads them (PEN-376): a "lat, lng" text, with or without
 * brackets, or a list of two numbers or numeric texts; anything else, or out of range, is none.
 */
import { describe, expect, it } from 'vitest';
import { centreText, colourOf, placeOf } from '../src/coordinates';

describe('placeOf', () => {
  it('reads a text and a list, latitude first', () => {
    expect(placeOf('48.85837, 2.294481')).toEqual({ lat: 48.85837, lng: 2.294481 });
    expect(placeOf('[51.5, -0.12]')).toEqual({ lat: 51.5, lng: -0.12 });
    expect(placeOf(['48.85837', '2.294481'])).toEqual({ lat: 48.85837, lng: 2.294481 });
    expect(placeOf([35.68, 139.69])).toEqual({ lat: 35.68, lng: 139.69 });
  });

  it('is none for anything else', () => {
    for (const value of [
      '',
      'Paris',
      '1, 2, 3',
      '91, 0',
      '0, 181',
      [1],
      [1, 2, 3],
      ['', '2'],
      null,
      5,
      {},
    ]) {
      expect(placeOf(value)).toBeNull();
    }
  });
});

describe('colourOf', () => {
  it('takes hex, rgb and named colours, and nothing that could escape CSS', () => {
    expect(colourOf('#c33')).toBe('#c33');
    expect(colourOf('rgb(10, 20, 30)')).toBe('rgb(10, 20, 30)');
    expect(colourOf('Red')).toBe('red');
    expect(colourOf(['teal'])).toBe('teal');
    expect(colourOf('red; background: url(x)')).toBeNull();
    expect(colourOf('var(--x)')).toBeNull();
    expect(colourOf(3)).toBeNull();
  });
});

it('writes a centre rounded to five places', () => {
  expect(centreText({ lat: 51.500123456, lng: -0.1234567 })).toBe('51.50012, -0.12346');
});
