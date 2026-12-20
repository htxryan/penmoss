/**
 * Templater (PEN-363): what it adds to a template once core has filled `{{title}}`, `{{date}}`
 * and the rest. Pure, so its tests need no frame.
 *
 * - `{{cursor}}`: where the caret starts (the app's cursor mark, U+E000).
 * - `{{prompt:Label}}`, `{{prompt:Label|default}}`: a question asked before the note is made;
 *   the same label is asked once.
 * - `{{date+7d}}`, `{{date-1w:dddd}}`, `{{tomorrow}}`, `{{yesterday:D MMMM}}`: a day counted from
 *   today (d, w, M or y), in a moment-style format (YYYY-MM-DD when none).
 */
import { addDays, plainDate, type PlainDate } from '@penmoss/core/periodic';
import { DEFAULT_DATE_FORMAT, formatMoment, type TemplateClock } from '@penmoss/core/templates';

export const CURSOR_MARK = '';

export interface Question {
  readonly name: string;
  readonly label: string;
  readonly value: string;
}

const CURSOR = /\{\{\s*cursor\s*\}\}/i;
const PROMPT = /\{\{\s*prompt\s*:([^{}|\n]*)(?:\|([^{}\n]*))?\}\}/gi;
const SHIFTED =
  /\{\{\s*(date|tomorrow|yesterday)\s*(?:([+-])\s*(\d{1,4})\s*([dwMy]))?\s*(?::([^{}\n]*))?\}\}/g;

/** The template's questions, in order, each label once. */
export function questionsIn(markdown: string): Question[] {
  const out = new Map<string, Question>();
  for (const match of markdown.matchAll(PROMPT)) {
    const label = match[1]!.trim();
    if (!label || out.has(label)) continue;
    out.set(label, { name: label, label, value: (match[2] ?? '').trim() });
  }
  return [...out.values()];
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The day `amount` units after `date` (before it when negative); a month's end stays in range. */
export function shiftDate(date: PlainDate, amount: number, unit: string): PlainDate {
  if (unit === 'd') return addDays(date, amount);
  if (unit === 'w') return addDays(date, amount * 7);
  const months = unit === 'y' ? amount * 12 : amount;
  const total = date.year * 12 + (date.month - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return plainDate(year, month, Math.min(date.day, daysInMonth(year, month)));
}

/**
 * The template with Templater's placeholders filled: `answers` are the questions' answers by
 * name (a question left unanswered is its default). The first `{{cursor}}` becomes the cursor
 * mark; any later one goes.
 */
export function fillTemplater(
  markdown: string,
  clock: TemplateClock,
  answers: Readonly<Record<string, string>> = {},
): string {
  let cursorSet = false;
  return markdown
    .replace(new RegExp(CURSOR.source, 'gi'), () => {
      if (cursorSet) return '';
      cursorSet = true;
      return CURSOR_MARK;
    })
    .replace(PROMPT, (_whole, label: string, fallback?: string) => {
      const name = label.trim();
      return answers[name] ?? (fallback ?? '').trim();
    })
    .replace(
      SHIFTED,
      (whole, word: string, sign?: string, count?: string, unit?: string, format?: string) => {
        // A plain {{date}} or {{date:FMT}} is core's, filled before; left as it is.
        if (word === 'date' && !sign) return whole;
        let date = clock.date;
        if (word === 'tomorrow') date = addDays(date, 1);
        if (word === 'yesterday') date = addDays(date, -1);
        if (sign && count && unit) {
          date = shiftDate(date, (sign === '-' ? -1 : 1) * Number(count), unit);
        }
        return formatMoment(format?.trim() || DEFAULT_DATE_FORMAT, { ...clock, date });
      },
    );
}
