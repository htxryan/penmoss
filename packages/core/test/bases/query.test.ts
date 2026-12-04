import { describe, expect, it } from 'vitest';
import type { BaseDefinition, BaseView } from '../../src/bases/definition';
import {
  type BaseFile,
  builtInSummary,
  canonicalProperty,
  date,
  duration,
  propertyLabel,
  queryBase,
  queryJson,
} from '../../src/bases';

const NOW = new Date(2026, 11, 3, 9, 30).getTime();
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();

function book(
  name: string,
  properties: BaseFile['properties'],
  over: Partial<BaseFile> = {},
): BaseFile {
  const folder = over.folder ?? 'Reading';
  return {
    id: name.toLowerCase().replace(/\W+/g, '-'),
    name: `${name}.md`,
    path: folder ? `${folder}/${name}.md` : `${name}.md`,
    folder,
    ext: 'md',
    size: 100,
    ctime: day(2026, 1, 1),
    mtime: day(2026, 11, 1),
    tags: ['books'],
    links: [],
    properties,
    propertyTypes: { finished: 'date' },
    ...over,
  };
}

/** The plan's Reading notebook. */
const FILES: BaseFile[] = [
  book('Dune', {
    status: 'Reading',
    rating: 5,
    author: '[[Frank Herbert]]',
    genres: ['Fiction', 'Climate'],
  }),
  book('Piranesi', {
    status: 'Finished',
    rating: 4,
    author: '[[Susanna Clarke]]',
    finished: '2026-10-02',
    genres: ['Fiction'],
  }),
  book('The Overstory', {
    status: 'Finished',
    rating: 3,
    finished: '2026-06-15',
    genres: ['Climate'],
  }),
  book('Braiding Sweetgrass', { status: 'To Read', genres: ['Nature'] }),
  book('Middlemarch', { status: 'Abandoned', rating: 2 }),
  book('Untitled Draft', {}),
  book('Shopping', { status: 'To Read' }, { folder: 'Lists', tags: [] }),
  book(
    'Frank Herbert',
    { born: 1920 },
    { folder: 'People', tags: ['people'], links: ['Reading/Dune.md'] },
  ),
];

type Over = { [K in keyof BaseDefinition]?: BaseDefinition[K] | undefined };

function reading(views: BaseView[], over: Over = {}): BaseDefinition {
  const base = {
    filters: {
      and: ['file.inFolder("Reading")', 'file.hasTag("books")', { not: ['status == "Abandoned"'] }],
    },
    formulas: { recommend: 'if(rating >= 4, "Recommend", "")', stars: '"★".repeat(rating)' },
    properties: {
      'formula.recommend': { displayName: 'Recommend' },
      status: { displayName: 'State' },
    },
    summaries: {},
    views,
    ...over,
  };
  return Object.fromEntries(
    Object.entries(base).filter(([, v]) => v !== undefined),
  ) as unknown as BaseDefinition;
}

const table = (over: Partial<BaseView> = {}): BaseView => ({
  id: 'v1',
  type: 'table',
  name: 'All Books',
  order: ['file.name', 'status', 'rating', 'formula.recommend'],
  ...over,
});

const names = (rows: readonly { file: BaseFile }[]) =>
  rows.map((r) => r.file.name.replace('.md', ''));

