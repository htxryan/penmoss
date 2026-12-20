import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoteListEntry } from '../../src/notes/list';
import type { Notes } from '../../src/notes/service';
import { TagPane, TAGS_COLLAPSED_KEY } from '../../src/tags/TagPane';
import type { Workspace } from '../../src/workspace/service';
import { memoryStorage } from './support/memory-storage';
import { InStandIn } from './support/one-source';

function fakeNotes(list: NoteListEntry[]): Notes {
  return {
    subscribe: () => () => undefined,
    list: () => list,
    knows: (id: string) => list.some((entry) => entry.id === id),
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the Tags panel (T51, A934)', () => {
  const renderPane = () =>
    renderToString(
      <InStandIn notes={fakeNotes([])} workspace={fakeWorkspace({}).workspace}>
        <TagPane />
      </InStandIn>,
    );

  it('has a toggle for a heading, open by default', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const html = renderPane();
    expect(html).toMatch(/<h2 class="sb-section-title"><button[^>]*aria-expanded="true"/);
    expect(html).toContain('data-icon="chevD"');
    expect(html).toContain('id="tag-pane-body"');
  });

  it('stays collapsed on this device once collapsed', () => {
    vi.stubGlobal('localStorage', memoryStorage({ [TAGS_COLLAPSED_KEY]: '1' }));
    expect(TAGS_COLLAPSED_KEY).toBe('penmoss.sidebar.tags');
    const html = renderPane();
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-icon="chevR"');
    expect(html).not.toContain('id="tag-pane-body"');
  });
});
