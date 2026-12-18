// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { initialLayout, splitGroup, withFocused, type LayoutState } from '../../src/tabs/layout';
import { closeTab, openTab } from '../../src/tabs/state';
import {
  cleanName,
  layoutOf,
  MAX_NAME,
  MAX_WORKSPACES,
  sameName,
  withoutWorkspace,
  withRenamed,
  withSaved,
  workspaceShape,
  workspacesPref,
  WORKSPACES_KEY,
  type Workspace,
} from '../../src/tabs/workspaces';

// PEN-374: workspaces, the main window's panes and tabs kept under a name on this device.

const A = '01J0000000000000000000000A';
const B = '01J0000000000000000000000B';

function counter() {
  let n = 0;
  return () => `t${++n}`;
}

/** A and B on the left, A again on the right; one of A's tabs closed. */
function layout(): LayoutState {
  const ids = counter();
  let next = initialLayout(ids, `/notes/${A}`);
  next = withFocused(next, (tabs) => openTab(tabs, `/notes/${B}`, { ids }), ids);
  next = splitGroup(next, next.focused, 'row', { ids });
  next = withFocused(next, (tabs) => openTab(tabs, `/notes/${B}`, { ids }), ids);
  next = withFocused(next, (tabs) => closeTab(tabs, tabs.active, ids), ids);
  return next;
}

describe('workspaces (PEN-374)', () => {
  it('saves the panes and tabs without the closed ones, newest first', () => {
    const saved = withSaved([], 'Writing', layout(), true, 100);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: 'Writing', savedAt: 100, rail: true });
    expect(workspaceShape(saved[0]!)).toEqual({ panes: 2, tabs: 3 });
    const read = layoutOf(saved[0]!)!;
    expect(Object.values(read.groups).every((group) => group.closed.length === 0)).toBe(true);
    const two = withSaved(saved, 'Review', initialLayout(counter()), false, 200);
    expect(two.map((each) => each.name)).toEqual(['Review', 'Writing']);
  });

  it('a name already kept, whatever its case, is replaced in its place', () => {
    let list = withSaved([], 'Writing', layout(), false, 1);
    list = withSaved(list, 'Review', layout(), false, 2);
    list = withSaved(list, '  writing ', initialLayout(counter()), true, 3);
    expect(list.map((each) => each.name)).toEqual(['Review', 'writing']);
    expect(workspaceShape(list[1]!)).toEqual({ panes: 1, tabs: 1 });
    expect(list[1]!.rail).toBe(true);
  });

  it('names are one line, trimmed, and not too long; an empty one saves nothing', () => {
    expect(cleanName('  Deep\n  work  ')).toBe('Deep work');
    expect(cleanName('x'.repeat(MAX_NAME + 10))).toHaveLength(MAX_NAME);
    expect(sameName('Deep Work', 'deep  work')).toBe(true);
    expect(withSaved([], '   ', layout(), false)).toEqual([]);
  });

  it('keeps at most so many', () => {
    let list: readonly Workspace[] = [];
    for (let n = 0; n < MAX_WORKSPACES + 3; n++) list = withSaved(list, `W${n}`, layout(), false);
    expect(list).toHaveLength(MAX_WORKSPACES);
    expect(list[0]!.name).toBe(`W${MAX_WORKSPACES + 2}`);
  });

  it('renames, unless the new name is empty or another workspace’s', () => {
    let list = withSaved([], 'Writing', layout(), false);
    list = withSaved(list, 'Review', layout(), false);
    expect(withRenamed(list, 'Writing', 'Drafting').map((each) => each.name)).toEqual([
      'Review',
      'Drafting',
    ]);
    expect(withRenamed(list, 'Writing', 'review')).toBe(list);
    expect(withRenamed(list, 'Writing', '  ')).toBe(list);
    // Its own name in another case is a rename.
    expect(withRenamed(list, 'Writing', 'WRITING')[1]!.name).toBe('WRITING');
  });

  it('deletes by name', () => {
    let list = withSaved([], 'Writing', layout(), false);
    list = withSaved(list, 'Review', layout(), false);
    expect(withoutWorkspace(list, 'writing').map((each) => each.name)).toEqual(['Review']);
  });

  it('reads what is stored, leaving out anything damaged', () => {
    const good = withSaved([], 'Writing', layout(), true, 5);
    localStorage.setItem(
      WORKSPACES_KEY,
      JSON.stringify([
        ...good,
        { name: 'No Layout' },
        { name: 'Bad Layout', layout: { v: 2, tree: 'nope' } },
        { name: 'writing', layout: good[0]!.layout },
        { name: '', layout: good[0]!.layout },
        'junk',
      ]),
    );
    expect(workspacesPref.read().map((each) => each.name)).toEqual(['Writing']);
    localStorage.setItem(WORKSPACES_KEY, '{not json');
    expect(workspacesPref.read()).toEqual([]);
    workspacesPref.write(good);
    expect(workspacesPref.read()[0]).toMatchObject({ name: 'Writing', savedAt: 5, rail: true });
    workspacesPref.write([]);
    expect(localStorage.getItem(WORKSPACES_KEY)).toBeNull();
  });
});
