import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseMarkdown, serializeMarkdown } from '../src/index.js';
import type { DocJson } from '../src/links.js';
import { plainDate } from '../src/periodic.js';
import {
  byDue,
  dueChoices,
  dueDays,
  dueEdits,
  dueIn,
  dueLabel,
  dueSection,
  placedDueEdits,
  taskDue,
  taskWords,
  dueSaid,
} from '../src/task-due.js';
import { extractTasks } from '../src/tasks.js';

const tasksOf = (md: string) => extractTasks(parseMarkdown(md).doc.toJSON() as DocJson);
/** The line with its edits made, as every client makes them. */
const edited = (text: string, due: string | null) =>
  dueEdits(text, due).reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text);
const WED = plainDate(2026, 12, 23);

describe('a task’s due date (PEN-434)', () => {
  it.each([
    ['Order seeds 📅 2026-12-24', '2026-12-24', 'Order seeds'],
    ['Order seeds 📆 2026-12-24', '2026-12-24', 'Order seeds'],
    ['Order seeds 🗓️ 2026-12-24', '2026-12-24', 'Order seeds'],
    ['Order seeds 📅2026-12-24 #garden', '2026-12-24', 'Order seeds #garden'],
    ['Order seeds [due:: 2026-12-24]', '2026-12-24', 'Order seeds'],
    ['Order seeds (due::2026-12-24)', '2026-12-24', 'Order seeds'],
    ['📅 2026-12-24', '2026-12-24', ''],
    // The last one written is the date.
    ['Moved from 📅 2026-12-01 📅 2026-12-24', '2026-12-24', 'Moved from 📅 2026-12-01'],
    // Two devices changed it at once.
    ['Order seeds 📅 2026-12-242026-12-25', '2026-12-25', 'Order seeds'],
  ])('reads %s', (text, date, words) => {
    expect(taskDue({ text })).toBe(date);
    expect(taskWords({ text })).toBe(words);
  });

  it.each([
    'Order seeds',
    'Order seeds 2026-12-24',
    'Party 📅 soon',
    'Order seeds 📅 2026-02-30',
    'Order seeds 📅 2026-12-245',
    'Send the notes from [[2026-12-24]]',
    'Overdue:: 2026-12-24',
  ])('finds no date in %s', (text) => {
    expect(dueIn(text)).toBeNull();
    expect(taskWords({ text })).toBe(text);
  });

  it('reads a date shown as code as code', () => {
    const [code, both, plain] = tasksOf(
      '- [ ] Read `📅 2026-12-24`\n- [ ] Read `📅 2026-12-24` 📅 2026-12-25\n- [ ] Buy milk',
    );
    expect(code).toMatchObject({ text: 'Read 📅 2026-12-24', codeDate: true });
    expect(taskDue(code!)).toBeNull();
    expect(taskWords(code!)).toBe('Read 📅 2026-12-24');
    expect(taskDue(both!)).toBe('2026-12-25');
    expect(plain).toEqual({ index: 2, kind: 'taskItem', checked: false, text: 'Buy milk' });
  });

  it.each([
    ['Order seeds', '2026-12-24', 'Order seeds 📅 2026-12-24'],
    ['Order seeds ', '2026-12-24', 'Order seeds 📅 2026-12-24 '],
    ['', '2026-12-24', '📅 2026-12-24'],
    ['☐', '2026-12-24', '☐ 📅 2026-12-24'],
    // Before a block id, and on the first of its lines.
    ['Order seeds ^a1b2', '2026-12-24', 'Order seeds 📅 2026-12-24 ^a1b2'],
    ['Order seeds\nthe red ones', '2026-12-24', 'Order seeds 📅 2026-12-24\nthe red ones'],
    // The form that is there stays.
    ['Order [due:: 2026-12-01] seeds', '2026-12-24', 'Order [due:: 2026-12-24] seeds'],
    ['Order seeds 📆 2026-12-01 🔁 every week', null, 'Order seeds 🔁 every week'],
    ['📅 2026-12-01 Order seeds', null, 'Order seeds'],
    ['Order seeds 📅 2026-12-01 📅 2026-12-02', null, 'Order seeds'],
    ['Order seeds', null, 'Order seeds'],
    ['Order seeds 📅 2026-12-242026-12-25', '2026-12-25', 'Order seeds 📅 2026-12-25'],
  ])('%s with %s is %s', (text, due, after) => {
    expect(edited(text, due)).toBe(after);
  });

  it('writes what it reads, and takes it back, in any line', () => {
    const day = fc
      .integer({ min: 0, max: 20_000 })
      .map((n) => new Date(n * 86_400_000).toISOString().slice(0, 10));
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme' }), day, day, (text, first, second) => {
        fc.pre(!dueIn(text) && !text.includes('\n'));
        const once = edited(text, first);
        expect(dueIn(once)?.date).toBe(first);
        const twice = edited(once, second);
        expect(dueIn(twice)?.date).toBe(second);
        expect(dueEdits(twice, second)).toEqual([]);
        expect(edited(twice, null).trimEnd()).toBe(text.trimEnd());
      }),
    );
  });

  it('comes through markdown as it was written', () => {
    for (const line of [
      '- [ ] Order seeds 📅 2026-12-24',
      '- [ ] Order seeds [due:: 2026-12-24]',
      '- [ ] Order seeds (due:: 2026-12-24)',
    ]) {
      const written = serializeMarkdown(parseMarkdown(line)).trim();
      // The codec escapes a bracket that opens no link (`\\[due::`): the same text.
      expect(written.replace('\\[', '[')).toBe(line);
      expect(taskDue(tasksOf(written)[0]!)).toBe('2026-12-24');
    }
  });
});

