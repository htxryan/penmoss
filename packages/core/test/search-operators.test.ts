import { describe, expect, it } from 'vitest';
import {
  looksLikeOperators,
  matchesCase,
  matchesOperators,
  operatorSnippet,
  parseSearch,
  sectionsOfBody,
  type OperatorTarget,
} from '../src/search';
import { MATCH_END, MATCH_START } from '../src/search/snippet';

const note: OperatorTarget = {
  title: 'Garden Plan',
  folderPath: 'Projects/Home',
  tags: ['garden', 'area/home'],
  properties: { status: 'In Review', rank: 3, aliases: ['Veg Patch', 'Allotment'], done: false },
  body: [
    'Garden Plan',
    'Seeds',
    'Order tomato seeds from Sam',
    'Beds',
    'Dig the Raised beds in March',
    'Café visit after',
  ].join('\n'),
  headings: 'Seeds\nBeds',
  tasks: [
    { text: 'Order tomato seeds from Sam', checked: false },
    { text: 'Dig the Raised beds in March', checked: true },
  ],
};

const passes = (query: string, target: OperatorTarget = note, matchCase = false) => {
  const parsed = parseSearch(query);
  return matchesOperators(parsed.operators, target, { matchCase });
};

describe('parseSearch', () => {
  it('leaves words, phrases, -words and title: for the index', () => {
    const parsed = parseSearch('garden "raised beds" -draft title:plan title:"big plan" gard*');
    expect(parsed.operators).toEqual([]);
    expect(parsed.words).toBe('garden "raised beds" -draft title:plan title:"big plan" gard*');
  });

  it('reads every operator, with its value and its -', () => {
    const parsed = parseSearch(
      'path:Projects file:"Garden Plan" tag:#area -tag:old [status] [status:"In Review"] line:(seeds sam) block:tomato section:(beds march) task:dig task-todo: task-done:(raised) /tom+ato/i match-case:Sam ignore-case:CAFE words',
    );
    expect(parsed.words).toBe('words');
    expect(parsed.operators).toEqual([
      { kind: 'path', value: 'Projects', negated: false },
      { kind: 'file', value: 'Garden Plan', negated: false },
      { kind: 'tag', value: 'area', negated: false },
      { kind: 'tag', value: 'old', negated: true },
      { kind: 'property', name: 'status', value: null, negated: false },
      { kind: 'property', name: 'status', value: 'In Review', negated: false },
      { kind: 'line', terms: ['seeds', 'sam'], negated: false },
      { kind: 'block', terms: ['tomato'], negated: false },
      { kind: 'section', terms: ['beds', 'march'], negated: false },
      { kind: 'task', terms: ['dig'], negated: false },
      { kind: 'task-todo', terms: [], negated: false },
      { kind: 'task-done', terms: ['raised'], negated: false },
      { kind: 'regex', source: 'tom+ato', flags: 'i', negated: false },
      { kind: 'match-case', value: 'Sam', negated: false },
      { kind: 'ignore-case', value: 'CAFE', negated: false },
    ]);
  });

  it('reads words that only leave notes out as operators, since the index finds nothing by them', () => {
    const parsed = parseSearch('tag:book -Dune -"Frank Herbert"');
    expect(parsed.words).toBe('');
    expect(parsed.operators).toEqual([
      { kind: 'tag', value: 'book', negated: false },
      { kind: 'ignore-case', value: 'Dune', negated: true },
      { kind: 'ignore-case', value: 'Frank Herbert', negated: true },
    ]);
    expect(passes('tag:garden -tomato')).toBe(false);
    expect(passes('tag:garden -Dune')).toBe(true);
    expect(passes('-GARDEN')).toBe(false);
    // With a word to find, -word stays the index's.
    expect(parseSearch('halls -Dune').words).toBe('halls -Dune');
  });

  it('reads curly quotes as the quotes they are, but in a regular expression', () => {
    for (const query of ['path:"Big Projects"', 'line:("a b" c)', '[status:"to do"]', '"a b" c']) {
      const curly = query.replace(/"([^"]*)"/g, '“$1”');
      expect(parseSearch(curly)).toEqual(parseSearch(query));
    }
    expect(parseSearch('/“ha”/').operators).toEqual([
      { kind: 'regex', source: '“ha”', flags: '', negated: false },
    ]);
  });

  it('keeps phrases inside a group together', () => {
    expect(parseSearch('line:("raised beds" march)').operators).toEqual([
      { kind: 'line', terms: ['raised beds', 'march'], negated: false },
    ]);
  });

  it('reports a regular expression that does not compile and searches the rest', () => {
    const parsed = parseSearch('/(oops/ garden');
    expect(parsed.operators).toEqual([]);
    expect(parsed.words).toBe('garden');
    expect(parsed.problems).toHaveLength(1);
    expect(parsed.problems[0]).toContain('/(oops/');
  });

  it('reads a path or a date with slashes as words', () => {
    expect(parseSearch('/usr/bin 12/25/2026').operators).toEqual([]);
    expect(parseSearch('/usr/bin 12/25/2026').words).toBe('/usr/bin 12/25/2026');
  });

  it('caps a long regular expression', () => {
    expect(parseSearch(`/${'a'.repeat(201)}/`).problems).toHaveLength(1);
  });

  it('tells operators by their shape as Kotlin does', () => {
    for (const query of [
      'path:x',
      'a -tag:y',
      '[status]',
      '[s:v]',
      '/re/',
      '/re/i x',
      'TASK-TODO:',
    ]) {
      expect(looksLikeOperators(query), query).toBe(true);
    }
    for (const query of ['garden', 'title:plan', '/usr/bin', 'a [ b', '12/25/2026', 'mypath:x']) {
      expect(looksLikeOperators(query), query).toBe(false);
    }
  });
});

