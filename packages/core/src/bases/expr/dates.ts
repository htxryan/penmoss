/**
 * Dates and durations for Bases' expressions (PEN-265): Moment's format tokens, which Obsidian's
 * `date.format()` takes, written here so no client needs Moment; duration strings (`"1d"`,
 * `"2 hours"`, `"1M"`); calendar arithmetic; and `relative()`'s "3 days ago".
 */
import { type DateValue, type DurationValue, date, duration } from './values';

const DAY = 86_400_000;
const UNIT_MS: Readonly<Record<string, number>> = {
  w: 7 * DAY,
  d: DAY,
  h: 3_600_000,
  m: 60_000,
  s: 1_000,
};

/** A unit as written to its one-letter form: `M` is a month and `m` a minute, as in Obsidian. */
function unitOf(word: string): string | null {
  if (word === 'M') return 'M';
  if (word === 'm') return 'm';
  switch (word.toLowerCase()) {
    case 'y':
    case 'year':
    case 'years':
      return 'y';
    case 'month':
    case 'months':
      return 'M';
    case 'w':
    case 'week':
    case 'weeks':
      return 'w';
    case 'd':
    case 'day':
    case 'days':
      return 'd';
    case 'h':
    case 'hour':
    case 'hours':
      return 'h';
    case 'minute':
    case 'minutes':
      return 'm';
    case 's':
    case 'second':
    case 'seconds':
      return 's';
    default:
      return null;
  }
}

const DURATION_PART = /\s*([+-]?\d+(?:\.\d+)?)\s*([a-zA-Z]+)\s*,?/y;

/**
 * Text as a duration: one or more amounts and units (`"1d"`, `"2 hours"`, `"1y 2M"`, `"-1w"`).
 * Null for anything else.
 */
export function parseDuration(text: string): DurationValue | null {
  const source = text.trim();
  if (source === '') return null;
  let months = 0;
  let ms = 0;
  let at = 0;
  DURATION_PART.lastIndex = 0;
  while (at < source.length) {
    DURATION_PART.lastIndex = at;
    const match = DURATION_PART.exec(source);
    if (!match) return null;
    const amount = Number(match[1]);
    const unit = unitOf(match[2]!);
    if (unit === null) return null;
    if (unit === 'y') months += amount * 12;
    else if (unit === 'M') months += amount;
    else ms += amount * UNIT_MS[unit]!;
    at = DURATION_PART.lastIndex;
  }
  // A fraction of a month (`"1.5M"`) isn't a calendar step: whole months only.
  if (!Number.isInteger(months)) return null;
  return duration(months, Math.round(ms));
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/**
 * A date moved by a duration: months by the calendar (31 January plus a month is 28 or 29
 * February, as Moment does), the rest exactly. The result has a time of day if either had one.
 */
export function addDuration(at: DateValue, by: DurationValue, sign: 1 | -1 = 1): DateValue {
  let ms = at.ms;
  const months = sign * by.months;
  if (months !== 0) {
    const d = new Date(ms);
    const target = d.getMonth() + months;
    const year = d.getFullYear() + Math.floor(target / 12);
    const month = ((target % 12) + 12) % 12;
    const day = Math.min(d.getDate(), daysInMonth(year, month));
    ms = new Date(
      year,
      month,
      day,
      d.getHours(),
      d.getMinutes(),
      d.getSeconds(),
      d.getMilliseconds(),
    ).getTime();
  }
  // Whole days by the calendar too, so a day keeps its time of day across a clock change.
  const days = Math.trunc(by.ms / DAY);
  if (days !== 0) {
    const d = new Date(ms);
    d.setDate(d.getDate() + sign * days);
    ms = d.getTime();
  }
  ms += sign * (by.ms - days * DAY);
  return date(ms, at.time || by.ms % DAY !== 0);
}

/**
 * How far apart two dates are: in calendar days when neither has a time of day (so a clock
 * change between them doesn't add an hour), else exactly.
 */
export function between(a: DateValue, b: DateValue): DurationValue {
  if (!a.time && !b.time) {
    const day = (ms: number) => {
      const d = new Date(ms);
      return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    };
    return duration(0, day(a.ms) - day(b.ms));
  }
  return duration(0, a.ms - b.ms);
}

/** The start of a date's day, in local time. */
export function startOfDay(at: DateValue): DateValue {
  const d = new Date(at.ms);
  return date(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), false);
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function pad(n: number, width = 2): string {
  const text = String(Math.abs(n)).padStart(width, '0');
  return n < 0 ? `-${text}` : text;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

/** ISO 8601's week of the year and the year it belongs to. */
function isoWeek(d: Date): { week: number; year: number } {
  const day = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const weekday = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - weekday);
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  return {
    week: Math.ceil(((day.getTime() - yearStart) / DAY + 1) / 7),
    year: day.getUTCFullYear(),
  };
}

function dayOfYear(d: Date): number {
  return Math.round(
    (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 1)) / DAY +
      1,
  );
}

function offset(d: Date, colon: boolean): string {
  const minutes = -d.getTimezoneOffset();
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `${sign}${pad(Math.floor(abs / 60))}${colon ? ':' : ''}${pad(abs % 60)}`;
}

type Formatter = (d: Date) => string;

