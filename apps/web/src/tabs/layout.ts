/**
 * The main window's panes (PEN-368): a tree of splits whose leaves are tab groups, each group
 * the tab state of state.ts as it was before panes (its tabs, its active tab, its closed tabs).
 * One group is focused: the address, Back and Forward, and every command follow it. A plain
 * value changed by pure functions, as state.ts is (test/unit/tabs-layout.test.ts).
 *
 * - Split Right or Split Down copies a group's tab into a new group beside or below it.
 * - A group left with no tab (its last one closed, or moved to another pane) goes, and its
 *   sibling takes its room. The last group never goes: it is the window's tabs, as before.
 * - A pane's tabs can be stacked (PEN-368): side by side, each with its title on a spine.
 */
import {
  activeTab,
  closeTab,
  currentEntry,
  initialState,
  isBareHome,
  noteIdOfPath,
  randomId,
  settle,
  type ClosedTab,
  type IdMaker,
  type Tab,
  type TabsState,
} from './state';

/** `row`: side by side (Split Right). `column`: one above the other (Split Down). */
export type SplitDirection = 'row' | 'column';

export type LayoutNode =
  | { readonly kind: 'group'; readonly id: string }
  | {
      readonly kind: 'split';
      readonly id: string;
      readonly direction: SplitDirection;
      /** The first child's share of the split, 0.15–0.85. */
      readonly ratio: number;
      readonly first: LayoutNode;
      readonly second: LayoutNode;
    };

export interface LayoutState {
  readonly tree: LayoutNode;
  readonly groups: Readonly<Record<string, TabsState>>;
  /** The group the address and the commands follow. */
  readonly focused: string;
  /** The groups whose tabs are stacked (PEN-368), in no order. */
  readonly stacked: readonly string[];
}

/** A divider can't make either side smaller than this share. */
export const MIN_RATIO = 0.15;
export const MAX_RATIO = 0.85;
/** How many panes a window holds at most: past that, a split does nothing. */
export const MAX_GROUPS = 8;

const clampRatio = (ratio: number): number =>
  Number.isFinite(ratio) ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio)) : 0.5;

/** One pane holding `tabs`. */
export function singleLayout(tabs: TabsState, ids: IdMaker = randomId): LayoutState {
  const id = ids();
  return { tree: { kind: 'group', id }, groups: { [id]: tabs }, focused: id, stacked: [] };
}

/** One pane with one tab showing `path` (Home by default). */
export function initialLayout(ids: IdMaker = randomId, path?: string): LayoutState {
  return singleLayout(initialState(ids, path), ids);
}

/** The groups' ids in the order the panes read: left to right, top to bottom. */
export function groupOrder(node: LayoutNode): string[] {
  return node.kind === 'group' ? [node.id] : [...groupOrder(node.first), ...groupOrder(node.second)];
}

export const groupCount = (layout: LayoutState): number => groupOrder(layout.tree).length;

/** The focused group's tabs. */
export function focusedTabs(layout: LayoutState): TabsState {
  return layout.groups[layout.focused] ?? layout.groups[groupOrder(layout.tree)[0]!]!;
}

/** The group holding tab `tabId`, or null. */
export function groupOfTab(layout: LayoutState, tabId: string): string | null {
  for (const id of groupOrder(layout.tree)) {
    if (layout.groups[id]?.tabs.some((tab) => tab.id === tabId)) return id;
  }
  return null;
}

export const isStacked = (layout: LayoutState, group: string): boolean =>
  layout.stacked.includes(group);

