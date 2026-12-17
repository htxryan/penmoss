import { describe, expect, it } from 'vitest';
import {
  closeGroup,
  cycleFocus,
  focusedTabs,
  focusGroup,
  groupCount,
  groupOfTab,
  groupOrder,
  initialLayout,
  mapGroups,
  MAX_GROUPS,
  moveTabToGroup,
  moveTabToSplit,
  paneRects,
  paneShowing,
  setRatio,
  setStacked,
  settleLayout,
  shownLayoutNotes,
  splitGroup,
  withFocused,
  type LayoutState,
} from '../../src/tabs/layout';
import {
  layoutValue,
  parseLayout,
  readLayoutValue,
  serialise,
  serialiseLayout,
} from '../../src/tabs/persist';
import {
  activeTab,
  closeTab,
  currentEntry,
  initialState,
  isBareHome,
  navigateActive,
  openTab,
  retarget,
  setPinned,
} from '../../src/tabs/state';

// PEN-368: the main window's panes, a split tree of tab groups.

const A = '01J0000000000000000000000A';
const B = '01J0000000000000000000000B';
const C = '01J0000000000000000000000C';
const note = (id: string) => `/notes/${id}`;

function counter() {
  let n = 0;
  return () => `t${++n}`;
}

const pageOf = (layout: LayoutState, group: string) =>
  currentEntry(activeTab(layout.groups[group]!)).path;

/** Two panes: A and B on the left (B active), A on the right, focused. */
function twoPanes(ids = counter()): { layout: LayoutState; left: string; right: string } {
  let layout = initialLayout(ids, note(A));
  layout = withFocused(layout, (tabs) => openTab(tabs, note(B), { ids }), ids);
  const left = layout.focused;
  layout = withFocused(layout, (tabs) => ({ ...tabs, active: tabs.tabs[0]!.id }), ids);
  layout = splitGroup(layout, left, 'row', { ids });
  return { layout, left, right: layout.focused };
}

