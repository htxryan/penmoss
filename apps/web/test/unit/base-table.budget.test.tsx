// @vitest-environment happy-dom
/**
 * A base's table over 5,000 notes in the browser app and on the Mac (PEN-268): the notes made
 * files, the view run over them, and its table drawn (the rows it shows, A1793's windowing) in
 * under 300 ms the first time (CI's runner: 106 ms); with the view sorted another way, run and
 * drawn again in under 90 ms at the median (CI: 30 ms). A wall-clock budget (A1244): `task budgets`
 * runs it, never `task check`; base-query.test.tsx covers what the view gives, git-notebook's
 * base-query budget the engine.
 */
import { type BaseDefinition, type BaseNote, baseProperties } from '@penmoss/core/bases';
import type { WorkspaceSnapshot } from '@penmoss/model/workspace';
import * as Y from '@y/y';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { budget, median } from '../../../../scripts/budget.mjs';

const STATUSES = ['To Read', 'Reading', 'Finished', 'Abandoned'];
const note = (i: number): BaseNote => ({
  id: `n${i}`,
  title: `Book ${i}`,
  folderPath: 'ignored',
  createdAt: i,
  updatedAt: 5000 + i,
  size: 300,
  tags: ['books'],
  properties: { status: STATUSES[i % 4]!, rating: i % 6, pages: 100 + (i % 500) },
});
const all = Array.from({ length: 5000 }, (_, i) => note(i));

const notes = {
  baseNotes: (place: (id: string) => Pick<BaseNote, 'folderPath' | 'path'>) =>
    all.map((n) => ({ ...n, ...place(n.id) })),
};
const snapshot = {
  folders: [{ id: 'f1', name: 'Reading', parentId: null }],
  notes: all.map((n, i) => ({ id: n.id, folderId: i % 2 ? 'f1' : null })),
  rootSortMode: 'manual',
} as unknown as WorkspaceSnapshot;

vi.mock('../../src/notes/hooks', () => ({ useNotes: () => notes, useDeferredNoteList: () => [] }));
vi.mock('../../src/workspace/hooks', () => ({
  useWorkspace: () => ({ doc: new Y.Doc() }),
  useWorkspaceState: () => ({ snapshot }),
}));

const { useBaseFiles, useBaseQuery } = await import('../../src/bases/query');
const { TableView } = await import('../../src/bases/TableView');

const baseSorted = (property: string, direction: 'ASC' | 'DESC'): BaseDefinition => ({
  filters: 'file.inFolder("Reading")',
  formulas: { score: 'rating * 10 + pages / 100' },
  properties: {},
  summaries: {},
  views: [
    {
      id: 'v1',
      type: 'table',
      name: 'Books',
      order: ['file.name', 'status', 'rating', 'pages', 'formula.score'],
      sort: [{ property, direction }],
      summaries: { rating: 'Average', pages: 'Sum' },
    },
  ],
});

function Table({ base }: { readonly base: BaseDefinition }) {
  const files = useBaseFiles();
  const result = useBaseQuery(base, 'v1', null, files);
  if (!result) return null;
  const properties = baseProperties(base, files, {});
  return (
    <TableView
      doc={new Y.Doc()}
      base={base}
      view={base.views[0]!}
      result={result}
      properties={properties}
      context={{ properties, schema: {}, folders: ['Reading'] }}
      schema={{}}
      titleOf={(id) => id}
      onSave={() => {}}
      onCreateOption={() => {}}
      onEditOptions={() => {}}
    />
  );
}

describe('a base table over 5,000 notes', () => {
  it('runs and draws within budget, and again when sorted another way', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    let started = performance.now();
    act(() => root.render(<Table base={baseSorted('rating', 'DESC')} />));
    const first = performance.now() - started;
    expect(host.querySelector('[role="grid"]')).not.toBeNull();
    expect(host.querySelectorAll('[role="row"]').length).toBeGreaterThan(10);

    const again: number[] = [];
    const sorts: [string, 'ASC' | 'DESC'][] = [
      ['pages', 'ASC'],
      ['formula.score', 'DESC'],
      ['file.name', 'ASC'],
      ['status', 'ASC'],
      ['rating', 'ASC'],
    ];
    for (const [property, direction] of sorts) {
      started = performance.now();
      act(() => root.render(<Table base={baseSorted(property, direction)} />));
      again.push(performance.now() - started);
    }
    act(() => root.unmount());
    host.remove();

    budget('web: base table over 5,000 notes, first draw', first, 300);
    budget('web: base table over 5,000 notes, sorted again, median', median(again), 90);
  }, 300_000);
});
