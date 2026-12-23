import {
  BOOKMARKS_SETTING,
  MAX_BOOKMARKS,
  QUICK_ACCESS_SETTING,
  type Bookmark,
} from '@penmoss/core/quick-access';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoteListEntry } from '../../src/notes/list';
import type { Notes } from '../../src/notes/service';
import { pinToggled, useQuickAccess, type QuickAccess } from '../../src/sidebar/quick-access';
import {
  QUICK_ACCESS_COLLAPSED_KEY,
  QuickAccessSection,
} from '../../src/sidebar/QuickAccessSection';
import type { Workspace } from '../../src/workspace/service';
import { memoryStorage } from './support/memory-storage';
import { InStandIn } from './support/one-source';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Quick Access (T51, A946)', () => {
  const entry = (id: string, title: string): NoteListEntry => ({
    id,
    title,
    excerpt: '',
    updatedAt: 0,
    unsynced: false,
    tags: [],
  });
  const list = [entry('n1', 'Garden'), entry('n2', ''), entry('n3', 'Roses')];

  const renderSection = (settings: Record<string, unknown>, activeId: string | null = null) =>
    renderToString(
      <InStandIn notes={fakeNotes(list)} workspace={fakeWorkspace(settings).workspace}>
        <QuickAccessSection activeId={activeId} />
      </InStandIn>,
    );

  it('lists the pinned notes in pin order, leaving out any not in the list (trashed)', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const html = renderSection({ [QUICK_ACCESS_SETTING]: ['n3', 'gone', 'n2', 'n1'] }, 'n1');
    expect(html).toContain('Quick Access');
    const rows = [...html.matchAll(/data-note-id="([^"]+)"/g)].map((match) => match[1]);
    expect(rows).toEqual(['n3', 'n2', 'n1']);
    expect(html).toContain('href="/notes/n3"');
    expect(html).toContain('Untitled');
    expect(html).toMatch(/aria-current="page"[^>]*data-note-id="n1"/);
  });

  it('shows with nothing pinned, asking for a dragged note (A989)', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    for (const settings of [{}, { [QUICK_ACCESS_SETTING]: ['gone'] }]) {
      const html = renderSection(settings);
      expect(html).toContain('Quick Access');
      expect(html).toContain('Drag Here to Pin');
      expect(html).not.toContain('data-note-id=');
    }
  });

  it('collapses, remembered on this device', () => {
    vi.stubGlobal('localStorage', memoryStorage({ [QUICK_ACCESS_COLLAPSED_KEY]: '1' }));
    expect(QUICK_ACCESS_COLLAPSED_KEY).toBe('penmoss.sidebar.quickAccess');
    const html = renderSection({ [QUICK_ACCESS_SETTING]: ['n1'] });
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('data-note-id=');
  });

  it('pins and unpins through the synced setting, refusing a 101st bookmark', () => {
    const { workspace, settings } = fakeWorkspace({});
    let quick: QuickAccess | null = null;
    const Probe = () => {
      quick = useQuickAccess();
      return null;
    };
    // The hundred pins below are notes this device knows (in its list or its Trash).
    const known = (id: string) => /^(n|p)\d+$/.test(id);
    const renderProbe = () =>
      renderToString(
        <InStandIn notes={fakeNotes(list, known)} workspace={workspace}>
          <Probe />
        </InStandIn>,
      );
    renderProbe();
    expect(quick!.toggle('n1')).toBe(true);
    expect(quick!.toggle('n2')).toBe(true);
    expect(settings[QUICK_ACCESS_SETTING]).toEqual(['n1', 'n2']);
    renderProbe();
    expect(quick!.ids).toEqual(['n1', 'n2']);
    expect(quick!.pinned('n2')).toBe(true);
    expect(quick!.toggle('n1')).toBe(true);
    expect(settings[QUICK_ACCESS_SETTING]).toEqual(['n2']);
    // The bookmarks are written beside the notes (PEN-370).
    expect(settings[BOOKMARKS_SETTING]).toEqual([{ kind: 'note', id: 'n2' }]);
    // Full: nothing changes.
    delete settings[BOOKMARKS_SETTING];
    settings[QUICK_ACCESS_SETTING] = Array.from({ length: MAX_BOOKMARKS }, (_, i) => `p${i}`);
    expect(quick!.toggle('n3')).toBe(false);
    expect(settings[QUICK_ACCESS_SETTING]).toHaveLength(MAX_BOOKMARKS);
    // Unpinning the last one stores an empty list.
    settings[QUICK_ACCESS_SETTING] = ['n2'];
    expect(quick!.toggle('n2')).toBe(true);
    expect(settings[QUICK_ACCESS_SETTING]).toEqual([]);
    expect(settings[BOOKMARKS_SETTING]).toEqual([]);
  });

  it('makes room in a full list from pins no source knows, only when pinning (T51 review)', () => {
    const notes = (ids: readonly string[]): Bookmark[] => ids.map((id) => ({ kind: 'note', id }));
    const full = Array.from({ length: MAX_BOOKMARKS }, (_, i) => `p${i}`);
    // p3 and p7 are known nowhere (deleted for good); p5 cannot be told yet.
    const knows = (id: string) => (id === 'p5' ? null : id !== 'p3' && id !== 'p7');
    expect(pinToggled(notes(full), 'n1', knows)).toEqual(
      notes([...full.filter((id) => id !== 'p3' && id !== 'p7'), 'n1']),
    );
    // Every pin known, or not known yet: still full.
    expect(pinToggled(notes(full), 'n1', () => true)).toBeNull();
    expect(pinToggled(notes(full), 'n1', () => null)).toBeNull();
    // Unpinning drops that pin only, known or not.
    expect(pinToggled(notes(['p3', 'n1', 'p7']), 'n1', knows)).toEqual(notes(['p3', 'p7']));
    // With room, nothing is dropped.
    expect(pinToggled(notes(['p3']), 'n1', knows)).toEqual(notes(['p3', 'n1']));
  });

  it('prunes through the hook, asking every source', () => {
    const { workspace, settings } = fakeWorkspace({
      [QUICK_ACCESS_SETTING]: [
        ...Array.from({ length: MAX_BOOKMARKS - 1 }, (_, i) => `n${i}`),
        'gone',
      ],
    });
    let quick: QuickAccess | null = null;
    const Probe = () => {
      quick = useQuickAccess();
      return null;
    };
    renderToString(
      <InStandIn notes={fakeNotes(list, (id) => id !== 'gone')} workspace={workspace}>
        <Probe />
      </InStandIn>,
    );
    expect(quick!.toggle('fresh')).toBe(true);
    expect(settings[QUICK_ACCESS_SETTING]).toHaveLength(MAX_BOOKMARKS);
    expect(settings[QUICK_ACCESS_SETTING]).not.toContain('gone');
    expect((settings[QUICK_ACCESS_SETTING] as string[]).at(-1)).toBe('fresh');
  });
});

function fakeNotes(
  list: NoteListEntry[],
  knows: (id: string) => boolean | null = (id) => list.some((entry) => entry.id === id),
): Notes {
  return {
    subscribe: () => () => undefined,
    list: () => list,
    entry: (id: string) => list.find((entry) => entry.id === id),
    knows,
  } as unknown as Notes;
}

function fakeWorkspace(initial: Record<string, unknown>) {
  const settings: Record<string, unknown> = { ...initial };
  const state = { loaded: true, snapshot: { folders: [], notes: [] } };
  const workspace = {
    subscribe: () => () => undefined,
    getState: () => state,
    settings: () => ({ ...settings }),
    setSetting: (key: string, value: unknown) => {
      settings[key] = value;
    },
  } as unknown as Workspace;
  return { workspace, settings };
}
