import { describe, expect, it, vi } from 'vitest';
import type { KeyValueStore } from '../../src/key-value';
import type { HistoryDriver } from '../../src/router';
import { TabsController, type TabsHistoryHost } from '../../src/tabs/controller';
import { activePath, currentEntry } from '../../src/tabs/state';

function memoryStore(): KeyValueStore & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

interface AddressWrite {
  readonly path: string;
  readonly mode: 'push' | 'replace';
  readonly index: number;
}

function fakeHistoryHost(initialIndex = 0, initialLocation = '/') {
  let location = initialLocation;
  let driver: HistoryDriver | null = null;
  const writes: AddressWrite[] = [];
  const popListeners = new Set<(state: unknown) => void>();
  const hideListeners = new Set<() => void>();

  const host: TabsHistoryHost = {
    currentIndex: (state) => {
      if (
        typeof state === 'object' &&
        state !== null &&
        typeof (state as Record<string, unknown>)['penmossIndex'] === 'number'
      ) {
        return (state as Record<string, number>)['penmossIndex']!;
      }
      return initialIndex;
    },
    currentLocation: () => location,
    writeAddress: (path, mode, index) => {
      location = path;
      writes.push({ path, mode, index });
    },
    bindDriver: (next) => {
      driver = next;
    },
    onPopState: (listener) => {
      popListeners.add(listener);
      return () => popListeners.delete(listener);
    },
    onPageHide: (listener) => {
      hideListeners.add(listener);
      return () => hideListeners.delete(listener);
    },
  };

  return {
    host,
    writes,
    getDriver: () => driver,
    setLocation: (next: string) => {
      location = next;
    },
    pop: (state: unknown) => {
      for (const listener of popListeners) listener(state);
    },
    hide: () => {
      for (const listener of hideListeners) listener();
    },
    listenerCounts: () => ({ pop: popListeners.size, hide: hideListeners.size }),
  };
}

