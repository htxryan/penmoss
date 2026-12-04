import { describe, expect, it } from 'vitest';
import type { BaseDefinition } from '../../src/bases/definition';
import { folderFilter, uniqueViewName, viewNameProblem } from '../../src/bases/definition';
import { baseYaml, parseBaseYaml } from '../../src/bases/yaml';

/** The plan's Reading base (B3). */
const reading: BaseDefinition = {
  filters: {
    and: ['file.inFolder("Reading")', 'file.hasTag("books")', { not: ['status == "Abandoned"'] }],
  },
  formulas: { recommend: 'if(rating >= 4, "Recommend", "")', age: 'file.ctime.relative()' },
  properties: { 'formula.recommend': { displayName: 'Recommend' } },
  summaries: {},
  views: [
    {
      id: 'v1',
      type: 'table',
      name: 'All Books',
      order: ['file.name', 'status', 'rating', 'author', 'finished', 'genres', 'formula.recommend'],
      sort: [{ property: 'rating', direction: 'DESC' }],
      summaries: { rating: 'Average' },
    },
    {
      id: 'v2',
      type: 'table',
      name: 'To Read',
      filters: { and: ['status == "To Read"'] },
      order: ['file.name', 'status', 'author', 'genres'],
      sort: [{ property: 'file.name', direction: 'ASC' }],
    },
    {
      id: 'v3',
      type: 'kanban',
      name: 'By Status',
      order: ['file.name', 'author', 'rating'],
      groupBy: { property: 'status', direction: 'ASC' },
      groupOrder: ['To Read', 'Reading', 'Finished', null],
    },
    {
      id: 'v4',
      type: 'cards',
      name: 'Covers',
      settings: { image: 'cover', imageFit: 'cover', penmossImage: 'first-picture' },
    },
  ],
};

/** As Obsidian writes it: a view's keys in its order, lists as blocks. */
const READING_YAML = `filters:
  and:
    - file.inFolder("Reading")
    - file.hasTag("books")
    - not:
        - status == "Abandoned"
formulas:
  recommend: if(rating >= 4, "Recommend", "")
  age: file.ctime.relative()
properties:
  formula.recommend:
    displayName: Recommend
views:
  - type: table
    name: All Books
    order:
      - file.name
      - status
      - rating
      - author
      - finished
      - genres
      - formula.recommend
    sort:
      - property: rating
        direction: DESC
    summaries:
      rating: Average
  - type: table
    name: To Read
    filters:
      and:
        - status == "To Read"
    order:
      - file.name
      - status
      - author
      - genres
    sort:
      - property: file.name
        direction: ASC
  - type: kanban
    name: By Status
    groupBy:
      property: status
      direction: ASC
    groupOrder:
      - To Read
      - Reading
      - Finished
      - null
    order:
      - file.name
      - author
      - rating
  - type: cards
    name: Covers
    image: cover
    imageFit: cover
    penmossImage: first-picture
`;

describe('a base’s .base file (B3)', () => {
  it('writes the Reading base as Obsidian reads it', () => {
    expect(baseYaml(reading)).toBe(READING_YAML);
  });

  it('reads back what it writes, every view’s setting included', () => {
    let n = 0;
    const parsed = parseBaseYaml(READING_YAML, () => `v${++n}`);
    expect(parsed.problems).toEqual([]);
    expect(parsed.definition).toEqual(reading);
  });

  it('keeps keys it doesn’t know, at the top and in a view, and New Notes Go In', () => {
    const text = `views:
  - type: map
    name: Places
    mapCenter: [1, 2]
    columnSize:
      note.status: 120
plugin:
  x: 1
penmossNewNotesIn: F1
`;
    const parsed = parseBaseYaml(text, () => 'v');
    expect(parsed.definition.views[0]).toEqual({
      id: 'v',
      type: 'map',
      name: 'Places',
      settings: { mapCenter: [1, 2], columnSize: { 'note.status': 120 } },
    });
    expect(parsed.definition.extra).toEqual({ plugin: { x: 1 } });
    expect(parsed.definition.newNotesIn).toBe('F1');
    expect(baseYaml(parsed.definition)).toBe(
      `views:
  - type: map
    name: Places
    mapCenter:
      - 1
      - 2
    columnSize:
      note.status: 120
penmossNewNotesIn: F1
plugin:
  x: 1
`,
    );
  });

  it('never throws on a broken file, and says what it left out', () => {
    const parsed = parseBaseYaml('views: [\n', () => 'v');
    expect(parsed.problems.length).toBeGreaterThan(0);
    expect(parsed.definition.views).toEqual([]);
    const odd = parseBaseYaml('filters:\n  maybe: 1\nviews:\n  - 7\n', () => 'v');
    expect(odd.problems).toEqual(['filters is not a filter.', 'views[0] is not a view.']);
  });

  it('starts a folder’s base filtered to that folder, and keeps view names unique', () => {
    expect(folderFilter('Reading/2026')).toEqual({ and: ['file.inFolder("Reading/2026")'] });
    const views = [
      { id: 'a', name: 'Table' },
      { id: 'b', name: 'Table 2' },
    ];
    expect(uniqueViewName(views, 'Table')).toBe('Table 3');
    expect(uniqueViewName(views, 'Board')).toBe('Board');
    expect(viewNameProblem(views, ' table ')).toBe('This base already has a view with that name.');
    expect(viewNameProblem(views, 'Table', 'a')).toBeNull();
    expect(viewNameProblem(views, '  ')).toBe('Give the view a name.');
  });
});
