/**
 * The main window's tabs across restarts (PEN-140, A1496): the whole state, the closed list
 * too, under `penmoss.tabs.main` in this device's storage. A saved value is read as data from an
 * older or newer Penmoss, or a damaged one: anything off is left out, and nothing usable reads as
 * no saved tabs (the window then opens as before, on the last note opened).
 *
 * Version 2 (PEN-368) keeps the panes: the split tree, each pane's tabs as version 1 kept the
 * window's, the focused pane and the stacked ones. A version 1 value reads as one pane.
 */
import type { KeyValueStore } from '../shell/key-value';
import {
  MAX_CLOSED,
  MAX_ENTRIES,
  MAX_SAVED,
  type ClosedTab,
  type Entry,
  type PanelState,
  type Tab,
  type TabsState,
} from './state';
import { isRecord } from '@penmoss/core/guards';
import {
  groupOrder,
  MAX_GROUPS,
  settleLayout,
  singleLayout,
  type LayoutNode,
  type LayoutState,
} from './layout';

/** The key of the main window's tabs; a second main window would need its own (A1496). */
export const TABS_KEY = 'penmoss.tabs.main';

const VERSION = 1;

/** The state as saved: at most 50 tabs, pinned first (they are first in the strip anyway). */
export function serialise(state: TabsState): string {
  const pinned = state.tabs.filter((tab) => tab.pinned);
  const rest = state.tabs.filter((tab) => !tab.pinned);
  const tabs = [...pinned, ...rest].slice(0, MAX_SAVED);
  const active = tabs.some((tab) => tab.id === state.active) ? state.active : tabs[0]?.id;
  return JSON.stringify({
    v: VERSION,
    active,
    tabs: tabs.map(saveTab),
    closed: state.closed.slice(-MAX_CLOSED).map((item) => ({
      position: item.position,
      tab: saveTab(item.tab),
    })),
  });
}

function saveTab(tab: Tab): unknown {
  return {
    id: tab.id,
    pinned: tab.pinned,
    index: tab.index,
    entries: tab.entries.map((item) => ({
      path: item.path,
      scrollTop: Math.round(item.scrollTop),
      ...(item.panel ? { panel: item.panel } : {}),
    })),
  };
}

/** An in-app path: `/…`, never `//host`, and not too long. */
const isPath = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 2048 && /^\/(?![/\\])/.test(value);

function readPanel(value: unknown): PanelState | undefined {
  if (!isRecord(value)) return undefined;
  const { open, tab } = value;
  if (typeof open !== 'boolean' || typeof tab !== 'string' || tab.length > 40) return undefined;
  return { open, tab };
}

function readEntry(value: unknown): Entry | null {
  if (!isRecord(value) || !isPath(value['path'])) return null;
  const scroll = value['scrollTop'];
  const scrollTop =
    typeof scroll === 'number' && Number.isFinite(scroll) && scroll > 0 ? scroll : 0;
  const panel = readPanel(value['panel']);
  return { path: value['path'], scrollTop, ...(panel ? { panel } : {}) };
}

function readTab(value: unknown): Tab | null {
  if (!isRecord(value)) return null;
  const { id, pinned, index, entries } = value;
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return null;
  if (!Array.isArray(entries)) return null;
  const read = entries
    .slice(-MAX_ENTRIES)
    .map(readEntry)
    .filter((item): item is Entry => item !== null);
  if (read.length === 0) return null;
  const at = typeof index === 'number' && Number.isInteger(index) ? index : read.length - 1;
  return {
    id,
    pinned: pinned === true,
    entries: read,
    index: Math.min(Math.max(at, 0), read.length - 1),
  };
}

/** The saved state, or null when there is none worth showing. */
export function parse(raw: string | null): TabsState | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || value['v'] !== VERSION || !Array.isArray(value['tabs'])) return null;
  const seen = new Set<string>();
  const tabs: Tab[] = [];
  for (const item of value['tabs'].slice(0, MAX_SAVED)) {
    const tab = readTab(item);
    if (!tab || seen.has(tab.id)) continue;
    seen.add(tab.id);
    tabs.push(tab);
  }
  if (tabs.length === 0) return null;
  // Pinned ones first, whatever the value says.
  const ordered = [...tabs.filter((tab) => tab.pinned), ...tabs.filter((tab) => !tab.pinned)];
  const active =
    typeof value['active'] === 'string' && seen.has(value['active'])
      ? value['active']
      : ordered[0]!.id;
  const closed: ClosedTab[] = [];
  if (Array.isArray(value['closed'])) {
    for (const item of value['closed'].slice(-MAX_CLOSED)) {
      if (!isRecord(item)) continue;
      const tab = readTab(item['tab']);
      const position = item['position'];
      if (!tab || seen.has(tab.id)) continue;
      if (typeof position !== 'number' || !Number.isInteger(position) || position < 0) continue;
      seen.add(tab.id);
      closed.push({ tab, position });
    }
  }
  return { tabs: ordered, active, closed };
}

