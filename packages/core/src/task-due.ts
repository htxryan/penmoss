/**
 * A task's due date (PEN-434): text in the task's own line, `📅 2026-12-24`, as Obsidian's Tasks
 * plugin writes it. One reader, one edit and one order for every client, so a date set anywhere is
 * the same date everywhere. Dates are ISO strings, which compare as they sort; nothing here is
 * stored beside the task's text, so a notebook is never read again for its dates.
 */
import {
  addDays,
  isoWeekday,
  parsePlainDate,
  shortDate,
  shortDay,
  type PlainDate,
} from './periodic';

/** What a date is written after. */
const DUE_GLYPH = '📅';

/**
 * A date: after one of the three calendar emoji other tools write, or in a Dataview field,
 * `[due:: 2026-12-24]`. Two devices that change one date at once leave both dates side by side
 * (`2026-12-242026-12-25`): read as the last of them.
 */
const DUE =
  /(?:📅|📆|🗓)️?\s*((?:\d{4}-\d{2}-\d{2})+)(?!\d)|([[(])due::\s*((?:\d{4}-\d{2}-\d{2})+)\s*[\])]/gu;

/** Whether text may hold a date: most tasks have none, and this is all they cost. */
const MAYBE = /📅|📆|🗓|due::/u;

const ISO_LENGTH = 10;

export interface TaskDue {
  /** `2026-12-24`. */
  readonly date: string;
  /** Where it is in the text, with what marks it (`📅 2026-12-24`), in UTF-16 units. */
  readonly from: number;
  readonly to: number;
  /** Where only the date is. */
  readonly dateFrom: number;
  readonly dateTo: number;
}

/** Every due date in a line, in order; one that names no real day (30 February) is text. */
function duesIn(text: string): TaskDue[] {
  if (!MAYBE.test(text)) return [];
  const found: TaskDue[] = [];
  for (const match of text.matchAll(DUE)) {
    const written = match[1] ?? match[3]!;
    const date = written.slice(-ISO_LENGTH);
    if (!parsePlainDate(date)) continue;
    const dateFrom = match.index + match[0].lastIndexOf(written);
    found.push({
      date,
      from: match.index,
      to: match.index + match[0].length,
      dateFrom,
      dateTo: dateFrom + written.length,
    });
  }
  return found;
}

/** A line's due date: the last one written in it; null without one. */
export function dueIn(text: string): TaskDue | null {
  return duesIn(text).at(-1) ?? null;
}

/** A task as its due date is read: its line's text, and whether a date there is only code. */
export interface DueTask {
  readonly text: string;
  readonly codeDate?: true | undefined;
}

/** A task's due date, `2026-12-24`, or null. */
export function taskDue(task: DueTask): string | null {
  return task.codeDate ? null : (dueIn(task.text)?.date ?? null);
}

/** A task's words, without its due date: what a list shows beside the date. */
export function taskWords(task: DueTask): string {
  const dues = task.codeDate ? [] : duesIn(task.text);
  const last = dues.at(-1);
  if (!last) return task.text;
  return `${task.text.slice(0, last.from)} ${task.text.slice(last.to)}`.replace(/\s+/g, ' ').trim();
}

/** One change to a line's text: `[from, to)` becomes `insert`. */
export interface DueEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/** Spaces and a block id (`^abc123`) at a line's end: a date goes before them, as Obsidian reads. */
const LINE_TAIL = /(?:\s+\^[A-Za-z0-9-]+)?\s*$/;

/**
 * The changes that give a line this due date, or none (null), last first so each keeps the
 * others' places. Only the date's own characters change. `text` is the line with a line break as
 * `\n`; a new date goes at the end of its first line.
 */
export function dueEdits(text: string, due: string | null): DueEdit[] {
  const dues = duesIn(text);
  const last = dues.at(-1);
  if (due === null) {
    return dues.reverse().map(({ from, to }) => {
      const before = /[^\S\n]*$/.exec(text.slice(0, from))![0].length;
      // At the line's start, the space after it goes instead.
      const after = before === from ? /^[^\S\n]*/.exec(text.slice(to))![0].length : 0;
      return { from: from - before, to: to + after, insert: '' };
    });
  }
  if (last) {
    return last.date === due && last.dateTo - last.dateFrom === ISO_LENGTH
      ? []
      : [{ from: last.dateFrom, to: last.dateTo, insert: due }];
  }
  const line = text.split('\n', 1)[0]!;
  const at = LINE_TAIL.exec(line)!.index;
  return [{ from: at, to: at, insert: `${at > 0 ? ' ' : ''}${DUE_GLYPH} ${due}` }];
}

/** A piece of a line as an editor holds it: a run of text, or an inline node, one place long. */
export interface InlinePiece {
  /** What it reads as: a link's words, a line break's `\n`, nothing for a picture. */
  readonly text: string;
  /** The places it takes: a run's length, 1 for a node. */
  readonly size: number;
  readonly code?: boolean;
}

/**
 * `dueEdits` in the places of a line made of `pieces` (a ProseMirror textblock's or a Yjs node's),
 * so the editor and the stored note change the same characters. A node is replaced whole.
 */
