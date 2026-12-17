import { describe, expect, it } from 'vitest';
import {
  type BaseFile,
  baseEmbed,
  embeddedDefinition,
  findEmbeddedBase,
  isBaseTarget,
} from '../../src/bases';
import type { PropertySchema } from '../../src/properties';

function note(name: string, properties: BaseFile['properties'], over: Partial<BaseFile> = {}) {
  const folder = over.folder ?? 'Reading';
  return {
    id: name,
    name: `${name}.md`,
    path: `${folder}/${name}.md`,
    folder,
    ext: 'md',
    size: 10,
    ctime: 0,
    mtime: 0,
    tags: [],
    links: [],
    properties,
    ...over,
  } satisfies BaseFile;
}

const FILES: BaseFile[] = [
  note('Dune', { status: 'Reading', author: '[[Frank]]', place: '51.5, -0.12' }),
  note('Piranesi', { status: 'Done', author: '[[Susanna]]' }),
  note('Frank', { kind: 'person' }, { folder: 'People', links: [] }),
  note('Susanna', { kind: 'person' }, { folder: 'People' }),
];

const SCHEMA: PropertySchema = {
  status: {
    type: 'select',
    options: [
      { value: 'Reading', colour: 'blue' },
      { value: 'Done', colour: 'moss' },
    ],
  },
};

const YAML = `filters: 'file.folder == "Reading"'
views:
  - type: table
    name: Books
    order: [file.name, status]
  - type: kanban
    name: Board
    groupBy: { property: status }
  - type: table
    name: Mine
    filters: 'author == this'
  - type: map
    name: Places
    coordinates: note.place
`;

const titleOf = (id: string) => id;

describe('embedded bases (PEN-375)', () => {
  it('finds a base by path, or by a name only one base has', () => {
    const bases = [
      { id: 'a', title: 'Books', folder: 'Reading' },
      { id: 'b', title: 'Books', folder: 'Archive' },
      { id: 'c', title: 'People', folder: '' },
    ];
    expect(isBaseTarget('Reading/Books.base')).toBe(true);
    expect(isBaseTarget('Books')).toBe(false);
    expect(findEmbeddedBase('Reading/Books.base', bases)?.id).toBe('a');
    expect(findEmbeddedBase('people.base', bases)?.id).toBe('c');
    expect(findEmbeddedBase('Books.base', bases)).toBeNull();
    expect(findEmbeddedBase('Nope.base', bases)).toBeNull();
  });

  it('draws the first view, its cells and choice chips', () => {
    const { base } = embeddedDefinition(YAML);
    const embed = baseEmbed({
      base: base!,
      baseId: null,
      title: 'Books',
      files: FILES,
      self: null,
      schema: SCHEMA,
      titleOf,
      now: 0,
    });
    if (embed.kind !== 'ok') throw new Error(embed.kind);
    expect(embed.view.name).toBe('Books');
    expect(embed.views.map((view) => view.name)).toEqual(['Books', 'Board', 'Mine', 'Places']);
    expect(embed.rows.map((row) => row.title)).toEqual(['Dune', 'Piranesi']);
    expect(embed.rows[0]!.chips?.status).toEqual([{ value: 'Reading', colour: 'blue' }]);
    expect(embed.stats).toContain('2 Notes');
  });

  it('picks a view by name, gives a Board its lanes, and says when a view is missing', () => {
    const { base } = embeddedDefinition(YAML);
    const input = {
      base: base!,
      baseId: 'b1',
      title: 'Books',
      files: FILES,
      self: null,
      schema: SCHEMA,
      titleOf,
    };
    const board = baseEmbed({ ...input, view: 'board' });
    if (board.kind !== 'ok') throw new Error(board.kind);
    expect(board.groups?.map((lane) => [lane.label, lane.rows])).toEqual([
      ['Reading', ['Dune']],
      ['Done', ['Piranesi']],
      ['', []],
    ]);
    expect(baseEmbed({ ...input, view: 'Shelf' })).toMatchObject({
      kind: 'no-view',
      view: 'Shelf',
    });
  });

  it('reads `this` as the note the embed is in', () => {
    const { base } = embeddedDefinition(YAML);
    const embed = baseEmbed({
      base: base!,
      baseId: null,
      title: 'Books',
      view: 'Mine',
      files: FILES,
      self: FILES[2]!,
      schema: SCHEMA,
      titleOf,
    });
    if (embed.kind !== 'ok') throw new Error(embed.kind);
    expect(embed.rows.map((row) => row.id)).toEqual(['Dune']);
  });

  it('gives a plugin layout its state, with option properties as columns', () => {
    const { base } = embeddedDefinition(YAML);
    const embed = baseEmbed({
      base: base!,
      baseId: null,
      title: 'Books',
      view: 'Places',
      files: FILES,
      self: null,
      schema: SCHEMA,
      titleOf,
      layouts: new Map([['map', { options: [{ key: 'coordinates', type: 'property' }] }]]),
    });
    if (embed.kind !== 'ok') throw new Error(embed.kind);
    expect(embed.layout?.embedded).toBe(true);
    expect(embed.layout?.readOnly).toBe(true);
    expect(embed.layout?.rows[0]?.values['note.place']).toBe('51.5, -0.12');
  });

  it('shows at most the limit, and says a block with no views is invalid', () => {
    const { base } = embeddedDefinition(YAML);
    const embed = baseEmbed({
      base: base!,
      baseId: null,
      title: 'Books',
      files: FILES,
      self: null,
      schema: SCHEMA,
      titleOf,
      limit: 1,
    });
    if (embed.kind !== 'ok') throw new Error(embed.kind);
    expect([embed.rows.length, embed.total]).toEqual([1, 2]);
    expect(embeddedDefinition('views: nope').base).toBeNull();
  });
});