function mapTree(node: LayoutNode, change: (node: LayoutNode) => LayoutNode | null): LayoutNode {
  const own = change(node);
  if (own) return own;
  if (node.kind === 'group') return node;
  const first = mapTree(node.first, change);
  const second = mapTree(node.second, change);
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

/** The tree without group `id`: its sibling takes its parent's place. */
function withoutGroup(node: LayoutNode, id: string): LayoutNode {
  if (node.kind === 'group') return node;
  if (node.first.kind === 'group' && node.first.id === id) return node.second;
  if (node.second.kind === 'group' && node.second.id === id) return node.first;
  const first = withoutGroup(node.first, id);
  const second = withoutGroup(node.second, id);
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

/** The group nearest to where `id` was once it goes: its sibling's first pane. */
function neighbourOf(node: LayoutNode, id: string): string | null {
  if (node.kind === 'group') return null;
  const isIt = (child: LayoutNode) => child.kind === 'group' && child.id === id;
  if (isIt(node.first)) return groupOrder(node.second)[0]!;
  if (isIt(node.second)) {
    const order = groupOrder(node.first);
    return order[order.length - 1]!;
  }
  return neighbourOf(node.first, id) ?? neighbourOf(node.second, id);
}

/**
 * Takes group `id` out (it has no tab left, or Close Pane): its sibling takes its room, and the
 * focus goes there if it was here. Its closed tabs join the group that takes the focus, so
 * Reopen Closed Tab still finds them. The last group stays.
 */
export function removeGroup(layout: LayoutState, id: string, gone: readonly ClosedTab[] = []): LayoutState {
  if (!layout.groups[id] || groupCount(layout) <= 1) return layout;
  const neighbour = neighbourOf(layout.tree, id)!;
  const tree = withoutGroup(layout.tree, id);
  const focused = layout.focused === id ? neighbour : layout.focused;
  const removed = layout.groups[id]!;
  const groups: Record<string, TabsState> = {};
  for (const [key, value] of Object.entries(layout.groups)) {
    if (key === id) continue;
    groups[key] = value;
  }
  const heir = groups[focused]!;
  const closed = [...heir.closed, ...removed.closed, ...gone].slice(-20);
  groups[focused] = { ...heir, closed };
  return { tree, groups, focused, stacked: layout.stacked.filter((item) => item !== id) };
}

/**
 * Group `id`'s tabs changed by `change`. A group left on a bare Home (its last tab closed, or
 * gone to Home) goes when there are others: a pane is never empty.
 */
export function withGroup(
  layout: LayoutState,
  id: string,
  change: (tabs: TabsState) => TabsState,
  ids: IdMaker = randomId,
): LayoutState {
  const before = layout.groups[id];
  if (!before) return layout;
  const after = change(before);
  if (after === before) return layout;
  const next: LayoutState = { ...layout, groups: { ...layout.groups, [id]: settle(after, ids) } };
  if (groupCount(next) > 1 && isBareHome(next.groups[id]!)) return removeGroup(next, id);
  return next;
}

/** The focused group's tabs changed by `change` (every command of the tabs, the address). */
export function withFocused(
  layout: LayoutState,
  change: (tabs: TabsState) => TabsState,
  ids: IdMaker = randomId,
): LayoutState {
  return withGroup(layout, layout.focused, change, ids);
}

export function focusGroup(layout: LayoutState, id: string): LayoutState {
  return layout.focused === id || !layout.groups[id] ? layout : { ...layout, focused: id };
}

/** The next (1) or previous (-1) pane in reading order, wrapping round (Focus Next Pane). */
export function cycleFocus(layout: LayoutState, delta: 1 | -1): LayoutState {
  const order = groupOrder(layout.tree);
  if (order.length < 2) return layout;
  const at = order.indexOf(layout.focused);
  return focusGroup(layout, order[(at + delta + order.length) % order.length]!);
}

/** A copy of tab `source` with a new id, unpinned, its history kept (Split Right's new tab). */
function copyTab(source: Tab, ids: IdMaker): Tab {
  return { id: ids(), pinned: false, entries: source.entries, index: source.index };
}

/**
 * Splits group `id` (Split Right: `row`; Split Down: `column`): a new pane after it shows a copy
 * of tab `tabId` (its active tab by default), and takes the focus. A pane on a bare Home has
 * nothing to show twice, and a window already holding MAX_GROUPS panes splits no further.
 */
export function splitGroup(
  layout: LayoutState,
  id: string,
  direction: SplitDirection,
  options: { readonly tabId?: string; readonly ids?: IdMaker } = {},
): LayoutState {
  const ids = options.ids ?? randomId;
  const group = layout.groups[id];
  if (!group || isBareHome(group) || groupCount(layout) >= MAX_GROUPS) return layout;
  const source = options.tabId
    ? group.tabs.find((tab) => tab.id === options.tabId)
    : activeTab(group);
  if (!source) return layout;
  const copy = copyTab(source, ids);
  const groupId = ids();
  const tabs: TabsState = { tabs: [copy], active: copy.id, closed: [] };
  return placeBeside(layout, id, groupId, tabs, direction, 'after', ids);
}

/** Puts a new group beside `target`, before or after it, focused. */
function placeBeside(
  layout: LayoutState,
  target: string,
  groupId: string,
  tabs: TabsState,
  direction: SplitDirection,
  side: 'before' | 'after',
  ids: IdMaker,
): LayoutState {
  const leaf: LayoutNode = { kind: 'group', id: groupId };
  const tree = mapTree(layout.tree, (node) => {
    if (node.kind !== 'group' || node.id !== target) return null;
    return {
      kind: 'split',
      id: ids(),
      direction,
      ratio: 0.5,
      first: side === 'after' ? node : leaf,
      second: side === 'after' ? leaf : node,
    };
  });
  return { ...layout, tree, groups: { ...layout.groups, [groupId]: tabs }, focused: groupId };
}

/** Tab `tabId` taken out of its group with nothing remembered (it moves, it doesn't close). */
function takeTab(
  layout: LayoutState,
  tabId: string,
): { readonly layout: LayoutState; readonly tab: Tab; readonly from: string } | null {
  const from = groupOfTab(layout, tabId);
  if (from === null) return null;
  const group = layout.groups[from]!;
  const tab = group.tabs.find((item) => item.id === tabId)!;
  const rest = group.tabs.filter((item) => item.id !== tabId);
  if (rest.length === 0) {
    // Its only tab: the group goes (or, the last group, the window is left bare).
    const bare = closeTab(group, tabId);
    const next = { ...layout, groups: { ...layout.groups, [from]: { ...bare, closed: group.closed } } };
    return { layout: groupCount(next) > 1 ? removeGroup(next, from) : next, tab, from };
  }
  const at = group.tabs.indexOf(tab);
  const active =
    group.active === tabId ? (rest[at] ?? rest[at - 1] ?? rest[0]!).id : group.active;
  const groups = { ...layout.groups, [from]: { ...group, tabs: rest, active } };
  return { layout: { ...layout, groups }, tab, from };
}

/** Tab `tab` put into group `to` at `at` (its end by default), active there, `to` focused. */
function putTab(layout: LayoutState, to: string, tab: Tab, at?: number): LayoutState {
  const group = layout.groups[to];
  if (!group) return layout;
  // A bare Home has no tab to keep: the moved one takes its place.
  const base = isBareHome(group) ? [] : group.tabs;
  const pinned = base.filter((item) => item.pinned).length;
  const plain: Tab = { id: tab.id, pinned: tab.pinned, entries: tab.entries, index: tab.index };
  const index = tab.pinned
    ? Math.min(at ?? pinned, pinned)
    : Math.min(Math.max(at ?? base.length, pinned), base.length);
  const tabs = [...base.slice(0, index), plain, ...base.slice(index)];
  return {
    ...layout,
    groups: { ...layout.groups, [to]: { ...group, tabs, active: plain.id } },
    focused: to,
  };
}

/**
 * Moves tab `tabId` into group `to` at `at` (a tab dragged onto another pane's strip, Move Tab
 * to Next Pane): active there, and that pane focused. Its old pane closes if it was its last tab.
 */
export function moveTabToGroup(
  layout: LayoutState,
  tabId: string,
  to: string,
  at?: number,
): LayoutState {
  const from = groupOfTab(layout, tabId);
  if (from === null || !layout.groups[to]) return layout;
  if (from === to) return layout;
  const taken = takeTab(layout, tabId);
  if (!taken || !taken.layout.groups[to]) return layout;
  return putTab(taken.layout, to, taken.tab, at);
}

/**
 * Moves tab `tabId` into a new pane beside group `target` (a tab dropped on a pane's edge). A
 * group's only tab dropped on its own pane stays where it is.
 */
export function moveTabToSplit(
  layout: LayoutState,
  tabId: string,
  target: string,
  direction: SplitDirection,
  side: 'before' | 'after',
  ids: IdMaker = randomId,
): LayoutState {
  const from = groupOfTab(layout, tabId);
  if (from === null || !layout.groups[target]) return layout;
  if (from === target && layout.groups[from]!.tabs.length === 1) return layout;
  if (groupCount(layout) >= MAX_GROUPS) return layout;
  const taken = takeTab(layout, tabId);
  if (!taken || !taken.layout.groups[target]) return layout;
  const tab = taken.tab;
  const plain: Tab = { id: tab.id, pinned: false, entries: tab.entries, index: tab.index };
  return placeBeside(
    taken.layout,
    target,
    ids(),
    { tabs: [plain], active: plain.id, closed: [] },
    direction,
    side,
    ids,
  );
}

/** The next pane after `group` in reading order (wrapping), or null with one pane. */
export function nextGroup(layout: LayoutState, group: string): string | null {
  const order = groupOrder(layout.tree);
  if (order.length < 2) return null;
  return order[(order.indexOf(group) + 1) % order.length]!;
}

/** Close Pane: its tabs go to the closed list (⇧⌘T brings them back), its sibling takes its room. */
export function closeGroup(layout: LayoutState, id: string): LayoutState {
  const group = layout.groups[id];
  if (!group || groupCount(layout) <= 1) return layout;
  const gone: ClosedTab[] = isBareHome(group)
    ? []
    : group.tabs.map((tab, position) => ({ tab, position }));
  return removeGroup(layout, id, gone);
}

/** Split `splitId`'s divider moved: its first side's share, kept between 15% and 85%. */
export function setRatio(layout: LayoutState, splitId: string, ratio: number): LayoutState {
  const clamped = clampRatio(ratio);
  let changed = false;
  const tree = mapTree(layout.tree, (node) => {
    if (node.kind !== 'split' || node.id !== splitId) return null;
    if (node.ratio === clamped) return node;
    changed = true;
    return { ...node, ratio: clamped };
  });
  return changed ? { ...layout, tree } : layout;
}

/** Stack Tabs on (or off) for group `id`. */
export function setStacked(layout: LayoutState, id: string, on: boolean): LayoutState {
  if (!layout.groups[id] || isStacked(layout, id) === on) return layout;
  const stacked = on
    ? [...layout.stacked, id]
    : layout.stacked.filter((item) => item !== id);
  return { ...layout, stacked };
}

/** Where a pane sits in the window, as shares of it (0–1). */
export interface PaneRect {
  readonly group: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A split's divider: where it is, and the span it divides (for dragging it). */
export interface DividerRect {
  readonly split: string;
  readonly direction: SplitDirection;
  readonly ratio: number;
  /** The divider's line: at `x` (row) or `y` (column), from `start` for `length`. */
  readonly x: number;
  readonly y: number;
  readonly length: number;
  /** The split's own box along its direction: where it starts and how long it is. */
  readonly origin: number;
  readonly span: number;
}

/** Every pane's rectangle and every divider, from the tree. */
export function paneRects(tree: LayoutNode): { panes: PaneRect[]; dividers: DividerRect[] } {
  const panes: PaneRect[] = [];
  const dividers: DividerRect[] = [];
  const walk = (node: LayoutNode, x: number, y: number, width: number, height: number) => {
    if (node.kind === 'group') {
      panes.push({ group: node.id, x, y, width, height });
      return;
    }
    if (node.direction === 'row') {
      const first = width * node.ratio;
      walk(node.first, x, y, first, height);
      walk(node.second, x + first, y, width - first, height);
      dividers.push({
        split: node.id,
        direction: 'row',
        ratio: node.ratio,
        x: x + first,
        y,
        length: height,
        origin: x,
        span: width,
      });
    } else {
      const first = height * node.ratio;
      walk(node.first, x, y, width, first);
      walk(node.second, x, y + first, width, height - first);
      dividers.push({
        split: node.id,
        direction: 'column',
        ratio: node.ratio,
        x,
        y: y + first,
        length: width,
        origin: y,
        span: height,
      });
    }
  };
  walk(tree, 0, 0, 1, 1);
  return { panes, dividers };
}

/** Every group changed by `change` (a note moved, closed or unknown, in every pane). */
export function mapGroups(
  layout: LayoutState,
  change: (tabs: TabsState, id: string) => TabsState,
): LayoutState {
  let changed = false;
  const groups: Record<string, TabsState> = {};
  for (const [id, tabs] of Object.entries(layout.groups)) {
    const next = change(tabs, id);
    if (next !== tabs) changed = true;
    groups[id] = next;
  }
  if (!changed) return layout;
  let next: LayoutState = { ...layout, groups };
  // A pane emptied by it goes, as when its last tab closes.
  for (const id of groupOrder(next.tree)) {
    if (groupCount(next) > 1 && isBareHome(next.groups[id]!)) next = removeGroup(next, id);
  }
  return next;
}

/**
 * The tab showing the note `path` opens, in the focused pane first, then the others in reading
 * order; null when no pane shows it.
 */
export function paneShowing(
  layout: LayoutState,
  noteId: string,
): { readonly group: string; readonly tab: string } | null {
  const order = [layout.focused, ...groupOrder(layout.tree).filter((id) => id !== layout.focused)];
  for (const group of order) {
    const tabs = layout.groups[group];
    if (!tabs) continue;
    const shows = (tab: Tab) => noteIdOfPath(currentEntry(tab).path) === noteId;
    if (shows(activeTab(tabs))) return { group, tab: tabs.active };
  }
  for (const group of order) {
    const tab = layout.groups[group]?.tabs.find(
      (item) => noteIdOfPath(currentEntry(item).path) === noteId,
    );
    if (tab) return { group, tab: tab.id };
  }
  return null;
}

/** The notes the panes show now, the focused pane's first (the kept editors hold them). */
export function shownLayoutNotes(layout: LayoutState): string[] {
  const out: string[] = [];
  const order = [layout.focused, ...groupOrder(layout.tree).filter((id) => id !== layout.focused)];
  for (const id of order) {
    const tabs = layout.groups[id];
    if (!tabs) continue;
    for (const tab of [activeTab(tabs), ...tabs.tabs]) {
      const note = noteIdOfPath(currentEntry(tab).path);
      if (note !== null && !out.includes(note)) out.push(note);
    }
  }
  return out;
}

/**
 * The layout with its rules kept whatever changed it: every leaf a group and every group a leaf,
 * the focus on one of them, each group's own rules (state.ts `settle`), no tab id in two groups,
 * no empty pane beside others, and stacked only for groups that are there.
 */
export function settleLayout(layout: LayoutState, ids: IdMaker = randomId): LayoutState {
  let tree = layout.tree;
  const order = groupOrder(tree);
  // A leaf with no group goes.
  for (const id of order) {
    if (!layout.groups[id] && groupOrder(tree).length > 1) tree = withoutGroup(tree, id);
  }
  let leaves = groupOrder(tree);
  if (!layout.groups[leaves[0]!]) {
    // Not even one group: a fresh window.
    return singleLayout(initialState(ids), ids);
  }
  const seen = new Set<string>();
  const groups: Record<string, TabsState> = {};
  for (const id of leaves) {
    let tabs = settle(layout.groups[id]!, ids);
    if (tabs.tabs.some((tab) => seen.has(tab.id))) {
      const renamed = tabs.tabs.map((tab) => (seen.has(tab.id) ? { ...tab, id: ids() } : tab));
      const active = renamed[tabs.tabs.findIndex((tab) => tab.id === tabs.active)]?.id;
      tabs = { ...tabs, tabs: renamed, active: active ?? renamed[0]!.id };
    }
    for (const tab of tabs.tabs) seen.add(tab.id);
    groups[id] = tabs;
  }
  let next: LayoutState = {
    tree,
    groups,
    focused: groups[layout.focused] ? layout.focused : leaves[0]!,
    stacked: layout.stacked.filter((id, index, all) => groups[id] && all.indexOf(id) === index),
  };
  for (const id of leaves) {
    if (groupCount(next) > 1 && isBareHome(next.groups[id]!)) next = removeGroup(next, id);
  }
  leaves = groupOrder(next.tree);
  const same =
    next.tree === layout.tree &&
    next.focused === layout.focused &&
    next.stacked.length === layout.stacked.length &&
    leaves.length === Object.keys(layout.groups).length &&
    leaves.every((id) => next.groups[id] === layout.groups[id]);
  return same ? layout : next;
}