export function placedDueEdits(pieces: readonly InlinePiece[], due: string | null): DueEdit[] {
  let line = '';
  let place = 0;
  const spans = pieces.map(({ text, size, code }) => {
    // Code and a node that reads as nothing stand as characters that no date holds.
    const shown = code ? 'x'.repeat(text.length) : text || '\uFFFC';
    const span = {
      at: line.length,
      length: shown.length,
      place,
      size,
      node: shown.length !== size,
    };
    line += shown;
    place += size;
    return span;
  });
  const start = (at: number) => {
    const span = spans.find((each) => at < each.at + each.length);
    return span ? span.place + (span.node ? 0 : at - span.at) : place;
  };
  const end = (at: number) => {
    const span = spans.find((each) => at <= each.at + each.length && at > each.at);
    return span ? span.place + (span.node ? span.size : at - span.at) : 0;
  };
  return dueEdits(line, due).map(({ from, to, insert }) => {
    // A new date goes after what is before it, so it takes its place from there.
    if (from === to) return { from: end(from), to: end(from), insert };
    return { from: start(from), to: end(to), insert };
  });
}

/** A due date as it is written in a note. */
export const writtenDue = (date: PlainDate): string => `${DUE_GLYPH} ${date.toString()}`;

/** The Tasks page's headings when it is sorted by due date, in order. */
export const DUE_SECTIONS = [
  { id: 'overdue', title: 'Overdue' },
  { id: 'earlier', title: 'Earlier' },
  { id: 'today', title: 'Today' },
  { id: 'tomorrow', title: 'Tomorrow' },
  { id: 'week', title: 'Next 7 Days' },
  { id: 'later', title: 'Later' },
  { id: 'none', title: 'No Due Date' },
] as const;

export type DueSectionId = (typeof DUE_SECTIONS)[number]['id'];

/** The days the headings turn on, from today, as ISO dates. */
export interface DueDays {
  readonly today: string;
  readonly tomorrow: string;
  /** The last of the next seven days. */
  readonly week: string;
}

export const dueDays = (today: PlainDate): DueDays => ({
  today: today.toString(),
  tomorrow: addDays(today, 1).toString(),
  week: addDays(today, 7).toString(),
});

/** The heading a task goes under. One that is done is never overdue: it is Earlier. */
export function dueSection(due: string | null, checked: boolean, days: DueDays): DueSectionId {
  if (due === null) return 'none';
  if (due < days.today) return checked ? 'earlier' : 'overdue';
  if (due === days.today) return 'today';
  if (due === days.tomorrow) return 'tomorrow';
  return due <= days.week ? 'week' : 'later';
}

/**
 * `items` under their headings, soonest first in each; those with no date, and those of one day,
 * in the order they came. Headings with nothing under them are left out.
 */
export function byDue<T>(
  items: readonly T[],
  read: (item: T) => {
    readonly due: string | null;
    readonly checked: boolean;
    readonly days: DueDays;
  },
): { readonly id: DueSectionId; readonly title: string; readonly items: readonly T[] }[] {
  const sections = new Map<DueSectionId, { readonly item: T; readonly due: string }[]>();
  for (const item of items) {
    const { due, checked, days } = read(item);
    const id = dueSection(due, checked, days);
    const row = { item, due: due ?? '' };
    const rows = sections.get(id);
    if (rows) rows.push(row);
    else sections.set(id, [row]);
  }
  return DUE_SECTIONS.flatMap(({ id, title }) => {
    const rows = sections.get(id);
    if (!rows) return [];
    if (id !== 'none') rows.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    return [{ id, title, items: rows.map((row) => row.item) }];
  });
}

/** A due date as a list shows it: `Today`, `Tomorrow`, `Yesterday`, else `Fri 25 Dec` (with another year's). */
export function dueLabel(due: string, today: PlainDate): string {
  if (due === today.toString()) return 'Today';
  if (due === addDays(today, 1).toString()) return 'Tomorrow';
  if (due === addDays(today, -1).toString()) return 'Yesterday';
  const date = parsePlainDate(due);
  if (!date) return due;
  return date.year === today.year ? shortDay(date) : shortDate(date);
}

/** A due date in a sentence after “due”: `today`, `on Fri 25 Dec`. */
export function dueSaid(due: string, today: PlainDate): string {
  const label = dueLabel(due, today);
  return label.includes(' ') ? `on ${label}` : label.toLowerCase();
}

/** One day the due date menu offers above its month. */
export interface DueChoice {
  readonly title: string;
  readonly date: string;
  /** `Thu 24 Dec`. */
  readonly detail: string;
}

/** The days the due date menu offers first: today, tomorrow, and next week's Monday. */
export function dueChoices(today: PlainDate): DueChoice[] {
  const choice = (title: string, date: PlainDate) => ({
    title,
    date: date.toString(),
    detail: shortDay(date),
  });
  return [
    choice('Today', today),
    choice('Tomorrow', addDays(today, 1)),
    choice('Next Week', addDays(today, 8 - isoWeekday(today))),
  ];
}
