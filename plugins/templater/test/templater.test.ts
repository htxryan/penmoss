import { plainDate } from '@penmoss/core/periodic';
import type { TemplateClock } from '@penmoss/core/templates';
import { describe, expect, it } from 'vitest';
import {
  CURSOR_MARK,
  fillTemplater,
  folderTemplate,
  questionsIn,
  shiftDate,
} from '../src/templater';

const clock: TemplateClock = { date: plainDate(2026, 1, 31), hour: 9, minute: 5, second: 0 };

describe('Templater (PEN-363)', () => {
  it('puts the cursor mark at the first {{cursor}} and drops the rest', () => {
    expect(fillTemplater('A {{cursor}} B {{ cursor }}', clock)).toBe(`A ${CURSOR_MARK} B `);
  });

  it('asks each prompt once, with its default, and fills the answers in', () => {
    const text = 'Who: {{prompt:Attendee|Sam}}\n{{prompt:Topic}} / {{prompt:Attendee}}';
    expect(questionsIn(text)).toEqual([
      { name: 'Attendee', label: 'Attendee', value: 'Sam' },
      { name: 'Topic', label: 'Topic', value: '' },
    ]);
    expect(fillTemplater(text, clock, { Attendee: 'Ana', Topic: 'Sync' })).toBe(
      'Who: Ana\nSync / Ana',
    );
    expect(fillTemplater(text, clock, {})).toBe('Who: Sam\n / ');
  });

  it('counts days from today, keeping a month’s end in range', () => {
    expect(fillTemplater('{{date+7d}} {{date-1w:dddd}} {{tomorrow}} {{yesterday:D MMMM}}', clock)).toBe(
      '2026-02-07 Saturday 2026-02-01 30 January',
    );
    expect(fillTemplater('{{date+1M}} {{date-1y:YYYY}}', clock)).toBe('2026-02-28 2025');
    expect(shiftDate(plainDate(2024, 2, 29), 1, 'y').toString()).toBe('2025-02-28');
  });

  it('leaves core’s placeholders and unknown ones as they are', () => {
    expect(fillTemplater('{{date}} {{date:YYYY}} {{title}} {{nope}}', clock)).toBe(
      '{{date}} {{date:YYYY}} {{title}} {{nope}}',
    );
  });

  it('chooses the nearest folder’s template', () => {
    const candidates = [
      { id: 'work', title: 'Work Note', properties: { 'Template Folder': 'Work' } },
      { id: 'meet', title: 'Meeting', properties: { 'template folder': ['Work/Meetings'] } },
      { id: 'none', title: 'Plain', properties: {} },
    ];
    expect(folderTemplate('Work/Meetings/2026', candidates)).toBe('meet');
    expect(folderTemplate('work/Projects', candidates)).toBe('work');
    expect(folderTemplate('Workshop', candidates)).toBeNull();
    expect(folderTemplate('Home', candidates)).toBeNull();
  });
});
