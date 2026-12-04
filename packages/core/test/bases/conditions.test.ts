import { describe, expect, it } from 'vitest';
import {
  type BaseFile,
  type FilterCondition,
  type FilterGroup,
  addColumnCondition,
  clearColumn,
  columnConditions,
  conditionCount,
  conditionExpression,
  conditionKind,
  filterOfTree,
  filterTree,
  itemFromExpression,
  newCondition,
  pinnedByFilters,
  propertyRef,
  queryBase,
  treeExpression,
} from '../../src/bases';

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();

function note(name: string, properties: BaseFile['properties'], over: Partial<BaseFile> = {}) {
  const folder = over.folder ?? 'Reading';
  return {
    id: name,
    name: `${name}.md`,
    path: `${folder}/${name}.md`,
    folder,
    ext: 'md',
    size: 10,
    ctime: day(2026, 1, 1),
    mtime: day(2026, 6, 1),
    tags: ['books'],
    links: [],
    properties,
    propertyTypes: { finished: 'date', rating: 'number', read: 'checkbox' },
    ...over,
  } satisfies BaseFile;
}

const FILES: BaseFile[] = [
  note('Dune', { status: 'Reading', rating: 5, genres: ['Fiction', 'Climate'], read: false }),
  note('Piranesi', {
    status: 'Finished',
    rating: 4,
    finished: '2026-10-02',
    genres: ['Fiction'],
    read: true,
    'my note': 'kept',
  }),
  note('Middlemarch', { status: 'Abandoned', rating: 2, finished: '2025-03-01' }),
  note('Shopping', { status: 'To Read' }, { folder: 'Lists', tags: [] }),
];

const cond = (property: string, op: FilterCondition['op'], value: FilterCondition['value']) =>
  ({ kind: 'condition', property, op, value }) as const;

/** The notes a condition matches, run through the query engine. */
function matching(condition: FilterCondition): string[] {
  const result = queryBase({
    base: {
      filters: { and: [conditionExpression(condition)] },
      formulas: {},
      properties: {},
      summaries: {},
      views: [{ id: 'v', type: 'table', name: 'T' }],
    },
    files: FILES,
  })!;
  expect(result.problems).toEqual([]);
  return result.rows.map((row) => row.file.id).sort();
}

describe('conditions as expressions', () => {
  it('names properties as an expression does', () => {
    expect(propertyRef('status')).toBe('status');
    expect(propertyRef('note.status')).toBe('status');
    expect(propertyRef('my note')).toBe('note["my note"]');
    expect(propertyRef('file')).toBe('note["file"]');
    expect(propertyRef('formula.age')).toBe('formula.age');
    expect(propertyRef('formula.my age')).toBe('formula["my age"]');
    expect(propertyRef('file.ctime')).toBe('file.ctime');
  });

  const cases: [FilterCondition, string, string[]][] = [
    [cond('status', 'is', 'Reading'), 'status == "Reading"', ['Dune']],
    [
      cond('status', 'isNot', 'Reading'),
      'status != "Reading"',
      ['Middlemarch', 'Piranesi', 'Shopping'],
    ],
    [cond('status', 'contains', 'Read'), 'status.contains("Read")', ['Dune', 'Shopping']],
    [
      cond('status', 'notContains', 'Read'),
      '!status.contains("Read")',
      ['Middlemarch', 'Piranesi'],
    ],
    [cond('finished', 'isEmpty', null), 'finished.isEmpty()', ['Dune', 'Shopping']],
    [cond('finished', 'isNotEmpty', null), '!finished.isEmpty()', ['Middlemarch', 'Piranesi']],
    [cond('rating', 'atLeast', 4), 'rating >= 4', ['Dune', 'Piranesi']],
    [cond('rating', 'atMost', 4), 'rating <= 4', ['Middlemarch', 'Piranesi']],
    [cond('rating', 'is', 5), 'rating == 5', ['Dune']],
    [cond('finished', 'on', '2026-10-02'), 'finished.date() == date("2026-10-02")', ['Piranesi']],
    [
      cond('finished', 'before', '2026-01-01'),
      'finished.date() < date("2026-01-01")',
      ['Middlemarch'],
    ],
    [cond('finished', 'after', '2026-01-01'), 'finished.date() > date("2026-01-01")', ['Piranesi']],
    [cond('read', 'checked', null), 'read == true', ['Piranesi']],
    [cond('read', 'unchecked', null), 'read != true', ['Dune', 'Middlemarch', 'Shopping']],
    [
      cond('genres', 'hasAny', ['Climate', 'Nature']),
      'genres.containsAny("Climate", "Nature")',
      ['Dune'],
    ],
    [
      cond('genres', 'hasAll', ['Fiction', 'Climate']),
      'genres.containsAll("Fiction", "Climate")',
      ['Dune'],
    ],
    [
      cond('genres', 'hasNone', ['Climate']),
      '!genres.containsAny("Climate")',
      ['Middlemarch', 'Piranesi', 'Shopping'],
    ],
    [
      cond('file.tags', 'hasTag', '#books'),
      'file.hasTag("books")',
      ['Dune', 'Middlemarch', 'Piranesi'],
    ],
    [cond('file.tags', 'notHasTag', 'books'), '!file.hasTag("books")', ['Shopping']],
    [cond('file.folder', 'inFolder', 'Lists'), 'file.inFolder("Lists")', ['Shopping']],
    [
      cond('file.folder', 'notInFolder', 'Lists'),
      '!file.inFolder("Lists")',
      ['Dune', 'Middlemarch', 'Piranesi'],
    ],
    [
      cond('file.ctime', 'before', '2026-02-01'),
      'file.ctime.date() < date("2026-02-01")',
      ['Dune', 'Middlemarch', 'Piranesi', 'Shopping'],
    ],
    [cond('my note', 'is', 'kept'), 'note["my note"] == "kept"', ['Piranesi']],
  ];

  it.each(cases)('writes %o as an expression that filters', (condition, text, ids) => {
    expect(conditionExpression(condition)).toBe(text);
    expect(matching(condition)).toEqual(ids);
  });

  it.each(cases)('reads %o back from its expression', (condition, text) => {
    const back = itemFromExpression(text);
    const expected = condition.op === 'hasTag' ? { ...condition, value: 'books' } : condition;
    expect(back).toEqual(expected);
  });

  it('reads the forms Obsidian writes too', () => {
    expect(itemFromExpression('note.status=="Reading"')).toEqual(cond('status', 'is', 'Reading'));
    expect(itemFromExpression("note['my note'] != 'x'")).toEqual(cond('my note', 'isNot', 'x'));
    expect(itemFromExpression('rating >= -1')).toEqual(cond('rating', 'atLeast', -1));
    // A new Has Any Of, its values still to pick, stays a condition.
    expect(itemFromExpression('genres.containsAny()')).toEqual(cond('genres', 'hasAny', []));
  });

  it('keeps an expression it cannot show as a formula row', () => {
    for (const text of ['rating * 2 > 6', 'file.name.startsWith("D")', 'status ==', 'true']) {
      expect(itemFromExpression(text)).toEqual({ kind: 'formula', text });
    }
  });
});

