// @vitest-environment happy-dom
/** A base's view in the browser app and on the Mac (PEN-268): records in, the engine's rows out. */
import type { BaseDefinition, BaseNote, QueryResult } from '@penmoss/core/bases';
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';
import * as Y from '@y/y';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

const note = (id: string, title: string, rating: number): BaseNote => ({
  id,
  title,
  folderPath: 'ignored',
  createdAt: 1,
  updatedAt: 2,
  size: 3,
  tags: ['books'],
  properties: { rating },
});

const notes = {
  baseNotes: (place: (id: string) => Pick<BaseNote, 'folderPath' | 'path'>) =>
    [note('a', 'Dune', 5), note('b', 'Piranesi', 4), note('c', 'Loose', 1)].map((n) => ({
      ...n,
      ...place(n.id),
    })),
};

const snapshot = {
  folders: [
    { id: 'f1', name: 'Reading', parentId: null },
    { id: 'f2', name: 'Sci-Fi', parentId: 'f1' },
  ],
  notes: [
    { id: 'a', folderId: 'f2' },
    { id: 'b', folderId: 'f1' },
    { id: 'c', folderId: null },
  ],
  rootSortMode: 'manual',
} as unknown as WorkspaceSnapshot;

vi.mock('../../src/notes/hooks', () => ({ useNotes: () => notes, useDeferredNoteList: () => [] }));
vi.mock('../../src/workspace/hooks', () => ({
  useWorkspace: () => ({ doc: new Y.Doc() }),
  useWorkspaceState: () => ({ snapshot }),
}));

const { baseFiles, useBaseFiles, useBaseQuery } = await import('../../src/bases/query');

const base: BaseDefinition = {
  filters: 'file.inFolder("Reading")',
  formulas: {},
  properties: {},
  summaries: {},
  views: [
    {
      id: 'v1',
      type: 'table',
      name: 'Books',
      order: ['file.name', 'file.folder', 'rating'],
      sort: [{ property: 'rating', direction: 'DESC' }],
      summaries: { rating: 'Sum' },
    },
  ],
};

describe('a base on this device', () => {
  it('makes the notes files in their folders', () => {
    const files = baseFiles(notes as never, snapshot, new Y.Doc());
    expect(files.map((f) => f.path)).toEqual([
      'Reading/Sci-Fi/Dune.md',
      'Reading/Piranesi.md',
      'Loose.md',
    ]);
  });

  it('runs a view over them', () => {
    let result: QueryResult | null = null;
    function Probe() {
      result = useBaseQuery(base, 'Books', null, useBaseFiles());
      return null;
    }
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Probe />));
    const shown = result as QueryResult | null;
    expect(shown!.rows.map((r) => r.values)).toEqual([
      { 'file.name': 'Dune.md', 'file.folder': 'Reading/Sci-Fi', rating: 5 },
      { 'file.name': 'Piranesi.md', 'file.folder': 'Reading', rating: 4 },
    ]);
    expect(shown!.summaries['rating']!.value).toBe(9);
    act(() => root.unmount());
  });
});
