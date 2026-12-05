import { describe, expect, it } from 'vitest';
import type { BaseFile } from '../../src/bases';
import {
  defaultPicture,
  folderNoteCounts,
  guidedBase,
  guidedFiles,
  guidedName,
  guidedProperties,
  guidedSourceWords,
  guidedTags,
  laneChoices,
  laneValues,
  queryBase,
} from '../../src/bases';

const file = (
  name: string,
  folder: string,
  properties: BaseFile['properties'] = {},
  tags: string[] = [],
  picture?: string,
): BaseFile => ({
  id: name,
  name: `${name}.md`,
  path: folder ? `${folder}/${name}.md` : `${name}.md`,
  folder,
  ext: 'md',
  size: 1,
  ctime: 0,
  mtime: 0,
  tags,
  links: [],
  properties,
  ...(picture ? { picture } : {}),
});

const files = [
  file('Dune', 'Reading', { status: 'Reading', author: 'Frank Herbert', cover: 'dune.jpg' }, [
    'book',
  ]),
  file('Piranesi', 'Reading', { status: 'Finished', author: 'Susanna Clarke', rating: 5 }, [
    'book',
  ]),
  file('Circe', 'Reading/Fiction', { status: 'To Read', author: '' }, ['book/fiction']),
  file('Garden Plan', 'Projects/Home', { status: 'Planned', due: '2027-03-01' }, ['work/plans']),
  file('Today', '', {}, [], 'sky.png'),
];
const schema = {
  status: {
    type: 'select' as const,
    options: ['To Read', 'Reading', 'Finished'].map((value) => ({
      value,
      colour: 'slate' as const,
    })),
  },
};

describe('Guided New Base (PEN-274)', () => {
  it('finds a folder’s notes with its folders’, a tag’s with its nested tags’, or every note', () => {
    const names = (source: Parameters<typeof guidedFiles>[1]) =>
      guidedFiles(files, source).map((each) => each.id);
    expect(names({ kind: 'folder', path: 'Reading' })).toEqual(['Dune', 'Piranesi', 'Circe']);
    expect(names({ kind: 'folder', path: 'Read' })).toEqual([]);
    expect(names({ kind: 'tag', tag: '#book' })).toEqual(['Dune', 'Piranesi', 'Circe']);
    expect(names({ kind: 'every' })).toHaveLength(5);
  });

  it('counts each folder’s notes and each tag’s, as the Notes step shows them', () => {
    expect(Object.fromEntries(folderNoteCounts(files))).toEqual({
      Reading: 3,
      'Reading/Fiction': 1,
      Projects: 1,
      'Projects/Home': 1,
    });
    expect(guidedTags(files)).toEqual([
      { tag: 'book', count: 3 },
      { tag: 'book/fiction', count: 1 },
      { tag: 'work/plans', count: 1 },
    ]);
  });

  it('lists the properties the notes have: the most used first, with their kinds', () => {
    const reading = guidedFiles(files, { kind: 'folder', path: 'Reading' });
    expect(guidedProperties(reading, schema)).toEqual(
      [
        { id: 'author', type: 'text', kind: 'Text', count: 2 },
        { id: 'status', type: 'select', kind: 'Select', count: 3 },
        { id: 'cover', type: 'text', kind: 'Text', count: 1 },
        { id: 'rating', type: 'number', kind: 'Number', count: 1 },
      ].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)),
    );
  });

  it('offers lanes from each Select, then Folder, with their values in the options’ order', () => {
    const reading = guidedFiles(files, { kind: 'folder', path: 'Reading' });
    const props = guidedProperties(reading, schema);
    expect(laneChoices(props)).toEqual([
      { id: 'status', label: 'status' },
      { id: 'file.folder', label: 'Folder' },
    ]);
    expect(laneValues(reading, 'status', schema)).toEqual(['To Read', 'Reading', 'Finished']);
    expect(laneValues(reading, 'file.folder')).toEqual(['Fiction', 'Reading']);
    expect(defaultPicture(reading, props)).toEqual({ property: 'cover' });
    expect(defaultPicture(files.slice(4), [])).toBe('first');
    expect(defaultPicture(files.slice(3, 4), [])).toBe('none');
  });

  it('names the base after its folder or tag, and says what it shows', () => {
    expect(guidedName({ kind: 'folder', path: 'Projects/home' })).toBe('Home');
    expect(guidedName({ kind: 'tag', tag: '#work/plans' })).toBe('Plans');
    expect(guidedName({ kind: 'every' })).toBe('All Notes');
    expect(guidedSourceWords({ kind: 'tag', tag: 'book' }, 3)).toBe('With #book (3 notes)');
    expect(guidedSourceWords({ kind: 'folder', path: 'Reading' }, 1)).toBe('In Reading (1 note)');
  });

  it('makes the base: the filter, the columns and the first view’s layout', () => {
    const table = guidedBase(
      {
        source: { kind: 'folder', path: 'Reading' },
        properties: ['status', 'author'],
        layout: 'table',
      },
      'v1',
    );
    expect(table).toEqual({
      filters: { and: ['file.inFolder("Reading")'] },
      formulas: {},
      properties: {},
      summaries: {},
      views: [{ id: 'v1', type: 'table', name: 'Table', order: ['file.name', 'status', 'author'] }],
    });
    const board = guidedBase(
      {
        source: { kind: 'tag', tag: '#book' },
        properties: ['status'],
        layout: 'kanban',
        lanes: 'status',
      },
      'v1',
    );
    expect(board.filters).toEqual({ and: ['file.hasTag("book")'] });
    expect(board.views[0]).toMatchObject({
      type: 'kanban',
      name: 'Board',
      groupBy: { property: 'status', direction: 'ASC' },
    });
    const cards = guidedBase(
      {
        source: { kind: 'every' },
        properties: [],
        layout: 'cards',
        picture: { property: 'cover' },
      },
      'v1',
    );
    expect(cards.filters).toBeUndefined();
    expect(cards.views[0]).toMatchObject({
      type: 'cards',
      name: 'Cards',
      settings: { image: 'cover' },
    });
    expect(
      guidedBase(
        { source: { kind: 'every' }, properties: [], layout: 'cards', picture: 'first' },
        'v1',
      ).views[0]?.settings,
    ).toEqual({ penmossImage: 'first-picture' });
  });

  it('shows the same notes the base’s filter shows when it is queried', () => {
    for (const source of [
      { kind: 'folder', path: 'Reading' },
      { kind: 'tag', tag: 'book' },
      { kind: 'every' },
    ] as const) {
      const base = guidedBase({ source, properties: [], layout: 'table' }, 'v1');
      const shown = queryBase({ base, files })
        ?.rows.map((row) => row.id)
        .sort();
      expect(shown).toEqual(
        guidedFiles(files, source)
          .map((each) => each.id)
          .sort(),
      );
    }
  });
});