describe('a date’s place in a line of runs and inline nodes', () => {
  const text = (value: string, code = false) => ({ text: value, size: value.length, code });
  const node = (label: string) => ({ text: label, size: 1 });

  it('counts an inline node as one place, whatever it reads as', () => {
    const line = [text('Call '), node('Harbour Museum'), text(' 📅 2026-12-01')];
    expect(placedDueEdits(line, '2026-12-24')).toEqual([
      { from: 10, to: 20, insert: '2026-12-24' },
    ]);
    expect(placedDueEdits(line, null)).toEqual([{ from: 6, to: 20, insert: '' }]);
  });

  it('puts a new date after a picture at the line’s end, and before a line break', () => {
    expect(placedDueEdits([text('See '), node('')], '2026-12-24')).toEqual([
      { from: 5, to: 5, insert: ' 📅 2026-12-24' },
    ]);
    expect(placedDueEdits([text('See '), node('\n'), text('more')], '2026-12-24')).toEqual([
      { from: 3, to: 3, insert: ' 📅 2026-12-24' },
    ]);
  });

  it('leaves a date in code alone, and replaces a journal link after the emoji', () => {
    expect(placedDueEdits([text('Read '), text('📅 2026-12-24', true)], '2026-12-25')).toEqual([
      { from: 18, to: 18, insert: ' 📅 2026-12-25' },
    ]);
    expect(placedDueEdits([text('Go 📅 '), node('2026-12-24')], '2026-12-25')).toEqual([
      { from: 6, to: 7, insert: '2026-12-25' },
    ]);
  });
});

describe('tasks by due date', () => {
  const days = dueDays(WED);

  it.each([
    [null, false, 'none'],
    ['2026-12-22', false, 'overdue'],
    ['2026-12-22', true, 'earlier'],
    ['2026-12-23', false, 'today'],
    ['2026-12-24', false, 'tomorrow'],
    ['2026-12-25', false, 'week'],
    ['2026-12-30', false, 'week'],
    ['2026-12-31', false, 'later'],
  ] as const)('%s (done: %s) is under %s', (due, checked, id) => {
    expect(dueSection(due, checked, days)).toBe(id);
  });

  it('puts the soonest first, keeps the order within a day, and leaves out empty headings', () => {
    const rows = [
      ['a', null],
      ['b', '2027-01-09'],
      ['c', '2026-12-21'],
      ['d', '2026-12-01'],
      ['e', '2026-12-21'],
      ['f', null],
    ] as const;
    const sections = byDue(rows, ([, due]) => ({ due, checked: false, days }));
    expect(sections.map(({ title, items }) => [title, items.map(([id]) => id).join('')])).toEqual([
      ['Overdue', 'dce'],
      ['Later', 'b'],
      ['No Due Date', 'af'],
    ]);
  });

  it('says a date by its distance from today, with the year when it is another', () => {
    expect(
      ['2026-12-23', '2026-12-24', '2026-12-22', '2026-12-28', '2027-01-04'].map((due) =>
        dueLabel(due, WED),
      ),
    ).toEqual(['Today', 'Tomorrow', 'Yesterday', 'Mon 28 Dec', 'Mon 4 Jan 2027']);
  });

  it('offers today, tomorrow and next Monday', () => {
    expect(dueChoices(WED).map(({ title, date, detail }) => `${title} ${date} ${detail}`)).toEqual([
      'Today 2026-12-23 Wed 23 Dec',
      'Tomorrow 2026-12-24 Thu 24 Dec',
      'Next Week 2026-12-28 Mon 28 Dec',
    ]);
    // On a Monday, next week is seven days on.
    expect(dueChoices(plainDate(2026, 12, 28))[2]!.date).toBe('2027-01-04');
  });
});

it('says a due date in a sentence', () => {
  const today = plainDate(2026, 12, 23);
  expect(dueSaid('2026-12-24', today)).toBe('tomorrow');
  expect(dueSaid('2026-12-22', today)).toBe('yesterday');
  expect(dueSaid('2026-12-25', today)).toBe('on Fri 25 Dec');
});