function sequenceIds(prefix = 'id'): () => string {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

describe('TabsController (injectable host and explicit pane groups)', () => {
  it('drives history writes, popstate stepping, and unmarked popstate without DOM globals', () => {
    const store = memoryStore();
    const fake = fakeHistoryHost(3);
    const tabs = new TabsController({
      storage: store,
      ids: sequenceIds('t'),
      location: '/notes/01NOTEAAAAAAAAAAAAAAAAAAAA',
      host: fake.host,
    });

    const detach = tabs.attach();
    expect(fake.getDriver()).toBe(tabs);
    expect(fake.writes).toEqual([
      { path: '/notes/01NOTEAAAAAAAAAAAAAAAAAAAA', mode: 'replace', index: 3 },
    ]);

    tabs.navigate('/notes/01NOTEBBBBBBBBBBBBBBBBBBBB', false);
    tabs.navigate('/notes/01NOTECCCCCCCCCCCCCCCCCCCC', false);
    expect(fake.writes.slice(1)).toEqual([
      { path: '/notes/01NOTEBBBBBBBBBBBBBBBBBBBB', mode: 'push', index: 4 },
      { path: '/notes/01NOTECCCCCCCCCCCCCCCCCCCC', mode: 'push', index: 5 },
    ]);
    expect(tabs.place()).toEqual({ back: true, forward: false });
    expect(tabs.target(-1)).toBe('/notes/01NOTEBBBBBBBBBBBBBBBBBBBB');

    // Browser Back by two entries steps the active tab back two entries and rewrites address.
    fake.pop({ penmossIndex: 3 });
    expect(activePath(tabs.getState())).toBe('/notes/01NOTEAAAAAAAAAAAAAAAAAAAA');
    expect(tabs.place()).toEqual({ back: false, forward: true });
    expect(tabs.target(1)).toBe('/notes/01NOTEBBBBBBBBBBBBBBBBBBBB');

    // Browser Forward one entry steps forward cleanly.
    fake.pop({ penmossIndex: 4 });
    expect(activePath(tabs.getState())).toBe('/notes/01NOTEBBBBBBBBBBBBBBBBBBBB');

    // Unmarked popstate (external pushState) navigates to host.currentLocation().
    fake.setLocation('/notes/01NOTEDDDDDDDDDDDDDDDDDDDD');
    fake.pop(null);
    expect(activePath(tabs.getState())).toBe('/notes/01NOTEDDDDDDDDDDDDDDDDDDDD');

    detach();
    expect(fake.getDriver()).toBeNull();
    expect(fake.listenerCounts()).toEqual({ pop: 0, hide: 0 });
  });

  it('skips trashed notes during back/forward and target queries', () => {
    const fake = fakeHistoryHost();
    const tabs = new TabsController({
      storage: null,
      ids: sequenceIds('g'),
      location: '/notes/01NOTEAAAAAAAAAAAAAAAAAAAA',
      host: fake.host,
    });
    tabs.navigate('/notes/01NOTEBBBBBBBBBBBBBBBBBBBB', false);
    tabs.navigate('/notes/01NOTECCCCCCCCCCCCCCCCCCCC', false);
    tabs.setGone((id) => id === '01NOTEBBBBBBBBBBBBBBBBBBBB');

    expect(tabs.target(-1)).toBe('/notes/01NOTEAAAAAAAAAAAAAAAAAAAA');
    tabs.back();
    expect(activePath(tabs.getState())).toBe('/notes/01NOTEAAAAAAAAAAAAAAAAAAAA');
    expect(tabs.target(1)).toBe('/notes/01NOTECCCCCCCCCCCCCCCCCCCC');
  });

  it('operates on explicit pane groups without GroupTabs wrappers', () => {
    const fake = fakeHistoryHost();
    const tabs = new TabsController({
      storage: null,
      ids: sequenceIds('p'),
      location: '/notes/01NOTEAAAAAAAAAAAAAAAAAAAA',
      host: fake.host,
    });
    const firstGroup = tabs.getLayout().focused;
    tabs.navigate('/notes/01NOTEBBBBBBBBBBBBBBBBBBBB', false);
    tabs.split('row');

    const panes = tabs.panes();
    expect(panes).toHaveLength(2);
    const secondGroup = panes[1]!;
    expect(tabs.getLayout().focused).toBe(secondGroup);
    expect(tabs.lastSplit().groups).toEqual([firstGroup, secondGroup]);

    // Splitting duplicates the active tab's history into the new pane; opening a fresh tab in
    // secondGroup gives the two panes distinct back targets.
    expect(tabs.target(-1, firstGroup)).toBe('/notes/01NOTEAAAAAAAAAAAAAAAAAAAA');
    expect(tabs.target(-1, secondGroup)).toBe('/notes/01NOTEAAAAAAAAAAAAAAAAAAAA');
    tabs.open('/notes/01NOTEEEEEEEEEEEEEEEEEEEE', false, secondGroup);
    expect(tabs.target(-1, firstGroup)).toBe('/notes/01NOTEAAAAAAAAAAAAAAAAAAAA');
    expect(tabs.target(-1, secondGroup)).toBeNull();

    // Opening in an explicit non-focused group focuses that group and adds the tab there.
    tabs.open('/notes/01NOTECCCCCCCCCCCCCCCCCCCC', false, firstGroup);
    expect(tabs.getLayout().focused).toBe(firstGroup);
    expect(activePath(tabs.getGroupState(firstGroup))).toBe('/notes/01NOTECCCCCCCCCCCCCCCCCCCC');

    // openAt targets an explicit group and inserts at the requested position.
    tabs.openAt('/notes/01NOTEDDDDDDDDDDDDDDDDDDDD', 0, secondGroup);
    expect(tabs.getLayout().focused).toBe(secondGroup);
    const secondTabs = tabs.getGroupState(secondGroup).tabs;
    expect(currentEntry(secondTabs[0]!).path).toBe('/notes/01NOTEDDDDDDDDDDDDDDDDDDDD');

    // Moving a tab to another group via move(id, to, group) transfers it across panes.
    const movedTabId = secondTabs[0]!.id;
    tabs.move(movedTabId, 0, firstGroup);
    expect(tabs.getGroupState(firstGroup).tabs[0]!.id).toBe(movedTabId);
    expect(tabs.getGroupState(secondGroup).tabs.some((tab) => tab.id === movedTabId)).toBe(false);

    // askNewTab focuses the requested group and queues the picker ask once.
    tabs.askNewTab(secondGroup);
    expect(tabs.getLayout().focused).toBe(secondGroup);
    expect(tabs.takeNewTabAsk()).toBe(true);
    expect(tabs.takeNewTabAsk()).toBe(false);

    // closePane collapses back to one pane.
    tabs.closePane(secondGroup);
    expect(tabs.paneCount()).toBe(1);
    expect(tabs.getLayout().focused).toBe(firstGroup);
  });

  it('persists on pagehide and stops writing after closeWindow()', () => {
    const store = memoryStore();
    const fake = fakeHistoryHost();
    const tabs = new TabsController({
      storage: store,
      ids: sequenceIds('s'),
      location: '/notes/01NOTEAAAAAAAAAAAAAAAAAAAA',
      host: fake.host,
    });
    const detach = tabs.attach();
    tabs.open('/notes/01NOTEBBBBBBBBBBBBBBBBBBBB', false);

    fake.hide();
    expect(store.values.size).toBeGreaterThan(0);

    // Restoring in a new controller recovers both tabs.
    const restored = new TabsController({
      storage: store,
      ids: sequenceIds('r'),
      location: '/',
      host: fakeHistoryHost().host,
    });
    expect(restored.restored).toBe(true);
    expect(restored.getState().tabs).toHaveLength(2);

    // After closeWindow(), later mutations and pagehide never overwrite storage.
    const spy = vi.spyOn(store, 'setItem');
    tabs.closeWindow();
    spy.mockClear();
    tabs.open('/notes/01NOTECCCCCCCCCCCCCCCCCCCC', false);
    fake.hide();
    tabs.flush();
    expect(spy).not.toHaveBeenCalled();

    detach();
  });
});
