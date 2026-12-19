// @vitest-environment happy-dom
/**
 * The sidebar's folder tree over 5,000 notes (40 folders of 100, and 1,000 at the top level, so the
 * top level is drawn virtually, A1793): drawn the first time in under 150 ms (CI's runner: 44 ms),
 * and drawn again after a note's title changes in under 15 ms at the median (CI: 4.6 ms). A
 * wall-clock budget (A1244): `task budgets` runs it, never `task check`; sidebar-t52.test.tsx and
 * the tree's other tests cover what it shows.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { budget, median } from '../../../../scripts/budget.mjs';
import { CommandCenter, memoryBindings } from '../../src/commands/center';
import { COMMANDS } from '../../src/commands/definitions';
import { CommandsContext } from '../../src/commands/hooks';
import { FolderTree } from '../../src/workspace/FolderTree';
import { memoryNotes } from './support/memory-notes';
import { memoryStorage } from './support/memory-storage';
import { testNotes, testWorkspace } from './support/local-sources';
import { InStandIn } from './support/one-source';
import type { NoteRecord } from '@penmoss/model/record';

/** A stored note as the list reads it (its title and time), without a document to open. */
const recordOf = (i: number): NoteRecord => ({
  noteId: `01MA0000000000000000${String(i).padStart(6, '0')}`,
  engine: 'yjs14',
  update: new Uint8Array([0, 0]),
  stateVector: new Uint8Array([0]),
  text: '',
  title: `Note ${i}`,
  tags: [],
  headings: '',
  updatedAt: Date.UTC(2026, 11, 1) + i,
  unsynced: false,
});

let stop: () => void = () => undefined;
afterEach(() => stop());

describe('the folder tree over 5,000 notes', () => {
  it('draws at once, and again quickly when a title changes', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('localStorage', memoryStorage());
    const store = memoryNotes();
    const ids: string[] = [];
    for (let i = 0; i < 5000; i += 1) {
      const record = recordOf(i);
      store.records.set(record.noteId, record);
      ids.push(record.noteId);
    }
    const notes = testNotes(store);
    const workspace = testWorkspace(store);
    await notes.start();
    await workspace.start();
    const folders = Array.from({ length: 40 }, (_, i) =>
      workspace.createFolder(`Folder ${i}`, null),
    );
    ids.forEach((id, i) => workspace.registerNote(id, i < 4000 ? folders[i % 40]! : null));
    history.replaceState(null, '', '/');
    const host = document.createElement('div');
    document.body.append(host);
    const root: Root = createRoot(host);
    stop = () => {
      act(() => root.unmount());
      host.remove();
      notes.stop();
      workspace.stop();
      vi.unstubAllGlobals();
    };

    let started = performance.now();
    await act(async () => {
      root.render(
        <CommandsContext.Provider value={new CommandCenter(COMMANDS, memoryBindings())}>
          <InStandIn notes={notes} workspace={workspace}>
            <FolderTree activeId={null} currentFolder={null} onCurrentFolderChange={() => {}} />
          </InStandIn>
        </CommandsContext.Provider>,
      );
      await Promise.resolve();
    });
    const first = performance.now() - started;
    expect(host.querySelector('[role="treeitem"][aria-label="Folder 0"]')).not.toBeNull();

    const again: number[] = [];
    for (let run = 0; run < 9; run += 1) {
      const id = ids[4000 + run]!;
      started = performance.now();
      await act(async () => {
        notes.noteChanged(id, `Renamed ${run}`);
        await Promise.resolve();
      });
      again.push(performance.now() - started);
    }
    expect(host.querySelector('[role="treeitem"][aria-label="Renamed 8"]')).not.toBeNull();

    budget('web: folder tree over 5,000 notes, first draw', first, 150);
    budget('web: folder tree over 5,000 notes, after a title change, median', median(again), 15);
  }, 300_000);
});
