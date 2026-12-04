import { describe, expect, it } from 'vitest';
import { date, duration, formatDate, relativeText } from '../../../src/bases/expr';
import { NOW, ev, local, problem } from './helpers';

const DAY = 86_400_000;

describe('dates', () => {
  it('has its fields', () => {
    const at = 'date("2026-07-04 13:05:09")';
    expect(ev(`${at}.year`)).toBe(2026);
    expect(ev(`${at}.month`)).toBe(7);
    expect(ev(`${at}.day`)).toBe(4);
    expect(ev(`${at}.hour`)).toBe(13);
    expect(ev(`${at}.minute`)).toBe(5);
    expect(ev(`${at}.second`)).toBe(9);
    expect(ev(`${at}.millisecond`)).toBe(0);
    expect(problem(`${at}.weekday`).message).toBe('A date has no field called “weekday”.');
    expect(problem(`${at}.constructor`).message).toMatch(/no field/);
  });

  it('date() takes the time off', () => {
    expect(ev('now().date().format("YYYY-MM-DD HH:mm:ss")')).toBe('2026-12-03 00:00:00');
    expect(ev('now().date()')).toEqual(date(local(2026, 12, 3), false));
  });

  it('format takes Moment tokens', () => {
    expect(ev('date("2025-05-27").format("YYYY-MM-DD")')).toBe('2025-05-27');
    const at = date(local(2026, 1, 5, 14, 7, 3) + 45);
    const cases: [string, string][] = [
      ['YYYY YY', '2026 26'],
      ['M MM MMM MMMM Mo', '1 01 Jan January 1st'],
      ['D DD Do DDD DDDD', '5 05 5th 5 005'],
      ['d dd ddd dddd do E', '1 Mo Mon Monday 1st 1'],
      ['H HH h hh k kk', '14 14 2 02 14 14'],
      ['m mm s ss', '7 07 3 03'],
      ['S SS SSS', '0 04 045'],
      ['A a', 'PM pm'],
      ['Q Qo', '1 1st'],
      ['W WW Wo GGGG GG', '2 02 2nd 2026 26'],
      ['[Week] W [of] YYYY', 'Week 2 of 2026'],
      ['dddd, MMMM Do YYYY, h:mm a', 'Monday, January 5th 2026, 2:07 pm'],
      ['X', String(Math.floor(at.ms / 1000))],
      ['x', String(at.ms)],
    ];
    for (const [format, out] of cases) expect(formatDate(at, format), format).toBe(out);
    expect(formatDate(date(local(2026, 1, 1, 0, 0)), 'h A k')).toBe('12 AM 24');
    expect(formatDate(date(local(2026, 1, 11)), 'Do')).toBe('11th');
    expect(formatDate(date(local(2026, 1, 22)), 'Do')).toBe('22nd');
    // ISO weeks: 1 January 2027 is a Friday, in 2026's week 53.
    expect(formatDate(date(local(2027, 1, 1)), 'GGGG-[W]WW')).toBe('2026-W53');
    expect(formatDate(at, 'Z')).toMatch(/^[+-]\d{2}:\d{2}$/);
    expect(formatDate(at, 'ZZ')).toMatch(/^[+-]\d{4}$/);
  });

  it('time says the time of day', () => {
    expect(ev('now().time()')).toBe('09:30:00');
  });

  it('relative says how long ago, as Moment does', () => {
    expect(ev('file.mtime.relative()')).toBe('3 days ago');
    const cases: [number, string][] = [
      [-10_000, 'a few seconds ago'],
      [-60_000, 'a minute ago'],
      [-5 * 60_000, '5 minutes ago'],
      [-60 * 60_000, 'an hour ago'],
      [-5 * 3_600_000, '5 hours ago'],
      [-30 * 3_600_000, 'a day ago'],
      [-10 * DAY, '10 days ago'],
      [-30 * DAY, 'a month ago'],
      [-90 * DAY, '3 months ago'],
      [-400 * DAY, 'a year ago'],
      [-800 * DAY, '2 years ago'],
      [2 * DAY, 'in 2 days'],
    ];
    for (const [offset, words] of cases) expect(relativeText(date(NOW + offset), NOW)).toBe(words);
  });

  it('isEmpty is false', () => {
    expect(ev('now().isEmpty()')).toBe(false);
  });

  it('adds and takes away durations written as text', () => {
    expect(ev('date("2024-12-01") + "1M" + "4h" + "3m"')).toEqual(date(local(2025, 1, 1, 4, 3)));
    expect(ev('date("2024-12-01 10:00") - "2h"')).toEqual(date(local(2024, 12, 1, 8)));
    expect(ev('now() + "1 day"')).toEqual(date(NOW + DAY));
    expect(ev('today() + "7d"')).toEqual(date(local(2026, 12, 10), false));
    expect(ev('now() + "1 hour"')).toEqual(date(NOW + 3_600_000));
    expect(ev('file.mtime > now() - "1 week"')).toBe(true);
    expect(ev('file.ctime > now() - "1 week"')).toBe(false);
    // A month by the calendar: 31 January and a month is the end of February.
    expect(ev('date("2026-01-31") + "1M"')).toEqual(date(local(2026, 2, 28), false));
    expect(ev('date("2028-01-31") + "1 month"')).toEqual(date(local(2028, 2, 29), false));
    expect(ev('date("2026-03-15") - "1y"')).toEqual(date(local(2025, 3, 15), false));
    expect(ev('date("2026-03-15") + "1y 2M"')).toEqual(date(local(2027, 5, 15), false));
  });

  it('keeps whole days by the calendar across a clock change', () => {
    expect(ev('date("2026-10-31") + "2d"')).toEqual(date(local(2026, 11, 2), false));
    expect(ev('date("2026-03-28 12:00") + "2d"')).toEqual(date(local(2026, 3, 30, 12)));
    expect(ev('date("2026-11-02") - date("2026-10-31")')).toEqual(duration(0, 2 * DAY));
  });

  it('a date taken from a date is a duration', () => {
    expect(ev('date("2026-12-10") - today()')).toEqual(duration(0, 7 * DAY));
    expect(ev('(started - today()).toString()')).toBe('-32 days');
  });

  it('compares with dates and with text that reads as one', () => {
    expect(ev('started < today()')).toBe(true);
    expect(ev('started == "2026-11-01"')).toBe(true);
    expect(ev('started >= date("2026-11-01")')).toBe(true);
    expect(ev('file.mtime > "2026-11-01"')).toBe(true);
  });

  it('refuses text that is not a duration after a date', () => {
    expect(problem('now() - "soon"').message).toMatch(/isn't a duration/);
    expect(ev('now().date() + " is the day"')).toBe('2026-12-03 is the day');
  });
});
