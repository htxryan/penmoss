// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BacklinksPanel } from '../../src/notes/BacklinksPanel';
import { DirectoryContext } from '../../src/notes/directory-hooks';
import type { NoteDirectory } from '../../src/notes/directory';
import { NotesContext } from '../../src/notes/hooks';
import type { NoteListEntry } from '../../src/notes/list';
import type { Notes } from '../../src/notes/service';
import type { NoteText } from '../../src/store/idb';

// PEN-337: the Backlinks panel shows at once. Its linked mentions come from the link index in
// memory, with no wait and no read of the store; only the unlinked mentions wait for the stored
// texts, and a note opened again shows what was found for it last time while it looks again.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOMATOES = '01JB7Q3V6M8K2T9RZ4XN5C1HPA';
const GARDEN = '01JB7Q3V6M8K2T9RZ4XN5C1HPB';
const DIARY = '01JB7Q3V6M8K2T9RZ4XN5C1HPC';

const entry = (id: string, title: string, updatedAt: number) =>
  ({ id, title, updatedAt, folderId: null }) as unknown as NoteListEntry;

function standIn() {
  const list = [
    entry(TOMATOES, 'Tomatoes', 1),
    entry(GARDEN, 'Garden', 2),
    entry(DIARY, 'Diary', 3),
  ];
  let release: ((texts: NoteText[]) => void) | null = null;
  const texts = vi.fn(
    () =>
      new Promise<NoteText[]>((resolve) => {
        release = resolve;
      }),
  );
  const notes = {
    subscribe: () => () => undefined,
    list: () => list,
    localLinks: () => [
      {
        id: GARDEN,
        title: 'Garden',
        updatedAt: 2,
        unsynced: false,
        links: [
          {
            noteId: TOMATOES,
            context: ['Plant ', { noteId: TOMATOES, target: 'Tomatoes' }, ' in May.'],
            embed: false,
            heading: null,
          },
        ],
      },
    ],
    localTexts: texts,
  } as unknown as Notes;
  const directory = { title: (id: string) => list.find((each) => each.id === id)?.title ?? null };
  return {
    notes,
    directory: directory as unknown as NoteDirectory,
    texts,
    land: () =>
      release?.([
        { noteId: DIARY, title: 'Diary', text: 'Picked the first tomatoes today.' } as NoteText,
      ]),
  };
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function show(world: ReturnType<typeof standIn>, noteId: string) {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <NotesContext.Provider value={world.notes}>
        <DirectoryContext.Provider value={world.directory}>
          <BacklinksPanel noteId={noteId} />
        </DirectoryContext.Provider>
      </NotesContext.Provider>,
    ),
  );
  return host;
}

describe('the Backlinks panel (PEN-337)', () => {
  it('shows linked mentions at once, and looks for unlinked ones with no wait', async () => {
    vi.useFakeTimers();
    const world = standIn();
    const host = show(world, TOMATOES);
    // No time has passed: the linked mention is there, and the store is being read already.
    const linked = host.querySelector('[data-testid="linked-mentions"]');
    expect(linked?.textContent).toContain('Garden');
    expect(linked?.textContent).toContain('Plant Tomatoes in May.');
    expect(world.texts).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Looking for mentions…');
    expect(host.textContent).not.toContain('No other notes mention this title.');

    await act(async () => {
      world.land();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-testid="unlinked-mentions"]')?.textContent).toContain('Diary');
  });

  it('shows what it found last time when the note opens again', async () => {
    const world = standIn();
    let host = show(world, TOMATOES);
    await act(async () => {
      world.land();
      await Promise.resolve();
    });
    act(() => root!.unmount());
    host.remove();
    // Opened again: the last lists at once, while the texts are read again.
    host = show(world, TOMATOES);
    expect(host.querySelector('[data-testid="unlinked-mentions"]')?.textContent).toContain('Diary');
    expect(host.textContent).not.toContain('Looking for mentions…');
  });
});