/** One pane's saved tabs (version 1's value, without its `v`). */
function groupValue(state: TabsState): unknown {
  const value = JSON.parse(serialise(state)) as Record<string, unknown>;
  delete value['v'];
  return value;
}

const LAYOUT_VERSION = 2;
/** How deep a saved tree may nest: MAX_GROUPS panes need at most MAX_GROUPS - 1 splits. */
const MAX_DEPTH = MAX_GROUPS;

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 64;

function saveNode(node: LayoutNode): unknown {
  if (node.kind === 'group') return { kind: 'group', id: node.id };
  return {
    kind: 'split',
    id: node.id,
    direction: node.direction,
    ratio: Math.round(node.ratio * 1000) / 1000,
    first: saveNode(node.first),
    second: saveNode(node.second),
  };
}

function readNode(value: unknown, depth = 0): LayoutNode | null {
  if (!isRecord(value) || depth > MAX_DEPTH) return null;
  if (value['kind'] === 'group')
    return isId(value['id']) ? { kind: 'group', id: value['id'] } : null;
  if (value['kind'] !== 'split' || !isId(value['id'])) return null;
  const direction = value['direction'];
  if (direction !== 'row' && direction !== 'column') return null;
  const ratio =
    typeof value['ratio'] === 'number' && Number.isFinite(value['ratio']) ? value['ratio'] : 0.5;
  const first = readNode(value['first'], depth + 1);
  const second = readNode(value['second'], depth + 1);
  // A broken half: the other half stands for the split.
  if (!first || !second) return first ?? second;
  return {
    kind: 'split',
    id: value['id'],
    direction,
    ratio: Math.min(0.85, Math.max(0.15, ratio)),
    first,
    second,
  };
}

/**
 * The panes as saved (version 2). `withClosed: false` leaves the closed tabs out (a saved
 * workspace, PEN-374, keeps only what is open).
 */
export function layoutValue(
  layout: LayoutState,
  options: { readonly withClosed?: boolean } = {},
): Record<string, unknown> {
  const order = groupOrder(layout.tree);
  const groups: Record<string, unknown> = {};
  for (const id of order) {
    const tabs = layout.groups[id];
    if (!tabs) continue;
    groups[id] = groupValue(options.withClosed === false ? { ...tabs, closed: [] } : tabs);
  }
  return {
    v: LAYOUT_VERSION,
    focused: layout.focused,
    tree: saveNode(layout.tree),
    groups,
    stacked: layout.stacked.filter((id) => order.includes(id)),
  };
}

export function serialiseLayout(layout: LayoutState): string {
  return JSON.stringify(layoutValue(layout));
}

/** A saved layout read back, version 1 or 2; null when nothing usable is there. */
export function readLayoutValue(value: unknown): LayoutState | null {
  if (!isRecord(value)) return null;
  if (value['v'] === VERSION) {
    const tabs = parse(JSON.stringify(value));
    return tabs ? singleLayout(tabs) : null;
  }
  if (value['v'] !== LAYOUT_VERSION || !isRecord(value['groups'])) return null;
  const tree = readNode(value['tree']);
  if (!tree) return null;
  const groups: Record<string, TabsState> = {};
  for (const id of groupOrder(tree)) {
    const group = value['groups'][id];
    if (!isRecord(group)) continue;
    const tabs = parse(JSON.stringify({ ...group, v: VERSION }));
    if (tabs) groups[id] = tabs;
  }
  const present = Object.keys(groups);
  if (present.length === 0) return null;
  const focused =
    isId(value['focused']) && groups[value['focused']] ? value['focused'] : present[0]!;
  const stacked = Array.isArray(value['stacked'])
    ? value['stacked'].filter((id): id is string => isId(id) && groups[id] !== undefined)
    : [];
  return settleLayout({ tree, groups, focused, stacked });
}

/** The saved layout, or null when there is none worth showing. */
export function parseLayout(raw: string | null): LayoutState | null {
  if (raw === null) return null;
  try {
    return readLayoutValue(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function loadLayout(storage: KeyValueStore | null): LayoutState | null {
  try {
    return parseLayout(storage?.getItem(TABS_KEY) ?? null);
  } catch {
    return null;
  }
}

export function saveLayout(storage: KeyValueStore | null, layout: LayoutState): void {
  try {
    storage?.setItem(TABS_KEY, serialiseLayout(layout));
  } catch {
    // Full or private: the tabs are this session's only.
  }
}

/** The focused pane's saved tabs (as version 1 read them). */
export function load(storage: KeyValueStore | null): TabsState | null {
  const layout = loadLayout(storage);
  return layout ? (layout.groups[layout.focused] ?? null) : null;
}

/** Saves one pane's tabs as the window's (version 1). */
export function save(storage: KeyValueStore | null, state: TabsState): void {
  try {
    storage?.setItem(TABS_KEY, serialise(state));
  } catch {
    // Full or private: the tabs are this session's only.
  }
}
