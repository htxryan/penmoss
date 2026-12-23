import { parsePlainDate, shortDate, type PlainDate } from '@penmoss/core/periodic';
import { describe, expect, it } from 'vitest';
import { dateOptions, formatDate, monthFirstIn, parseDate } from '../src/dates';

// Thursday 17 December 2026.
const today = parsePlainDate('2026-12-17')!;
const day = (text: string, base: PlainDate = today, monthFirst = false) =>
  parseDate(text, base, monthFirst)?.date.toString() ?? null;

describe('parseDate (PEN-367)', () => {
  it.each([
    ['today', '2026-12-17'],
    ['Tomorrow', '2026-12-18'],
    ['tmrw', '2026-12-18'],
    ['yesterday', '2026-12-16'],
    // A weekday is the coming one; today's is today.
    ['fri', '2026-12-18'],
    ['friday', '2026-12-18'],
    ['this friday', '2026-12-18'],
    ['thursday', '2026-12-17'],
    ['mon', '2026-12-21'],
    // Next is a week after this; last is the latest before today.
    ['next fri', '2026-12-25'],
    ['next thursday', '2026-12-24'],
    ['last friday', '2026-12-11'],
    ['last thu', '2026-12-10'],
    ['last wed', '2026-12-16'],
    ['in 3 days', '2026-12-20'],
    ['in a week', '2026-12-24'],
    ['in 2 weeks', '2026-12-31'],
    ['in 1 month', '2027-01-17'],
    ['in two years', '2028-12-17'],
    ['3 days ago', '2026-12-14'],
    ['a week ago', '2026-12-10'],
    ['5 days', '2026-12-22'],
    ['next week', '2026-12-24'],
    ['last month', '2026-11-17'],
    ['next year', '2027-12-17'],
    ['2027-02-03', '2027-02-03'],
    ['dec 25', '2026-12-25'],
    ['December 25th', '2026-12-25'],
    ['25 dec', '2026-12-25'],
    ['25 december 2027', '2027-12-25'],
    // The nearest: January is next year's, November this year's.
    ['jan 5', '2027-01-05'],
    ['nov 30', '2026-11-30'],
    ['25/12', '2026-12-25'],
    ['31/1/2027', '2027-01-31'],
  ])('reads “%s” as %s', (text, iso) => {
    expect(day(text)).toBe(iso);
  });

  it('reads 3/4 month first in the Americas, day first elsewhere', () => {
    expect(day('3/4', today, true)).toBe('2027-03-04');
    expect(day('3/4', today, false)).toBe('2027-04-03');
    expect(monthFirstIn('America/Chicago')).toBe(true);
    expect(monthFirstIn('Europe/London')).toBe(false);
  });

  it('keeps the month’s last day when adding months', () => {
    expect(day('in 1 month', parsePlainDate('2027-01-31')!)).toBe('2027-02-28');
    expect(day('in 1 month', parsePlainDate('2028-01-31')!)).toBe('2028-02-29');
  });

  it.each(['', 'hello', 'next', 'in days', 'feb 30', '13/13', 'name@example.com'])(
    'names no day for “%s”',
    (text) => {
      expect(parseDate(text, today)).toBeNull();
    },
  );

  it('titles each phrase as the list shows it', () => {
    expect(parseDate('next fri', today)?.title).toBe('Next Friday');
    expect(parseDate('in 3 days', today)?.title).toBe('In 3 Days');
    expect(parseDate('a week ago', today)?.title).toBe('1 Week Ago');
    expect(parseDate('dec 25', today)?.title).toBe('Fri 25 Dec 2026');
  });
});

describe('formatDate', () => {
  const date = parsePlainDate('2026-12-25')!;
  it('writes a journal link, the ISO date or the long date', () => {
    expect(formatDate(date, 'link')).toBe('[[2026-12-25]]');
    expect(formatDate(date, 'iso')).toBe('2026-12-25');
    expect(formatDate(date, 'long')).toBe('Friday 25 December 2026');
    expect(shortDate(date)).toBe('Fri 25 Dec 2026');
  });
});

describe('dateOptions', () => {
  const context = { today, now: '14:05', form: 'link' as const };

  it('offers Today, Yesterday and Tomorrow before anything is typed, as Obsidian does', () => {
    expect(dateOptions('', context).map((option) => option.title)).toEqual([
      'Today',
      'Yesterday',
      'Tomorrow',
    ]);
  });

  it('offers Tomorrow for @tom, inserting the journal link', () => {
    const [first] = dateOptions('tom', context);
    expect(first).toEqual({
      title: 'Tomorrow',
      detail: 'Fri 18 Dec 2026',
      insert: '[[2026-12-18]]',
    });
  });

  it('offers the day typed, then as text, then the phrases it begins', () => {
    const options = dateOptions('next fri', context);
    expect(options[0]).toMatchObject({ title: 'Next Friday', insert: '[[2026-12-25]]' });
    expect(options[1]).toMatchObject({ title: 'Next Friday, as Text', insert: '2026-12-25' });
  });

  it('completes a phrase from its first letters', () => {
    const titles = dateOptions('next w', context).map((option) => option.title);
    expect(titles).toEqual(['Next Wednesday', 'Next Week']);
  });

  it('offers the time for now', () => {
    expect(dateOptions('now', context)).toContainEqual({
      title: 'Now',
      detail: '14:05',
      insert: '14:05',
    });
  });

  it('inserts the setting’s form, and offers no second ISO option when that is the form', () => {
    const iso = dateOptions('tomorrow', { ...context, form: 'iso' });
    expect(iso.map((option) => option.insert)).toEqual(['2026-12-18']);
    const long = dateOptions('tomorrow', { ...context, form: 'long' });
    expect(long[0]!.insert).toBe('Friday 18 December 2026');
  });

  it('offers a task’s due date for @due, by any day it knows', () => {
    expect(dateOptions('due', context).map((option) => option.title)).toEqual([
      'Due Today',
      'Due Yesterday',
      'Due Tomorrow',
    ]);
    expect(dateOptions('Due  tom', context)).toEqual([
      { title: 'Due Tomorrow', detail: 'Fri 18 Dec 2026', insert: '📅 2026-12-18' },
    ]);
    // Whatever Insert As is, the date is written as due dates are; no text or time is offered.
    expect(dateOptions('due 24 dec', { ...context, form: 'long' })).toEqual([
      expect.objectContaining({ insert: '📅 2026-12-24' }),
    ]);
    expect(dateOptions('due now', context)).toEqual([]);
    expect(dateOptions('due due friday', context)).toEqual([]);
    expect(dateOptions('dues', context)).toEqual([]);
  });

  it('offers nothing for words that name no day', () => {
    expect(dateOptions('xyz', context)).toEqual([]);
  });
});