describe('splitting (PEN-368)', () => {
  it('Split Right copies the active tab into a new pane on the right, focused', () => {
    const { layout, left, right } = twoPanes();
    expect(groupOrder(layout.tree)).toEqual([left, right]);
    expect(layout.focused).toBe(right);
    expect(pageOf(layout, right)).toBe(note(A));
    // A copy: its own id, its history kept.
    expect(layout.groups[right]!.tabs[0]!.id).not.toBe(layout.groups[left]!.tabs[0]!.id);
    expect(layout.tree).toMatchObject({ kind: 'split', direction: 'row', ratio: 0.5 });
    // Each tab is found in its own pane.
    expect(groupOfTab(layout, layout.groups[right]!.tabs[0]!.id)).toBe(right);
    expect(groupOfTab(layout, layout.groups[left]!.tabs[1]!.id)).toBe(left);
    expect(groupOfTab(layout, 'nowhere')).toBeNull();
  });

  it('Split Down nests under the pane it splits', () => {
    const ids = counter();
    const { layout, left, right } = twoPanes(ids);
    const next = splitGroup(layout, right, 'column', { ids });
    const order = groupOrder(next.tree);
    expect(order.slice(0, 2)).toEqual([left, right]);
    expect(order).toHaveLength(3);
    const { panes } = paneRects(next.tree);
    const [l, top, bottom] = panes;
    expect(l).toMatchObject({ x: 0, y: 0, width: 0.5, height: 1 });
    expect(top).toMatchObject({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
    expect(bottom).toMatchObject({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
  });

  it('splits a chosen tab, not only the active one', () => {
    const ids = counter();
    let layout = initialLayout(ids, note(A));
    layout = withFocused(layout, (tabs) => openTab(tabs, note(B), { ids }), ids);
    const first = layout.groups[layout.focused]!.tabs[0]!.id;
    const next = splitGroup(layout, layout.focused, 'row', { tabId: first, ids });
    expect(pageOf(next, next.focused)).toBe(note(A));
  });

  it('never splits a bare Home, nor past the limit', () => {
    const ids = counter();
    const home = initialLayout(ids);
    expect(splitGroup(home, home.focused, 'row', { ids })).toBe(home);
    let layout = initialLayout(ids, note(A));
    for (let n = 1; n < MAX_GROUPS; n++)
      layout = splitGroup(layout, layout.focused, 'row', { ids });
    expect(groupCount(layout)).toBe(MAX_GROUPS);
    expect(splitGroup(layout, layout.focused, 'row', { ids })).toBe(layout);
  });
});

describe('focus and the panes going', () => {
  it('focuses a pane, and cycles in reading order', () => {
    const { layout, left, right } = twoPanes();
    expect(focusGroup(layout, left).focused).toBe(left);
    expect(cycleFocus(layout, 1).focused).toBe(left);
    expect(cycleFocus(cycleFocus(layout, 1), 1).focused).toBe(right);
    expect(cycleFocus(layout, -1).focused).toBe(left);
    expect(focusGroup(layout, 'nope')).toBe(layout);
  });

  it("closing a pane's last tab closes the pane, and its neighbour takes the focus", () => {
    const ids = counter();
    const { layout, left, right } = twoPanes(ids);
    const tab = layout.groups[right]!.active;
    const next = withFocused(layout, (tabs) => closeTab(tabs, tab, ids), ids);
    expect(groupOrder(next.tree)).toEqual([left]);
    expect(next.focused).toBe(left);
    expect(next.tree).toEqual({ kind: 'group', id: left });
    // Its closed tab is still reopenable, in the pane that took the focus.
    expect(next.groups[left]!.closed.map((item) => currentEntry(item.tab).path)).toContain(note(A));
  });

  it('the last pane stays, on a bare Home', () => {
    const ids = counter();
    const layout = initialLayout(ids, note(A));
    const next = withFocused(layout, (tabs) => closeTab(tabs, tabs.active, ids), ids);
    expect(groupCount(next)).toBe(1);
    expect(isBareHome(focusedTabs(next))).toBe(true);
  });

  it('going Home in a pane closes its tab, and with it the pane', () => {
    const ids = counter();
    const { layout, left } = twoPanes(ids);
    const next = withFocused(layout, (tabs) => navigateActive(tabs, '/', { ids }), ids);
    expect(groupOrder(next.tree)).toEqual([left]);
  });

  it('Close Pane puts its tabs on the closed list', () => {
    const { layout, left, right } = twoPanes();
    const next = closeGroup(layout, right);
    expect(groupOrder(next.tree)).toEqual([left]);
    expect(next.groups[left]!.closed).toHaveLength(1);
    expect(closeGroup(next, left)).toBe(next);
  });
});

describe('moving tabs between panes', () => {
  it('moves a tab into another pane, active there, which takes the focus', () => {
    const ids = counter();
    const { layout, left, right } = twoPanes(ids);
    const beta = layout.groups[left]!.tabs[1]!.id;
    const next = moveTabToGroup(layout, beta, right, 0);
    expect(next.groups[left]!.tabs).toHaveLength(1);
    expect(next.groups[right]!.tabs.map((tab) => tab.id)).toEqual([
      beta,
      layout.groups[right]!.tabs[0]!.id,
    ]);
    expect(next.groups[right]!.active).toBe(beta);
    expect(next.focused).toBe(right);
    expect(next.groups[left]!.closed).toHaveLength(0);
  });

  it("a pane's only tab moved away closes the pane", () => {
    const ids = counter();
    const { layout, left, right } = twoPanes(ids);
    const only = layout.groups[right]!.tabs[0]!.id;
    const next = moveTabToGroup(layout, only, left);
    expect(groupOrder(next.tree)).toEqual([left]);
    expect(next.groups[left]!.tabs).toHaveLength(3);
    expect(next.groups[left]!.active).toBe(only);
  });

  it('a pinned tab keeps among the pinned ones', () => {
    const ids = counter();
    const { layout, left, right } = twoPanes(ids);
    const pinnedRight = {
      ...layout,
      groups: {
        ...layout.groups,
        [right]: setPinned(layout.groups[right]!, layout.groups[right]!.active, true),
      },
    };
    const beta = layout.groups[left]!.tabs[1]!.id;
    const next = moveTabToGroup(pinnedRight, beta, right, 0);
    expect(next.groups[right]!.tabs[0]!.pinned).toBe(true);
    expect(next.groups[right]!.tabs[1]!.id).toBe(beta);
  });

  it("a tab dropped on a pane's edge makes a new pane there", () => {
    const ids = counter();
    const { layout, left, right } = twoPanes(ids);
    const beta = layout.groups[left]!.tabs[1]!.id;
    const next = moveTabToSplit(layout, beta, left, 'column', 'before', ids);
    const order = groupOrder(next.tree);
    expect(order).toHaveLength(3);
    expect(order[1]).toBe(left);
    expect(order[2]).toBe(right);
    expect(pageOf(next, order[0]!)).toBe(note(B));
    expect(next.focused).toBe(order[0]);
    // A pane's only tab on its own pane stays.
    const only = layout.groups[right]!.tabs[0]!.id;
    expect(moveTabToSplit(layout, only, right, 'row', 'after', ids)).toBe(layout);
  });
});

describe('dividers, stacking, the rest', () => {
  it('moves a divider between 15% and 85%', () => {
    const { layout } = twoPanes();
    const split = layout.tree.kind === 'split' ? layout.tree.id : '';
    expect(setRatio(layout, split, 0.7).tree).toMatchObject({ ratio: 0.7 });
    expect(setRatio(layout, split, 0.01).tree).toMatchObject({ ratio: 0.15 });
    expect(setRatio(layout, split, 2).tree).toMatchObject({ ratio: 0.85 });
    const { dividers } = paneRects(setRatio(layout, split, 0.7).tree);
    expect(dividers[0]).toMatchObject({ direction: 'row', x: 0.7, origin: 0, span: 1 });
  });

  it('stacks a pane, and forgets it as the pane goes', () => {
    const { layout, right, left } = twoPanes();
    const stacked = setStacked(layout, right, true);
    expect(stacked.stacked).toEqual([right]);
    expect(setStacked(stacked, right, true)).toBe(stacked);
    expect(closeGroup(stacked, right).stacked).toEqual([]);
    expect(setStacked(stacked, left, true).stacked).toEqual([right, left]);
  });

  it('finds the pane showing a note, the focused one first', () => {
    const { layout, left, right } = twoPanes();
    expect(paneShowing(layout, A)).toEqual({ group: right, tab: layout.groups[right]!.active });
    expect(paneShowing(layout, B)?.group).toBe(left);
    expect(paneShowing(layout, C)).toBeNull();
    expect(shownLayoutNotes(layout)).toEqual([A, B]);
  });

  it('a change to every pane (a note moved to another notebook) reaches each', () => {
    const { layout, left, right } = twoPanes();
    const next = mapGroups(layout, (tabs) => retarget(tabs, A, C));
    expect(pageOf(next, left)).toBe(note(C));
    expect(pageOf(next, right)).toBe(note(C));
  });

  it('settles a layout whose groups and leaves disagree, or whose tab ids repeat', () => {
    const ids = counter();
    const { layout, left, right } = twoPanes(ids);
    const copied = { ...layout, groups: { ...layout.groups, [right]: layout.groups[left]! } };
    const settled = settleLayout(copied, ids);
    const all = Object.values(settled.groups).flatMap((tabs) => tabs.tabs.map((tab) => tab.id));
    expect(new Set(all).size).toBe(all.length);
    const missing = { ...layout, groups: { [left]: layout.groups[left]! } };
    expect(groupOrder(settleLayout(missing, ids).tree)).toEqual([left]);
    expect(settleLayout(layout, ids)).toBe(layout);
  });
});

describe('saving the panes', () => {
  it('saves and restores the panes, their tabs, the focus, the ratio and the stack', () => {
    const { layout, right } = twoPanes();
    const split = layout.tree.kind === 'split' ? layout.tree.id : '';
    const shaped = setStacked(setRatio(layout, split, 0.62), right, true);
    const back = parseLayout(serialiseLayout(shaped))!;
    expect(back.tree).toEqual(shaped.tree);
    expect(back.focused).toBe(shaped.focused);
    expect(back.stacked).toEqual([right]);
    for (const id of groupOrder(shaped.tree)) {
      expect(back.groups[id]!.tabs.map((tab) => currentEntry(tab).path)).toEqual(
        shaped.groups[id]!.tabs.map((tab) => currentEntry(tab).path),
      );
    }
  });

  it('reads a version 1 value as one pane', () => {
    const ids = counter();
    const tabs = openTab(initialState(ids, note(A)), note(B), { ids });
    const back = parseLayout(serialise(tabs))!;
    expect(groupCount(back)).toBe(1);
    expect(focusedTabs(back).tabs.map((tab) => currentEntry(tab).path)).toEqual([note(A), note(B)]);
  });

  it('leaves out what is broken, and reads nothing usable as none', () => {
    expect(parseLayout('not json')).toBeNull();
    expect(parseLayout(JSON.stringify({ v: 2, tree: { kind: 'nope' }, groups: {} }))).toBeNull();
    const { layout, left } = twoPanes();
    const value = layoutValue(layout) as { groups: Record<string, unknown> };
    // A pane whose tabs can't be read goes; its sibling takes its room.
    const broken = { ...value, groups: { [left]: value.groups[left] } };
    const back = readLayoutValue(broken)!;
    expect(groupOrder(back.tree)).toEqual([left]);
  });

  it('a workspace keeps no closed tabs', () => {
    const ids = counter();
    const { layout } = twoPanes(ids);
    const closed = withFocused(layout, (tabs) => openTab(tabs, note(C), { ids }), ids);
    const after = withFocused(closed, (tabs) => closeTab(tabs, tabs.active, ids), ids);
    const value = layoutValue(after, { withClosed: false }) as {
      groups: Record<string, { closed: unknown[] }>;
    };
    expect(Object.values(value.groups).every((group) => group.closed.length === 0)).toBe(true);
  });
});