/** Moment's tokens, longest first so `MMMM` wins over `MM`. */
const TOKENS: readonly (readonly [string, Formatter])[] = [
  ['YYYY', (d) => pad(d.getFullYear(), 4)],
  ['GGGG', (d) => pad(isoWeek(d).year, 4)],
  ['MMMM', (d) => MONTHS[d.getMonth()]!],
  ['dddd', (d) => WEEKDAYS[d.getDay()]!],
  ['DDDD', (d) => pad(dayOfYear(d), 3)],
  ['MMM', (d) => MONTHS[d.getMonth()]!.slice(0, 3)],
  ['ddd', (d) => WEEKDAYS[d.getDay()]!.slice(0, 3)],
  ['DDD', (d) => String(dayOfYear(d))],
  ['SSS', (d) => pad(d.getMilliseconds(), 3)],
  ['YY', (d) => pad(d.getFullYear() % 100)],
  ['GG', (d) => pad(isoWeek(d).year % 100)],
  ['MM', (d) => pad(d.getMonth() + 1)],
  ['Mo', (d) => ordinal(d.getMonth() + 1)],
  ['DD', (d) => pad(d.getDate())],
  ['Do', (d) => ordinal(d.getDate())],
  ['dd', (d) => WEEKDAYS[d.getDay()]!.slice(0, 2)],
  ['do', (d) => ordinal(d.getDay())],
  ['WW', (d) => pad(isoWeek(d).week)],
  ['Wo', (d) => ordinal(isoWeek(d).week)],
  ['HH', (d) => pad(d.getHours())],
  ['hh', (d) => pad(d.getHours() % 12 || 12)],
  ['kk', (d) => pad(d.getHours() || 24)],
  ['mm', (d) => pad(d.getMinutes())],
  ['ss', (d) => pad(d.getSeconds())],
  ['SS', (d) => pad(Math.floor(d.getMilliseconds() / 10))],
  ['ZZ', (d) => offset(d, false)],
  ['Qo', (d) => ordinal(Math.floor(d.getMonth() / 3) + 1)],
  ['Q', (d) => String(Math.floor(d.getMonth() / 3) + 1)],
  ['M', (d) => String(d.getMonth() + 1)],
  ['D', (d) => String(d.getDate())],
  ['d', (d) => String(d.getDay())],
  ['E', (d) => String(d.getDay() || 7)],
  ['W', (d) => String(isoWeek(d).week)],
  ['H', (d) => String(d.getHours())],
  ['h', (d) => String(d.getHours() % 12 || 12)],
  ['k', (d) => String(d.getHours() || 24)],
  ['m', (d) => String(d.getMinutes())],
  ['s', (d) => String(d.getSeconds())],
  ['S', (d) => String(Math.floor(d.getMilliseconds() / 100))],
  ['A', (d) => (d.getHours() < 12 ? 'AM' : 'PM')],
  ['a', (d) => (d.getHours() < 12 ? 'am' : 'pm')],
  ['Z', (d) => offset(d, true)],
  ['X', (d) => String(Math.floor(d.getTime() / 1000))],
  ['x', (d) => String(d.getTime())],
];

/**
 * A date written with Moment's format tokens (`"YYYY-MM-DD"`, `"dddd, MMMM Do YYYY"`, `"h:mm a"`),
 * in local time, in English. Text in `[brackets]` is written as it is, and so is anything that
 * isn't a token.
 */
export function formatDate(at: DateValue, format: string): string {
  const d = new Date(at.ms);
  let out = '';
  let i = 0;
  outer: while (i < format.length) {
    if (format[i] === '[') {
      const close = format.indexOf(']', i + 1);
      if (close !== -1) {
        out += format.slice(i + 1, close);
        i = close + 1;
        continue;
      }
    }
    for (const [token, write] of TOKENS) {
      if (format.startsWith(token, i)) {
        out += write(d);
        i += token.length;
        continue outer;
      }
    }
    out += format[i];
    i += 1;
  }
  return out;
}

/** A date's time of day, `HH:mm:ss`. */
export function timeText(at: DateValue): string {
  return formatDate(at, 'HH:mm:ss');
}

/**
 * How long ago (or from now) a date is, as Moment's `fromNow` says it: "a few seconds ago",
 * "3 days ago", "in a month".
 */
export function relativeText(at: DateValue, now: number): string {
  const diff = at.ms - now;
  const seconds = Math.abs(diff) / 1000;
  const minutes = seconds / 60;
  const hours = minutes / 60;
  const days = hours / 24;
  let words: string;
  if (seconds < 45) words = 'a few seconds';
  else if (seconds < 90) words = 'a minute';
  else if (minutes < 45) words = `${Math.round(minutes)} minutes`;
  else if (minutes < 90) words = 'an hour';
  else if (hours < 22) words = `${Math.round(hours)} hours`;
  else if (hours < 36) words = 'a day';
  else if (days < 26) words = `${Math.round(days)} days`;
  else if (days < 46) words = 'a month';
  else if (days < 320) words = `${Math.round(days / 30.4)} months`;
  else if (days < 548) words = 'a year';
  else words = `${Math.round(days / 365)} years`;
  return diff <= 0 ? `${words} ago` : `in ${words}`;
}