describe('the query engine', () => {
  it('filters by the base and the view, joined with And, with groups', () => {
    const all = queryBase({ base: reading([table()]), files: FILES, now: NOW })!;
    expect(names(all.rows)).toEqual([
      'Braiding Sweetgrass',
      'Dune',
      'Piranesi',
      'The Overstory',
      'Untitled Draft',
    ]);
    const toRead = queryBase({
      base: reading([
        table(),
        table({ id: 'v2', name: 'To Read', filters: { and: ['status == "To Read"'] } }),
      ]),
      view: 'To Read',
      files: FILES,
      now: NOW,
    })!;
    expect(names(toRead.rows)).toEqual(['Braiding Sweetgrass']);
    const any = queryBase({
      base: reading([table({ filters: { or: ['rating >= 5', 'genres.contains("Nature")'] } })]),
      files: FILES,
      now: NOW,
    })!;
    expect(names(any.rows)).toEqual(['Braiding Sweetgrass', 'Dune']);
  });

  it('shows every note with no filter, and an empty filter object as none', () => {
    expect(
      queryBase({ base: reading([table()], { filters: undefined }), files: FILES })!.total,
    ).toBe(8);
    expect(
      queryBase({ base: reading([table()], { filters: {} as never }), files: FILES })!.total,
    ).toBe(8);
  });

  it('gives each column its value and its name', () => {
    const result = queryBase({ base: reading([table()]), files: FILES, now: NOW })!;
    expect(result.columns).toEqual([
      { id: 'file.name', label: 'Name' },
      { id: 'status', label: 'State' },
      { id: 'rating', label: 'rating' },
      { id: 'formula.recommend', label: 'Recommend' },
    ]);
    const dune = result.rows.find((r) => r.id === 'dune')!;
    expect(dune.values).toEqual({
      'file.name': 'Dune.md',
      status: 'Reading',
      rating: 5,
      'formula.recommend': 'Recommend',
    });
  });

  it('sorts by several properties in order, empty values last either way', () => {
    const byRating = queryBase({
      base: reading([table({ sort: [{ property: 'rating', direction: 'DESC' }] })]),
      files: FILES,
    })!;
    expect(names(byRating.rows)).toEqual([
      'Dune',
      'Piranesi',
      'The Overstory',
      'Braiding Sweetgrass',
      'Untitled Draft',
    ]);
    const asc = queryBase({
      base: reading([table({ sort: [{ property: 'note.rating', direction: 'ASC' }] })]),
      files: FILES,
    })!;
    expect(names(asc.rows)).toEqual([
      'The Overstory',
      'Piranesi',
      'Dune',
      'Braiding Sweetgrass',
      'Untitled Draft',
    ]);
    const two = queryBase({
      base: reading([
        table({
          sort: [
            { property: 'status', direction: 'ASC' },
            { property: 'formula.stars', direction: 'DESC' },
          ],
        }),
      ]),
      files: FILES,
    })!;
    expect(names(two.rows)).toEqual([
      'Piranesi',
      'The Overstory',
      'Dune',
      'Braiding Sweetgrass',
      'Untitled Draft',
    ]);
  });

  it('cuts to the limit after sorting, and says how many matched', () => {
    const result = queryBase({
      base: reading([table({ sort: [{ property: 'rating', direction: 'DESC' }], limit: 2 })]),
      files: FILES,
    })!;
    expect(names(result.rows)).toEqual(['Dune', 'Piranesi']);
    expect(result.total).toBe(5);
  });

  it('groups by a property, in its direction, the notes with none last', () => {
    const result = queryBase({
      base: reading([table({ groupBy: { property: 'status', direction: 'ASC' } })]),
      files: FILES,
    })!;
    expect(result.groups!.map((g) => [g.label, names(g.rows)])).toEqual([
      ['Finished', ['Piranesi', 'The Overstory']],
      ['Reading', ['Dune']],
      ['To Read', ['Braiding Sweetgrass']],
      ['', ['Untitled Draft']],
    ]);
    const desc = queryBase({
      base: reading([table({ groupBy: { property: 'status', direction: 'DESC' } })]),
      files: FILES,
    })!;
    expect(desc.groups!.map((g) => g.label)).toEqual(['To Read', 'Reading', 'Finished', '']);
  });

  it('shows only the groups its group order lists, in that order, an empty one too', () => {
    const result = queryBase({
      base: reading([
        table({
          type: 'kanban',
          groupBy: { property: 'status', direction: 'ASC' },
          groupOrder: ['To Read', 'Reading', 'On Hold', null],
        }),
      ]),
      files: FILES,
    })!;
    expect(result.groups!.map((g) => [g.key, names(g.rows)])).toEqual([
      ['To Read', ['Braiding Sweetgrass']],
      ['Reading', ['Dune']],
      ['On Hold', []],
      [null, ['Untitled Draft']],
    ]);
    const none = queryBase({
      base: reading([table({ groupBy: { property: 'status', direction: 'ASC' }, groupOrder: [] })]),
      files: FILES,
    })!;
    expect(none.groups).toEqual([]);
  });

  it("sorts and groups a Select by its options' order", () => {
    const options = { status: ['To Read', 'Reading', 'Finished'] };
    const sorted = queryBase({
      base: reading([table({ sort: [{ property: 'status', direction: 'ASC' }] })]),
      files: FILES,
      now: NOW,
      options,
    })!;
    expect(sorted.rows.map((r) => r.values['status'])).toEqual([
      'To Read',
      'Reading',
      'Finished',
      'Finished',
      null,
    ]);
    const desc = queryBase({
      base: reading([table({ groupBy: { property: 'status', direction: 'DESC' } })]),
      files: FILES,
      now: NOW,
      options,
    })!;
    expect(desc.groups!.map((g) => g.label)).toEqual(['Finished', 'Reading', 'To Read', '']);
  });

  it('groups by a link, a formula and a file fact', () => {
    const byAuthor = queryBase({
      base: reading([table({ groupBy: { property: 'author', direction: 'ASC' } })]),
      files: FILES,
    })!;
    expect(byAuthor.groups!.map((g) => g.label)).toEqual(['Frank Herbert', 'Susanna Clarke', '']);
    const byFormula = queryBase({
      base: reading([table({ groupBy: { property: 'formula.recommend', direction: 'ASC' } })]),
      files: FILES,
    })!;
    expect(byFormula.groups!.map((g) => [g.label, g.rows.length])).toEqual([
      ['Recommend', 2],
      ['', 3],
    ]);
    const byFolder = queryBase({
      base: reading([table({ groupBy: { property: 'file.folder', direction: 'ASC' } })], {
        filters: undefined,
      }),
      files: FILES,
    })!;
    expect(byFolder.groups!.map((g) => g.label)).toEqual(['Lists', 'People', 'Reading']);
  });

  it('summarises columns over the rows shown and over each group', () => {
    const result = queryBase({
      base: reading([
        table({
          groupBy: { property: 'status', direction: 'ASC' },
          summaries: {
            rating: 'Average',
            finished: 'Latest',
            status: 'Unique',
            'formula.recommend': 'Filled',
          },
        }),
      ]),
      files: FILES,
    })!;
    expect(result.summaries['rating']).toEqual({ name: 'Average', value: 4 });
    expect(result.summaries['finished']).toEqual({
      name: 'Latest',
      value: date(day(2026, 10, 2), false),
    });
    expect(result.summaries['status']!.value).toBe(3);
    expect(result.summaries['formula.recommend']!.value).toBe(2);
    expect(result.groups![0]!.summaries['rating']!.value).toBe(3.5);
  });

  it('runs the base’s own summaries over values, before a built-in of the same name', () => {
    const result = queryBase({
      base: reading([table({ summaries: { rating: 'customAverage', status: 'Filled' } })], {
        summaries: { customAverage: 'values.mean().round(3)', Filled: '"mine"' },
      }),
      files: FILES,
    })!;
    expect(result.summaries['rating']!.value).toBe(4);
    expect(result.summaries['status']!.value).toBe('mine');
  });

  it('has every built-in summary', () => {
    const ns = [3, 1, 4, 1, 5, null, 'x'];
    expect(builtInSummary('Average', ns)).toBe(2.8);
    expect(builtInSummary('Min', ns)).toBe(1);
    expect(builtInSummary('Max', ns)).toBe(5);
    expect(builtInSummary('Sum', ns)).toBe(14);
    expect(builtInSummary('Range', ns)).toBe(4);
    expect(builtInSummary('Median', ns)).toBe(3);
    expect(builtInSummary('Median', [1, 2, 3, 4])).toBe(2.5);
    expect(builtInSummary('Stddev', [2, 4, 4, 4, 5, 5, 7, 9])).toBe(2);
    const ds = [date(day(2026, 1, 1), false), '2026-03-01', date(day(2025, 12, 25), false)];
    expect(builtInSummary('Earliest', ds)).toEqual(date(day(2025, 12, 25), false));
    expect(builtInSummary('Latest', ds)).toEqual(date(day(2026, 3, 1), false));
    expect(builtInSummary('Range', ds)).toEqual(duration(0, 66 * 86_400_000));
    expect(builtInSummary('Checked', [true, false, null, true])).toBe(2);
    expect(builtInSummary('Unchecked', [true, false, null, true])).toBe(2);
    expect(builtInSummary('Empty', [null, '', [], 'a', 0])).toBe(3);
    expect(builtInSummary('Filled', [null, '', [], 'a', 0])).toBe(2);
    expect(builtInSummary('Unique', ['a', 'b', 'a', null, ''])).toBe(2);
    expect(builtInSummary('Average', [])).toBeNull();
    expect(builtInSummary('Sum', [])).toBe(0);
  });

  it('never throws: a bad filter matches nothing, a bad formula marks its cells, each problem said once', () => {
    const result = queryBase({
      base: reading(
        [
          table({
            order: ['file.name', 'formula.stars', 'formula.broken'],
            summaries: { rating: 'Nope' },
          }),
        ],
        {
          filters: 'status ==',
          formulas: { stars: '"★".repeat(rating)', broken: 'rating.nope()' },
        },
      ),
      files: FILES,
    })!;
    expect(result.rows).toEqual([]);
    expect(result.problems.map((p) => [p.where, p.text])).toEqual([
      ['filter', 'status =='],
      ['summary', 'Nope'],
    ]);
    const cells = queryBase({
      base: reading([table({ order: ['file.name', 'formula.stars', 'formula.broken'] })], {
        formulas: { stars: '"★".repeat(rating)', broken: 'rating.nope()' },
      }),
      files: FILES,
    })!;
    const dune = cells.rows.find((r) => r.id === 'dune')!;
    expect(dune.values['formula.stars']).toBe('★★★★★');
    expect(dune.errors).toEqual({ 'formula.broken': 'A number has no function called “nope”.' });
    expect(
      cells.problems.filter((p) => p.where === 'formula').map((p) => [p.name, p.message]),
    ).toEqual([
      ['stars', 'repeat() needs a number here, not empty.'],
      ['broken', 'A number has no function called “nope”.'],
    ]);
    expect(queryBase({ base: reading([]), files: FILES })).toBeNull();
  });

  it('knows this, resolves links among the notes, and picks a view by name or id', () => {
    const herbert = FILES.find((f) => f.id === 'frank-herbert')!;
    const result = queryBase({
      base: reading([table({ id: 'by-author', name: 'By Author', filters: 'author == this' })], {
        filters: undefined,
      }),
      view: 'by-author',
      files: FILES,
      this: herbert,
    })!;
    expect(names(result.rows)).toEqual(['Dune']);
    const linked = queryBase({
      base: reading([table({ filters: 'author.asFile().born == 1920' })], { filters: undefined }),
      files: FILES,
    })!;
    expect(names(linked.rows)).toEqual(['Dune']);
    const backlinked = queryBase({
      base: reading([table({ filters: 'file.hasLink(this)' })], { filters: undefined }),
      files: FILES,
      this: FILES[0]!,
    })!;
    expect(names(backlinked.rows)).toEqual(['Frank Herbert']);
  });

  it('names properties', () => {
    expect(canonicalProperty('status')).toBe('note.status');
    expect(canonicalProperty('note.status')).toBe('note.status');
    expect(canonicalProperty('file.name')).toBe('file.name');
    const base = reading([]);
    expect(propertyLabel(base, 'note.status')).toBe('State');
    expect(propertyLabel(base, 'file.mtime')).toBe('Modified');
    expect(propertyLabel(base, 'formula.stars')).toBe('stars');
  });

  it('writes a result as JSON, paged, with rich cells typed', () => {
    const result = queryBase({
      base: reading([
        table({
          order: ['file.name', 'author', 'finished'],
          groupBy: { property: 'status', direction: 'ASC' },
          summaries: { finished: 'Earliest' },
        }),
      ]),
      files: FILES,
    })!;
    const json = queryJson(result, { offset: 2, limit: 2 });
    expect(json.view).toEqual({ id: 'v1', name: 'All Books', type: 'table' });
    expect(json.rows.map((r) => r.id)).toEqual(['piranesi', 'the-overstory']);
    expect(json.rows[0]).toEqual({
      id: 'piranesi',
      path: 'Reading/Piranesi.md',
      values: { 'file.name': 'Piranesi.md', author: '[[Susanna Clarke]]', finished: '2026-10-02' },
      types: { author: 'link', finished: 'date' },
    });
    expect(json.offset).toBe(2);
    expect(json.next).toBe(4);
    expect(json.shown).toBe(5);
    expect(json.groups![0]).toMatchObject({
      key: 'Finished',
      count: 2,
      rows: ['piranesi', 'the-overstory'],
    });
    expect(json.summaries['finished']).toEqual({
      name: 'Earliest',
      value: '2026-06-15',
      type: 'date',
    });
    expect(queryJson(result, { offset: 4, limit: 2 }).next).toBeNull();
    expect(queryJson(result).rows).toHaveLength(5);
    expect(JSON.parse(JSON.stringify(json))).toEqual(json);
  });
});
