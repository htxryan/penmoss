import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../src/index.js';
import type { DocJson } from '../src/links.js';
import { extractTasks, findCheckboxSymbol, matchesTaskFilter } from '../src/tasks.js';

const jsonOf = (md: string): DocJson => parseMarkdown(md).doc.toJSON() as DocJson;

describe('findCheckboxSymbol', () => {
  it('detects standalone and stacked checkbox symbols', () => {
    expect(findCheckboxSymbol('☐ Buy milk')).toEqual({
      checked: false,
      from: 0,
      to: 1,
      after: 2,
    });
    expect(findCheckboxSymbol('☑ Shipped')).toEqual({
      checked: true,
      from: 0,
      to: 1,
      after: 2,
    });
    expect(findCheckboxSymbol('★ ☐ Urgent task')).toEqual({
      checked: false,
      from: 2,
      to: 3,
      after: 4,
    });
    expect(findCheckboxSymbol('☐')).toEqual({
      checked: false,
      from: 0,
      to: 1,
      after: 1,
    });
  });

  it('ignores non-leading or prose occurrences', () => {
    expect(findCheckboxSymbol('Buy ☐ milk')).toBeNull();
    expect(findCheckboxSymbol('Plain paragraph')).toBeNull();
    expect(findCheckboxSymbol('')).toBeNull();
  });
});

describe('extractTasks', () => {
  it('extracts GFM checklist items, nested items, and stacked checkbox symbols with headings', () => {
    const md = [
      '# Sprint Plan',
      '',
      '- [ ] Write tests',
      '  - [x] Unit tests',
      '- [x] Deploy worker',
      '',
      '## Follow-ups',
      '',
      '1. ☐ ★ Call the bank',
      '2. ☑ Email accountant',
      '',
      '```markdown',
      '- [ ] Ignored in code block',
      '☐ Also ignored',
      '```',
    ].join('\n');

    expect(extractTasks(jsonOf(md))).toEqual([
      { index: 0, kind: 'taskItem', checked: false, text: 'Write tests', heading: 'Sprint Plan' },
      { index: 1, kind: 'taskItem', checked: true, text: 'Unit tests', heading: 'Sprint Plan' },
      { index: 2, kind: 'taskItem', checked: true, text: 'Deploy worker', heading: 'Sprint Plan' },
      { index: 3, kind: 'symbol', checked: false, text: '★ Call the bank', heading: 'Follow-ups' },
      { index: 4, kind: 'symbol', checked: true, text: 'Email accountant', heading: 'Follow-ups' },
    ]);
  });

  it('strips leading symbols from heading context', () => {
    const md = '## ★ Ideas\n\n- [ ] Prototype tasks view';
    expect(extractTasks(jsonOf(md))).toEqual([
      {
        index: 0,
        kind: 'taskItem',
        checked: false,
        text: 'Prototype tasks view',
        heading: 'Ideas',
      },
    ]);
  });
});

describe('matchesTaskFilter', () => {
  it('filters by status and query across text, heading and note title', () => {
    const open = { checked: false, text: 'Call bank', heading: 'Finance', noteTitle: 'Errands' };
    const done = { checked: true, text: 'Pay rent', heading: 'Finance', noteTitle: 'Errands' };

    expect(matchesTaskFilter(open, { status: 'open' })).toBe(true);
    expect(matchesTaskFilter(done, { status: 'open' })).toBe(false);
    expect(matchesTaskFilter(done, { status: 'completed' })).toBe(true);
    expect(matchesTaskFilter(open, { status: 'all', query: 'bank' })).toBe(true);
    expect(matchesTaskFilter(open, { status: 'all', query: 'errands' })).toBe(true);
    expect(matchesTaskFilter(open, { status: 'all', query: 'finance' })).toBe(true);
    expect(matchesTaskFilter(open, { status: 'all', query: 'missing' })).toBe(false);
  });
});