describe('matchesOperators', () => {
  it('path: matches the folder path and title, ignoring case', () => {
    expect(passes('path:projects/home')).toBe(true);
    expect(passes('path:home/garden')).toBe(true);
    expect(passes('path:Areas')).toBe(false);
    expect(passes('-path:Areas')).toBe(true);
  });

  it('file: matches the title', () => {
    expect(passes('file:plan')).toBe(true);
    expect(passes('file:projects')).toBe(false);
  });

  it('tag: matches the tag and the tags nested under it', () => {
    expect(passes('tag:area')).toBe(true);
    expect(passes('tag:#Garden')).toBe(true);
    expect(passes('tag:are')).toBe(false);
  });

  it('[property] and [property:value]', () => {
    expect(passes('[status]')).toBe(true);
    expect(passes('[Status:review]')).toBe(true);
    expect(passes('[status:done]')).toBe(false);
    expect(passes('[rank:3]')).toBe(true);
    expect(passes('[aliases:allot]')).toBe(true);
    expect(passes('[done:false]')).toBe(true);
    expect(passes('[missing]')).toBe(false);
    expect(passes('-[missing]')).toBe(true);
  });

  it('line:, block: and section: need every term in one unit', () => {
    expect(passes('line:(tomato sam)')).toBe(true);
    expect(passes('line:(tomato march)')).toBe(false);
    expect(passes('block:(raised march)')).toBe(true);
    expect(passes('section:(raised march)')).toBe(true);
    expect(passes('section:(tomato march)')).toBe(false);
    expect(passes('line:("raised beds" march)')).toBe(true);
  });

  it('task:, task-todo: and task-done:', () => {
    expect(passes('task:dig')).toBe(true);
    expect(passes('task-todo:dig')).toBe(false);
    expect(passes('task-done:dig')).toBe(true);
    expect(passes('task-todo:')).toBe(true);
    expect(passes('task-todo:', { ...note, tasks: [{ text: 'x', checked: true }] })).toBe(false);
    expect(passes('task:', { ...note, tasks: [] })).toBe(false);
  });

  it('a regular expression reads the title and text', () => {
    expect(passes('/tom+ato/')).toBe(true);
    expect(passes('/^Garden P/')).toBe(true);
    expect(passes('/TOMATO/')).toBe(true);
    expect(passes('/TOMATO/', note, true)).toBe(false);
    expect(passes('-/zebra/')).toBe(true);
  });

  it('matches accents and case as written only with Match Case', () => {
    expect(passes('line:cafe')).toBe(true);
    expect(passes('line:raised')).toBe(true);
    expect(passes('line:raised', note, true)).toBe(false);
    expect(passes('match-case:Raised')).toBe(true);
    expect(passes('match-case:raised')).toBe(false);
    expect(passes('ignore-case:RAISED', note, true)).toBe(true);
  });

  it('every operator must pass', () => {
    expect(passes('path:projects tag:garden task-todo:')).toBe(true);
    expect(passes('path:projects tag:other')).toBe(false);
  });
});

describe('matchesCase', () => {
  it('checks each word and phrase as cased', () => {
    expect(matchesCase('Raised "Garden Plan"', note)).toBe(true);
    expect(matchesCase('raised', note)).toBe(false);
    expect(matchesCase('-zebra Sam', note)).toBe(true);
  });
});

describe('sectionsOfBody', () => {
  it('splits the text at its headings', () => {
    expect(sectionsOfBody(note.body, note.headings)).toEqual([
      'Garden Plan',
      'Seeds\nOrder tomato seeds from Sam',
      'Beds\nDig the Raised beds in March\nCafé visit after',
    ]);
  });
});

describe('operatorSnippet', () => {
  const mark = (text: string) => `${MATCH_START}${text}${MATCH_END}`;
  it('shows the line a line or task operator found, marked', () => {
    const { operators } = parseSearch('line:(tomato sam)');
    expect(operatorSnippet(operators, note)).toBe(
      `Order ${mark('tomato')} seeds from ${mark('Sam')}`,
    );
  });

  it('shows a task with its box', () => {
    const { operators } = parseSearch('task-done:raised');
    expect(operatorSnippet(operators, note)).toBe(`☑ Dig the ${mark('Raised')} beds in March`);
  });

  it('marks a regular expression’s match', () => {
    const { operators } = parseSearch('/beds? in/');
    expect(operatorSnippet(operators, note)).toBe(`Dig the Raised ${mark('beds in')} March`);
  });

  it('is null when nothing points at a line', () => {
    expect(operatorSnippet(parseSearch('tag:garden').operators, note)).toBeNull();
  });
});
