/**
 * Natural Language Dates (PEN-367): what a phrase typed after `@` means, as a day or a time, and
 * how it goes into the note. Plain functions of the phrase and today (in the notebook's time
 * zone), so the same words give the same day on every device.
 */
import {
  addDays,
  isoWeekday,
  longDate,
  parsePlainDate,
  plainDate,
  type PlainDate,
} from '@penmoss/core/periodic';

/** How a date goes into the note (the Insert As setting). */
export type DateForm = 'link' | 'iso' | 'long';

export interface DateOption {
  /** What the list shows: `Next Friday`. */
  readonly title: string;
  /** Under it: `Fri 25 Dec 2026`, or the time. */
  readonly detail: string;
  /** What goes into the note. */
  readonly insert: string;
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTH_SHORT = MONTHS.map((month) => month.slice(0, 3));

/** A weekday's number (1 Monday … 7 Sunday) from its name or a short form, or null. */
function weekdayOf(word: string): number | null {
  if (word.length < 2) return null;
  const at = WEEKDAYS.findIndex((day) => day.startsWith(word) && word.length >= 3);
  if (at >= 0) return at + 1;
  // tues, thur, thurs
  const extra: Record<string, number> = { tues: 2, thur: 4, thurs: 4 };
  return extra[word] ?? null;
}

/** A month's number (1–12) from its name or its first three letters (`sept` too), or null. */
function monthOf(word: string): number | null {
  if (word.length < 3) return null;
  if (word === 'sept') return 9;
  const at = MONTHS.findIndex((month) => month.startsWith(word));
  return at >= 0 ? at + 1 : null;
}

function addMonths(date: PlainDate, months: number): PlainDate {
  const total = date.year * 12 + (date.month - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  // The same day, or the month's last when it has fewer (31 Jan + 1 month is 28 or 29 Feb).
  for (let day = date.day; day >= 28; day--) {
    try {
      return plainDate(year, month, day);
    } catch {
      continue;
    }
  }
  return plainDate(year, month, Math.min(date.day, 28));
}

const UNITS: Record<string, 'day' | 'week' | 'month' | 'year'> = {
  d: 'day',
  day: 'day',
  days: 'day',
  w: 'week',
  wk: 'week',
  wks: 'week',
  week: 'week',
  weeks: 'week',
  mo: 'month',
  month: 'month',
  months: 'month',
  y: 'year',
  yr: 'year',
  yrs: 'year',
  year: 'year',
  years: 'year',
};

function shift(date: PlainDate, count: number, unit: 'day' | 'week' | 'month' | 'year') {
  if (unit === 'day') return addDays(date, count);
  if (unit === 'week') return addDays(date, count * 7);
  if (unit === 'month') return addMonths(date, count);
  return addMonths(date, count * 12);
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function countOf(word: string): number | null {
  if (/^\d{1,4}$/.test(word)) return Number(word);
  return NUMBER_WORDS[word] ?? null;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Of a date in each of three years, the one nearest today (`dec 25` in March is this year's). */
function nearestYear(month: number, day: number, today: PlainDate): PlainDate | null {
  let best: PlainDate | null = null;
  let bestGap = Infinity;
  for (const year of [today.year - 1, today.year, today.year + 1]) {
    let date: PlainDate;
    try {
      date = plainDate(year, month, day);
    } catch {
      continue;
    }
    const gap = Math.abs(
      Date.UTC(date.year, date.month - 1, date.day) -
        Date.UTC(today.year, today.month - 1, today.day),
    );
    // A tie (half a year either way) goes forward.
    if (gap < bestGap || (gap === bestGap && best && date.year > best.year)) {
      best = date;
      bestGap = gap;
    }
  }
  return best;
}

function dateOf(year: number, month: number, day: number): PlainDate | null {
  try {
    return plainDate(year, month, day);
  } catch {
    return null;
  }
}

/** What a phrase means: a day and its words, or null when it names none. */
export interface Parsed {
  readonly date: PlainDate;
  /** The phrase in the list's words: `Next Friday`. */
  readonly title: string;
}

/**
 * The day `phrase` names, from `today`: today, tomorrow, yesterday; a weekday (this, next,
 * last); in N days, weeks, months or years, and N of them ago; next or last week, month or year;
 * `dec 25`, `25 december 2027`, `2026-12-25`, `25/12` or `12/25`. `monthFirst` reads `3/4` as
 * the 4th of March (as in the Americas); otherwise as the 3rd of April.
 */
export function parseDate(phrase: string, today: PlainDate, monthFirst = false): Parsed | null {
  const text = phrase.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.,]$/, '');
  if (!text) return null;
  const words = text.split(' ');
  if (text === 'today' || text === 'tod') return { date: today, title: 'Today' };
  if (text === 'tomorrow' || text === 'tmr' || text === 'tmrw')
    return { date: addDays(today, 1), title: 'Tomorrow' };
  if (text === 'yesterday') return { date: addDays(today, -1), title: 'Yesterday' };

  // A weekday: `fri`, `this fri`, `next fri`, `last fri`.
  const [first = '', second = '', third = ''] = words;
  if (words.length <= 2) {
    const which = words.length === 2 ? first : 'this';
    const day = weekdayOf(words.length === 2 ? second : first);
    if (day !== null && (which === 'this' || which === 'next' || which === 'last')) {
      const now = isoWeekday(today);
      const ahead = (day - now + 7) % 7;
      const name = capital(WEEKDAYS[day - 1]!);
      if (which === 'this') return { date: addDays(today, ahead), title: `This ${name}` };
      if (which === 'next') return { date: addDays(today, ahead + 7), title: `Next ${name}` };
      const back = (now - day + 7) % 7 || 7;
      return { date: addDays(today, -back), title: `Last ${name}` };
    }
  }

  // next week, last month, next year.
  if (
    words.length === 2 &&
    (first === 'next' || first === 'last') &&
    (second === 'week' || second === 'month' || second === 'year')
  ) {
    const unit = second;
    const sign = first === 'next' ? 1 : -1;
    return { date: shift(today, sign, unit), title: `${capital(first)} ${capital(unit)}` };
  }

  // in 3 days, in a week.
  if (words.length === 3 && first === 'in') {
    const count = countOf(second);
    const unit = UNITS[third];
    if (count !== null && unit)
      return {
        date: shift(today, count, unit),
        title: `In ${count} ${capital(unit)}${count === 1 ? '' : 's'}`,
      };
  }
  // 3 days ago, a week ago; 3 days, 2 weeks (ahead), as Obsidian's plugin reads them.
  if ((words.length === 3 && third === 'ago') || words.length === 2) {
    const count = countOf(first);
    const unit = UNITS[second];
    if (count !== null && unit && (words.length === 3 || /^\d/.test(first))) {
      const ago = words.length === 3;
      const plural = `${capital(unit)}${count === 1 ? '' : 's'}`;
      return ago
        ? { date: shift(today, -count, unit), title: `${count} ${plural} Ago` }
        : { date: shift(today, count, unit), title: `In ${count} ${plural}` };
    }
  }

  // 2026-12-25
  const iso = parsePlainDate(text);
  if (iso) return { date: iso, title: shortDate(iso) };

  // 25/12, 12/25, 25/12/2027, 25.12.
  const numeric = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(text);
  if (numeric) {
    const a = Number(numeric[1]);
    const b = Number(numeric[2]);
    const [month, day] = a > 12 ? [b, a] : b > 12 ? [a, b] : monthFirst ? [a, b] : [b, a];
    const year = numeric[3]
      ? Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3])
      : null;
    const date = year === null ? nearestYear(month, day, today) : dateOf(year, month, day);
    return date ? { date, title: shortDate(date) } : null;
  }

  // dec 25, december 25 2027, 25 dec, 25th december, 25 dec 2027.
  const named =
    /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(text) ??
    /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/.exec(text);
  if (named) {
    const nameFirst = /^[a-z]/.test(named[1]!);
    const month = monthOf(nameFirst ? named[1]! : named[2]!);
    const day = Number(nameFirst ? named[2] : named[1]);
    if (month !== null) {
      const date = named[3] ? dateOf(Number(named[3]), month, day) : nearestYear(month, day, today);
      return date ? { date, title: shortDate(date) } : null;
    }
  }
  return null;
}

/** `Fri 25 Dec 2026`. */
export function shortDate(date: PlainDate): string {
  return `${WEEKDAY_SHORT[isoWeekday(date) - 1]} ${date.day} ${capital(MONTH_SHORT[date.month - 1]!)} ${date.year}`;
}

/** A date as it goes into the note: a link to its journal note, the ISO date, or the long one. */
export function formatDate(date: PlainDate, form: DateForm): string {
  if (form === 'iso') return date.toString();
  if (form === 'long') return longDate(date);
  return `[[${date.toString()}]]`;
}

/** The phrases the list offers as you type, in order: each is completed from what was typed. */
const PHRASES = [
  // Obsidian's Natural Language Dates offers these three first, in this order (P1).
  'today',
  'yesterday',
  'tomorrow',
  'now',
  ...WEEKDAYS.map((day) => `this ${day}`),
  ...WEEKDAYS.map((day) => `next ${day}`),
  ...WEEKDAYS.map((day) => `last ${day}`),
  ...WEEKDAYS,
  'next week',
  'next month',
  'next year',
  'last week',
  'last month',
  'last year',
];

/** The most options the list shows. */
const MOST = 8;

/**
 * What the list offers for `query` (what follows `@`): the day it names, if it names one, then
 * the phrases it begins; with nothing typed, Today, Yesterday and Tomorrow, as Obsidian's Natural Language Dates. Each inserts the
 * date in `form`; the day the query names also offers the ISO date when that isn't `form`.
 */
export function dateOptions(
  query: string,
  context: {
    readonly today: PlainDate;
    /** Now in the notebook's time zone, `14:05`. */
    readonly now: string;
    readonly form: DateForm;
    readonly monthFirst?: boolean;
  },
): DateOption[] {
  const typed = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const out: DateOption[] = [];
  const seen = new Set<string>();
  const add = (parsed: Parsed) => {
    const key = parsed.date.toString();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      title: parsed.title,
      detail: shortDate(parsed.date),
      insert: formatDate(parsed.date, context.form),
    });
  };
  const exact = typed ? parseDate(typed, context.today, context.monthFirst) : null;
  if (exact) {
    add(exact);
    if (context.form !== 'iso')
      out.push({
        title: `${exact.title}, as Text`,
        detail: exact.date.toString(),
        insert: exact.date.toString(),
      });
  }
  const timeAsked = typed && ('now'.startsWith(typed) || 'time'.startsWith(typed));
  for (const phrase of typed
    ? PHRASES.filter((each) => each.startsWith(typed))
    : PHRASES.slice(0, 3)) {
    if (out.length >= MOST) break;
    if (phrase === 'now') continue;
    const parsed = parseDate(phrase, context.today, context.monthFirst);
    if (parsed) add(parsed);
  }
  if (timeAsked && out.length < MOST)
    out.push({ title: 'Now', detail: context.now, insert: context.now });
  return out.slice(0, MOST);
}

/** Whether day/month reads month first in a time zone: the Americas' do (3/4 is 4 March). */
export function monthFirstIn(timeZone: string): boolean {
  return timeZone.startsWith('America/');
}
