import { describe, expect, it } from 'vitest';
import { duration, parseDuration } from '../../../src/bases/expr';
import { ev, problem } from './helpers';

const H = 3_600_000;

describe('durations', () => {
  it('reads every unit, short and long; M is a month and m a minute', () => {
    const cases: [string, number, number][] = [
      ['1y', 12, 0],
      ['2 years', 24, 0],
      ['1M', 1, 0],
      ['3 months', 3, 0],
      ['1w', 0, 7 * 24 * H],
      ['2 weeks', 0, 14 * 24 * H],
      ['1d', 0, 24 * H],
      ['1 day', 0, 24 * H],
      ['1h', 0, H],
      ['5 hours', 0, 5 * H],
      ['1m', 0, 60_000],
      ['10 minutes', 0, 600_000],
      ['1s', 0, 1000],
      ['30 seconds', 0, 30_000],
      ['1y 2M 3d', 14, 3 * 24 * H],
      ['-1w', 0, -7 * 24 * H],
      ['1.5h', 0, 1.5 * H],
    ];
    for (const [text, months, ms] of cases)
      expect(parseDuration(text), text).toEqual(duration(months, ms));
  });

  it('refuses what is not one', () => {
    for (const text of ['', 'soon', '1', 'd', '1 fortnight', '1.5M'])
      expect(parseDuration(text), text).toBeNull();
  });

  it('adds, takes away, multiplies and divides', () => {
    expect(ev('duration("1d") + duration("2h")')).toEqual(duration(0, 26 * H));
    expect(ev('duration("1d") - duration("2h")')).toEqual(duration(0, 22 * H));
    expect(ev('duration("5h") * 2')).toEqual(duration(0, 10 * H));
    expect(ev('2 * duration("5h")')).toEqual(duration(0, 10 * H));
    expect(ev('duration("1d") / 4')).toEqual(duration(0, 6 * H));
    expect(ev('-duration("1M")')).toEqual(duration(-1, 0));
    expect(ev('duration("1M") + now()')).toEqual(ev('now() + "1M"'));
    expect(problem('duration("1d") / 0').message).toMatch(/divided by 0/);
  });

  it('compares and says itself', () => {
    expect(ev('duration("1h") < duration("1d")')).toBe(true);
    expect(ev('duration("60m") == duration("1h")')).toBe(true);
    expect(ev('duration("1y 1M 1d 1h 1m 1s").toString()')).toBe(
      '1 year 1 month 1 day 1 hour 1 minute 1 second',
    );
  });
});
