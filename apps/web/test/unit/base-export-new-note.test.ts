/**
 * A base's rows as text, and where New Note goes (PEN-269): Copy as Table's Markdown, Export
 * CSV…'s quoting and formula guard, and New Note's folder and properties from the filters.
 */
import { type QueryResult, emptyBase } from '@penmoss/core/bases';
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';
import { describe, expect, it } from 'vitest';
import { csvOf, tableText } from '../../src/bases/export';
import { TOP_LEVEL, newNotePlace, newNoteProperties } from '../../src/bases/new-note';

const result = {
  columns: [
    { id: 'file.name', label: 'Name' },
    { id: 'note.author', label: 'Author' },
    { id: 'note.rating', label: 'Rating' },
  ],
  rows: [
    {
      file: { id: 'a' },
      values: { 'file.name': 'A.md', 'note.author': 'Le Guin, U.', 'note.rating': 4.256 },
    },
    {
      file: { id: 'b' },
      values: { 'file.name': 'B.md', 'note.author': '=HYPERLINK("x")', 'note.rating': null },
    },
    {
      file: { id: 'c' },
      values: { 'file.name': 'C.md', 'note.author': 'A | B\nC', 'note.rating': 3 },
    },
  ],
} as unknown as QueryResult;
const titles: Record<string, string> = { a: 'The "Dispossessed"', b: 'Babel', c: 'Circe' };
const titleOf = (id: string) => titles[id] ?? id;

describe('Copy as Table and Export CSV…', () => {
  it('writes a Markdown table with titles for names, pipes escaped and lines joined', () => {
    expect(tableText(result, titleOf).split('\n')).toEqual([
      '| Name | Author | Rating |',
      '| --- | --- | --- |',
      `| The "Dispossessed" | Le Guin, U. | ${(4.26).toLocaleString()} |`,
      '| Babel | =HYPERLINK("x") |  |',
      '| Circe | A \\| B C | 3 |',
    ]);
  });

  it('quotes fields with commas, quotes and line breaks, and keeps formulas as text', () => {
    const lines = csvOf(result, titleOf).split('\r\n');
    expect(lines[0]).toBe('Name,Author,Rating');
    expect(lines[1]).toBe(`"The ""Dispossessed""","Le Guin, U.",${(4.26).toLocaleString()}`);
    expect(lines[2]).toBe(`Babel,"'=HYPERLINK(""x"")",`);
    expect(lines.slice(3)).toEqual(['Circe,"A | B\nC",3', '']);
  });
});

const folder = (id: string, name: string, parentId: string | null = null) => ({
  id,
  name,
  parentId,
  position: id,
  sortMode: 'name' as const,
});
const snapshot = {
  folders: [
    folder('f-read', 'Reading'),
    folder('f-sf', 'Sci-Fi', 'f-read'),
    folder('f-lists', 'Lists'),
  ],
  notes: [{ id: 'base', folderId: 'f-lists' }],
} as unknown as WorkspaceSnapshot;

describe('New Note in a base', () => {
  it('goes in the folder the filter names, else the base’s own (Automatic)', () => {
    const filtered = emptyBase('v', { and: ['file.inFolder("Reading/Sci-Fi")'] });
    expect(newNotePlace(snapshot, filtered, filtered.views[0], 'base')).toEqual({
      folderId: 'f-sf',
      name: 'Sci-Fi',
      automatic: true,
    });
    const open = emptyBase('v');
    expect(newNotePlace(snapshot, open, open.views[0], 'base')).toEqual({
      folderId: 'f-lists',
      name: 'Lists',
      automatic: true,
    });
  });

  it('goes where Base Settings says: a folder while it exists, or the top level', () => {
    const set = { ...emptyBase('v'), newNotesIn: 'f-read' };
    expect(newNotePlace(snapshot, set, undefined, 'base')).toMatchObject({
      folderId: 'f-read',
      automatic: false,
    });
    const top = { ...emptyBase('v'), newNotesIn: TOP_LEVEL };
    expect(newNotePlace(snapshot, top, undefined, 'base')).toEqual({
      folderId: null,
      name: 'the top level',
      automatic: false,
    });
    const gone = { ...emptyBase('v'), newNotesIn: 'f-deleted' };
    expect(newNotePlace(snapshot, gone, undefined, 'base')).toMatchObject({
      folderId: 'f-lists',
      automatic: true,
    });
  });

  it('starts with what the base’s and the view’s filters pin, and a lane’s own value', () => {
    const base = emptyBase('v', { and: ['status == "Reading"'] });
    const view = { ...base.views[0]!, filters: { and: ['finished == true', 'rating >= 4'] } };
    expect(newNoteProperties(base, view, { shelf: 'Top' })).toEqual({
      status: 'Reading',
      finished: true,
      shelf: 'Top',
    });
  });
});