describe('filters as trees', () => {
  const filter = {
    and: ['file.inFolder("Reading")', { not: ['status == "Abandoned"'] }, 'rating * 2 > 6'],
  };

  it('reads a filter as a tree and writes it back', () => {
    const tree = filterTree(filter);
    expect(tree.mode).toBe('all');
    expect(tree.items).toEqual([
      cond('file.folder', 'inFolder', 'Reading'),
      { kind: 'group', mode: 'none', items: [cond('status', 'is', 'Abandoned')] },
      { kind: 'formula', text: 'rating * 2 > 6' },
    ]);
    expect(filterOfTree(tree)).toEqual(filter);
    expect(conditionCount(tree)).toBe(3);
    expect(treeExpression(tree)).toBe(
      'file.inFolder("Reading") && (!(status == "Abandoned")) && (rating * 2 > 6)',
    );
  });

  it('starts empty, and an empty tree asks nothing', () => {
    expect(filterTree(undefined)).toEqual({ kind: 'group', mode: 'all', items: [] });
    expect(filterTree('')).toEqual({ kind: 'group', mode: 'all', items: [] });
    expect(filterTree({ or: ['a == 1'] }).mode).toBe('any');
    expect(filterTree('a == 1').items).toEqual([cond('a', 'is', 1)]);
    expect(filterOfTree({ kind: 'group', mode: 'any', items: [] })).toBeUndefined();
  });

  it('gives each kind of property its operators', () => {
    expect(conditionKind('status', 'select')).toBe('select');
    expect(conditionKind('genres', 'multiselect')).toBe('list');
    expect(conditionKind('file.tags', undefined)).toBe('tags');
    expect(conditionKind('file.folder', undefined)).toBe('folder');
    expect(conditionKind('file.mtime', undefined)).toBe('date');
    expect(conditionKind('rating', 'number')).toBe('number');
    expect(conditionKind('author', undefined)).toBe('text');
    expect(newCondition('genres', 'list')).toEqual(cond('genres', 'hasAny', []));
    expect(newCondition('read', 'checkbox')).toEqual(cond('read', 'checked', null));
  });
});

describe('header filters', () => {
  const tree: FilterGroup = filterTree({
    and: ['status == "Reading"', 'note.status != "Finished"', 'rating >= 3'],
  });

  it("finds a column's conditions among the view's", () => {
    expect(columnConditions(tree, 'status')).toEqual([0, 1]);
    expect(columnConditions(tree, 'note.status')).toEqual([0, 1]);
    expect(columnConditions(tree, 'rating')).toEqual([2]);
    expect(columnConditions(filterTree({ or: ['status == "x"'] }), 'status')).toEqual([]);
  });

  it('adds and clears them as conditions of the view filter', () => {
    const added = addColumnCondition(tree, cond('author', 'contains', 'Le'));
    expect(columnConditions(added, 'author')).toEqual([3]);
    expect(columnConditions(clearColumn(added, 'status'), 'status')).toEqual([]);
    const any = filterTree({ or: ['a == 1', 'b == 2'] });
    const wrapped = addColumnCondition(any, cond('c', 'is', 3));
    expect(filterOfTree(wrapped)).toEqual({ and: [{ or: ['a == 1', 'b == 2'] }, 'c == 3'] });
  });
});

describe('what New Note fills in', () => {
  it("sets what the filters' All groups pin, and their folder", () => {
    const pinned = pinnedByFilters([
      { and: ['file.inFolder("Reading/")', { not: ['status == "Abandoned"'] }] },
      { and: ['status == "To Read"', 'read == true', 'genres.containsAll("A", "B")', 'x > 2'] },
    ]);
    expect(pinned).toEqual({
      folder: 'Reading',
      properties: { status: 'To Read', read: true, genres: ['A', 'B'] },
    });
    expect(pinnedByFilters([{ or: ['status == "x"'] }, undefined])).toEqual({
      folder: null,
      properties: {},
    });
    const proto = pinnedByFilters(['note["__proto__"] == "x"']);
    expect(Object.keys(proto.properties)).toEqual(['__proto__']);
  });
});
