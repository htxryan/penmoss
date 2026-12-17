import { describe, expect, it } from 'vitest';
import { fillTemplate, plainDate } from '../src/periodic';
import {
  clockIn,
  filterTemplates,
  fillNoteTemplate,
  findTemplate,
  formatMoment,
  newNoteTitle,
  sortTemplates,
  type TemplateClock,
} from '../src/templates';

const clock: TemplateClock = { date: plainDate(2026, 12, 17), hour: 15, minute: 4, second: 9 };
const context = { clock, title: 'Sync Design' };

describe('formatMoment', () => {
  it('writes moment tokens as Obsidian does', () => {
    expect(formatMoment('YYYY-MM-DD', clock)).toBe('2026-12-17');
    expect(formatMoment('dddd D MMMM YYYY', clock)).toBe('Thursday 17 December 2026');
    expect(formatMoment('ddd, MMM Do', clock)).toBe('Thu, Dec 17th');
    expect(formatMoment('h:mm A', clock)).toBe('3:04 PM');
    expect(formatMoment('HH:mm:ss', clock)).toBe('15:04:09');
    expect(formatMoment('GGGG-[W]WW', clock)).toBe('2026-W51');
    expect(formatMoment('YY/M/D', clock)).toBe('26/12/17');
  });

  it('keeps bracketed text and writes midnight and noon on a 12-hour clock', () => {
    expect(formatMoment('[Today is] dddd', clock)).toBe('Today is Thursday');
    expect(formatMoment('h a', { ...clock, hour: 0 })).toBe('12 am');
    expect(formatMoment('h a', { ...clock, hour: 12 })).toBe('12 pm');
  });

  it('gives ordinals their suffixes', () => {
    const on = (day: number) => formatMoment('Do', { ...clock, date: plainDate(2026, 12, day) });
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(on)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '31st',
    ]);
  });
});

describe('fillNoteTemplate', () => {
  it('fills title, date, time and their formats', () => {
    expect(
      fillNoteTemplate('# {{title}}\n{{date}} {{time}} · {{date:dddd}} {{ time:h A }}', context),
    ).toBe('# Sync Design\n2026-12-17 15:04 · Thursday 3 PM');
  });

  it('fills the Daily Notes placeholders from the date', () => {
    expect(fillNoteTemplate('{{longDate}}|{{weekday}}|{{week}}|{{year}}|{{month}}', context)).toBe(
      'Thursday 17 December 2026|Thursday|2026-W51|2026|12',
    );
  });

  it('leaves unknown placeholders and the Templater plugin’s own as typed', () => {
    const text = '{{cursor}} {{prompt:Who}} {{date+7d}} {{tomorrow}} {{title:x}} {{ nope }}';
    expect(fillNoteTemplate(text, context)).toBe(text);
  });

  it('leaves the journal’s deterministic filler alone (A4)', () => {
    expect(fillTemplate('{{date}} {{time}}', 'daily', '2026-12-17')).toBe('2026-12-17 {{time}}');
  });
});

describe('newNoteTitle', () => {
  it('fills a title with placeholders and leaves a plain one empty', () => {
    expect(newNoteTitle('Meeting {{date}}', context)).toBe('Meeting 2026-12-17');
    expect(newNoteTitle('Meeting', context)).toBe('');
    expect(newNoteTitle('{{title}}', context)).toBe('');
  });
});

describe('the template list', () => {
  const templates = [
    { id: 'b', title: 'Weekly Review', folder: 'Work' },
    { id: 'a', title: 'meeting', folder: '' },
    { id: 'c', title: 'Bug Report', folder: '' },
    { id: 'd', title: 'Bug Report', folder: 'Work' },
  ];

  it('sorts the top folder first, then by folder and title', () => {
    expect(sortTemplates(templates).map((t) => t.id)).toEqual(['c', 'a', 'd', 'b']);
  });

  it('filters by every word in the title or folder', () => {
    expect(filterTemplates(templates, 'work bug').map((t) => t.id)).toEqual(['d']);
    expect(filterTemplates(templates, '  ')).toHaveLength(4);
  });

  it('finds a template by id or by a title only one has', () => {
    expect(findTemplate(templates, 'b')?.title).toBe('Weekly Review');
    expect(findTemplate(templates, 'MEETING')?.id).toBe('a');
    expect(findTemplate(templates, 'Bug Report')).toBeNull();
    expect(findTemplate(templates, 'Nothing')).toBeNull();
  });
});

describe('clockIn', () => {
  it('reads the date and time in the time zone', () => {
    const at = new Date('2026-12-18T02:30:15Z');
    const chicago = clockIn('America/Chicago', at);
    expect(chicago.date.toString()).toBe('2026-12-17');
    expect([chicago.hour, chicago.minute, chicago.second]).toEqual([20, 30, 15]);
    expect(clockIn('Europe/London', at).date.toString()).toBe('2026-12-18');
  });
});
