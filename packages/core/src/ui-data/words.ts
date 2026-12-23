/**
 * Counts, sizes and times in the apps' own words. Counts: "1 note", "3 notes", "0 notes", "1,204
 * notes". English only: one is singular, every other count (0 included) plural. The number is
 * grouped with commas, as Android's `counted` does (A1683), so a count reads the same on both
 * clients. Sizes (`formatBytes`), how long ago (`timeAgo`) and when (`shortWhen`) are written one
 * way everywhere too.
 */

const GROUPED = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 });

/** `singular` for exactly one, else `plural` (`singular` and an "s" unless given). */
export function pluralise(n: number, singular: string, plural = `${singular}s`): string {
  return n === 1 ? singular : plural;
}

/** The count and its word: `counted(3, 'note')` is "3 notes", `counted(1, 'copy', 'copies')` "1 copy". */
export function counted(n: number, singular: string, plural?: string): string {
  return `${GROUPED.format(n)} ${pluralise(n, singular, plural)}`;
}

/** `text` with its first letter a capital: "build 1183" is "Build 1183". */
export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A rule's words as a sentence: "glyph cannot hold a space" is "Glyph cannot hold a space.". */
export function asSentence(text: string): string {
  return `${capitalise(text)}.`;
}

/** A word wrapped in POSIX single quotes so the shell expands nothing inside it. */
export function shellQuote(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

/** A word for a POSIX shell: left bare when safe, single-quoted otherwise. */
export function shellWord(word: string): string {
  return /^[A-Za-z0-9_./:=@%+-]+$/.test(word) ? word : shellQuote(word);
}

/** Sizes, largest last: a size is never written in a unit above terabytes. */
const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/**
 * A size for people, in decimal units as Finder and Android's Files show it (1 KB is 1,000
 * bytes): "512 B", "1.5 KB", "20 MB", "1 GB". One decimal under 10, whole numbers from 10, the
 * number grouped as `counted` groups it. Android's `formatBytes` (`ui/common/Sizes.kt`) writes
 * the same, replayed from `apps/android/contract/words-v1.json`.
 */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1000 && unit < SIZE_UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  let shown = unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  // 999,999 bytes rounds to 1,000 KB: say "1 MB" instead.
  if (shown >= 1000 && unit < SIZE_UNITS.length - 1) {
    shown = 1;
    unit++;
  }
  return `${GROUPED.format(shown)} ${SIZE_UNITS[unit]}`;
}

const dayFormat = (timeZone: string | undefined, year: boolean) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(year ? { year: 'numeric' } : {}),
    ...(timeZone ? { timeZone } : {}),
  });

const yearOf = (at: number, timeZone: string | undefined) =>
  new Intl.DateTimeFormat('en-US', { year: 'numeric', ...(timeZone ? { timeZone } : {}) }).format(
    at,
  );

/**
 * How long ago `at` was (epoch ms), in the apps' one way of saying it: "just now" under a
 * minute, "2 min ago", "3 h ago" under a day, then the day, "Nov 7", with its year when that is
 * not this year, "Nov 7, 2024". Minutes and hours are whole ones gone by; a time ahead of `now`
 * (another device's clock) is "just now". The day is in `timeZone`, this device's unless given.
 * Android's `timeAgo` (`ui/common/TimeAgo.kt`) writes the same, from `words-v1.json`.
 */
export function timeAgo(at: number, now: number = Date.now(), timeZone?: string): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return shortDay(at, now, timeZone);
}

/** A day: "Nov 7", with its year when that is not this year, "Nov 7, 2024". */
function shortDay(at: number, now: number = Date.now(), timeZone?: string): string {
  return dayFormat(timeZone, yearOf(at, timeZone) !== yearOf(now, timeZone)).format(at);
}

/** A time of day: "4:48 PM". */
export function clockTime(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  })
    .format(at)
    .replace(/\u202f/g, ' ');
}

/** A day with its year: "Nov 7, 2026" (when sharing began, a dated record). */
export function fullDay(at: number, timeZone?: string): string {
  return dayFormat(timeZone, true).format(at);
}

/**
 * A moment to the second, with its day and year: "Nov 7, 2026, 4:48:02 PM", for a record read
 * event by event (Analytics Data).
 */
export function exactWhen(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  })
    .format(at)
    .replace(/\u202f/g, ' ');
}

/**
 * A note's date in a list (search results, the notes list): its time when it is today, "4:48 PM",
 * else its day, "Nov 7", with its year when that is not this year, "Nov 7, 2024".
 */
export function listDate(at: number, now: number = Date.now(), timeZone?: string): string {
  return dayNumber(at, timeZone) === dayNumber(now, timeZone)
    ? clockTime(at, timeZone)
    : shortDay(at, now, timeZone);
}

/** The calendar day `at` falls on in `timeZone`, as days since 1970-01-01. */
function dayNumber(at: number, timeZone: string | undefined): number {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  })
    .format(at)
    .split('-')
    .map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/**
 * A day's heading in a list grouped by day (History): "Today", "Yesterday, Nov 13", then the
 * day, "Nov 12", with its year when that is not this year.
 */
export function dayLabel(at: number, now: number = Date.now(), timeZone?: string): string {
  const days = dayNumber(now, timeZone) - dayNumber(at, timeZone);
  if (days === 0) return 'Today';
  const day = shortDay(at, now, timeZone);
  return days === 1 ? `Yesterday, ${day}` : day;
}

/**
 * A moment in a list or a sentence, in the apps' one way of writing it (T39): "Oct 24, 5:53 AM",
 * with the year only when it is not this year, "Oct 24, 2025, 5:53 AM"; "never" without a time.
 * In `timeZone`, this device's unless given. Android's `shortWhen` (`ui/common/ShortWhen.kt`)
 * writes the same, from `words-v1.json`.
 */
export function shortWhen(
  time: number | null,
  now: number = Date.now(),
  timeZone?: string,
): string {
  if (!time) return 'never';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(yearOf(time, timeZone) !== yearOf(now, timeZone) ? { year: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  })
    .format(time)
    .replace(/\u202f/g, ' ');
}

/**
 * When a note was made, from its `created`: a moment as `shortWhen` writes it, or the day alone,
 * "Dec 23", for a daily or weekly note, whose `created` is a day with no time and so the same day
 * in every zone. "Unknown" without one; text that is no date is shown as written. Android's
 * `createdLabel` (`ui/note/NoteInfo.kt`) writes the same.
 */
export function createdWhen(
  created: string | undefined,
  now: number = Date.now(),
  timeZone?: string,
): string {
  if (!created) return 'Unknown';
  const at = Date.parse(created);
  if (!Number.isFinite(at)) return created;
  // `Date.parse` reads a day with no time as midnight UTC, so it is written in UTC too.
  if (/^\d{4}-\d{2}-\d{2}$/.test(created)) {
    return dayFormat('UTC', yearOf(at, 'UTC') !== yearOf(now, timeZone)).format(at);
  }
  return shortWhen(at, now, timeZone);
}
