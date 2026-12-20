// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandCenter, memoryBindings } from '../../src/commands/center';
import { COMMANDS } from '../../src/commands/definitions';
import { CommandsContext } from '../../src/commands/hooks';
import { FolderTree } from '../../src/workspace/FolderTree';
import { TreeActions } from '../../src/workspace/TreeActions';
import { memoryNotes } from './support/memory-notes';
import { memoryStorage } from './support/memory-storage';
import { testNotes, testWorkspace } from './support/local-sources';
import { InStandIn } from './support/one-source';
import type { Notes } from '../../src/notes/service';
import { plugins } from '../../src/plugins/host/service';
import { PAGES_ID, SHIPPED } from '@penmoss/plugins';
import { TEST_NOTEBOOK } from './support/local-sources';
import type { Workspace } from '../../src/workspace/service';

// T52 items 1, 9 and 10: a folder's New Note Here, no Top Level label, and the notebook's
// actions (the sort order as a menu, Trash at their end), on the notebook's row since T53 items
// 4 and 5, with New Note first; and a folder row's own New Note.

let root: Root;
let host: HTMLDivElement;
let notes: Notes;
let workspace: Workspace;
let garden: string;
let chosen: (string | null)[];

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('localStorage', memoryStorage());
  // Pages on, as a notebook that had it before plugins began off: New offers Page….
  plugins.turnOn(
    TEST_NOTEBOOK,
    SHIPPED.find((each) => each.id === PAGES_ID)!,
  );
  const store = memoryNotes();
  notes = testNotes(store);
  workspace = testWorkspace(store);
  await notes.start();
  await workspace.start();
  garden = workspace.createFolder('Garden', null);
  chosen = [];
  history.replaceState(null, '', '/');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <CommandsContext.Provider value={new CommandCenter(COMMANDS, memoryBindings())}>
        <InStandIn notes={notes} workspace={workspace}>
          <TreeActions
            currentFolder={null}
            onCurrentFolderChange={(id) => chosen.push(id)}
            trash={{ href: '/trash', testId: 'sidebar-trash', current: false }}
          />
          <FolderTree
            activeId={null}
            currentFolder={null}
            onCurrentFolderChange={(id) => chosen.push(id)}
          />
        </InStandIn>
      </CommandsContext.Provider>,
    );
    await Promise.resolve();
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  notes.stop();
  workspace.stop();
  vi.unstubAllGlobals();
});

const bar = () => host.querySelector<HTMLElement>('.tree-actions')!;
const row = (name: string) =>
  host.querySelector<HTMLElement>(`[role="treeitem"][aria-label="${name}"]`)!;
const menuItems = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')].map(
    (item) => item.textContent,
  );

const more = () => host.querySelector<HTMLButtonElement>('[data-testid="notebook-more"]')!;
/** Opens ⋯ and chooses Sort Order…: the sort order's own menu. */
const openSortMenu = () => {
  act(() => more().click());
  act(() => document.querySelector<HTMLElement>('[data-testid="sort-order"]')!.click());
};

describe('the notebook’s actions (T52, T53)', () => {
  it('has icons only: New, New Folder and ⋯, no Top Level label (R2-21)', () => {
    expect(bar().textContent).toBe('');
    expect(host.textContent).not.toContain('Top Level');
    expect(
      [...bar().querySelectorAll<HTMLElement>('button, a')].map((item) =>
        item.getAttribute('aria-label'),
      ),
    ).toEqual(['New in This Notebook', 'New Folder', 'More Notebook Actions']);
    // No native picker under the sort order any more.
    expect(host.querySelector('select')).toBeNull();
  });

  it('has New Base, Sort Order… and Trash in ⋯, whatever the width, each with its icon (R2-20, R2-21, PEN-27)', () => {
    expect(more().getAttribute('aria-haspopup')).toBe('menu');
    expect(more().dataset['tip']).toBe('More Notebook Actions');
    act(() => more().click());
    expect(more().getAttribute('aria-expanded')).toBe('true');
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    // The sidebar's right-click menu (ContextMenu), its items as the folder menu's.
    expect(menu.dataset['testid']).toBe('context-menu');
    expect(menu.getAttribute('aria-label')).toBe('More Notebook Actions');
    // No rename here: this row was given none (a git notebook's row is, SourceSection).
    expect(menuItems()).toEqual(['New Base…', 'New Page…', 'Sort Order…', 'Trash']);
    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    for (const item of items) {
      expect(item.classList).toContain('menu-item');
      expect(item.querySelector('[data-icon]')).not.toBeNull();
    }
    expect(
      items.map((item) => item.querySelector('[data-icon]')!.getAttribute('data-icon')),
    ).toEqual(['base', 'page', 'sort', 'trash']);
    // Trash opens the notebook's Trash.
    act(() => items[3]!.click());
    expect(location.pathname).toBe('/trash');
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('opens Sort Order… under ⋯, and closing it goes back to ⋯', () => {
    openSortMenu();
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.getAttribute('aria-label')).toBe('Sort Order for the Top Level');
    act(() => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it('opens the sort order as a menu, the order in use checked, and sets the one chosen', () => {
    act(() => more().click());
    const sortItem = document.querySelector<HTMLElement>('[data-testid="sort-order"]')!;
    expect(sortItem.getAttribute('aria-haspopup')).toBe('menu');
    expect(sortItem.dataset['sort']).toBe('manual');
    act(() => sortItem.click());
    expect(more().getAttribute('aria-expanded')).toBe('true');
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.getAttribute('aria-label')).toBe('Sort Order for the Top Level');
    const radios = [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    expect(radios.map((item) => item.textContent)).toEqual(['Manual', 'A–Z', 'Modified']);
    expect(radios.map((item) => item.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(radios[0]!.querySelector('[data-icon="check"]')).not.toBeNull();
    expect(radios[1]!.querySelector('[data-icon="check"]')).toBeNull();
    // Focus starts on the order in use.
    expect(document.activeElement).toBe(radios[0]);

    act(() => radios[1]!.click());
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more());
    // Set in the workspace: the item reads it back.
    act(() => more().click());
    expect(document.querySelector<HTMLElement>('[data-testid="sort-order"]')!.dataset['sort']).toBe(
      'alpha',
    );
    act(() => more().click());
    expect(document.querySelector('[role="menu"]')).toBeNull();

    // Escape closes it, focus back on ⋯; so does ⋯ itself.
    openSortMenu();
    act(() => {
      document
        .querySelector('[role="menu"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more());
    openSortMenu();
    act(() => {
      more().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      more().click();
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('opens the dynamic New menu from +, and Note makes a note at the notebook’s top level (T53 item 4)', () => {
    const plus = bar().querySelector<HTMLElement>('[data-testid="notebook-new"]')!;
    expect(plus.getAttribute('aria-haspopup')).toBe('menu');
    act(() => plus.click());
    expect(plus.getAttribute('aria-expanded')).toBe('true');
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.getAttribute('aria-label')).toBe('New in This Notebook');
    expect(menuItems()).toEqual(['Note', 'Note from Template…', 'Base…', 'Page…', 'Folder']);
    act(() => document.querySelector<HTMLElement>('[data-testid="notebook-new-note"]')!.click());
    expect(document.querySelector('[role="menu"]')).toBeNull();
    const id = /^\/notes\/(.+)$/.exec(location.pathname)![1]!;
    expect(workspace.folderOfNote(id)).toBeNull();
    expect(notes.list().some((entry) => entry.id === id)).toBe(true);
    expect(chosen).toEqual([null]);
  });

  it('chooses the top level with a click below the rows', () => {
    act(() => host.querySelector<HTMLElement>('[data-testid="tree-root-drop"]')!.click());
    expect(chosen).toEqual([null]);
  });
});

describe('a folder’s New → Note (T52, PEN-341)', () => {
  it('is a + on the folder’s row too, opening the dynamic New menu; no folder icon beside its chevron (T53 item 5, A1120)', () => {
    const gardenRow = row('Garden');
    expect(gardenRow.querySelector('.twisty')).not.toBeNull();
    expect(gardenRow.querySelector('.tree-icon')).toBeNull();
    const actions = gardenRow.querySelector<HTMLElement>('.row-actions')!;
    expect(
      [...actions.querySelectorAll('button')].map((item) => item.getAttribute('aria-label')),
    ).toEqual(['New in Garden']);
    const plus = actions.querySelector<HTMLElement>('[data-testid="folder-row-new"]')!;
    expect(plus.getAttribute('aria-haspopup')).toBe('menu');
    act(() => plus.click());
    expect(plus.getAttribute('aria-expanded')).toBe('true');
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.getAttribute('aria-label')).toBe('New in Garden');
    expect(menuItems()).toEqual(['Note', 'Note from Template…', 'Base…', 'Page…', 'Folder']);
    act(() => document.querySelector<HTMLElement>('[data-testid="folder-new-note"]')!.click());
    expect(document.querySelector('[role="menu"]')).toBeNull();
    const id = /^\/notes\/(.+)$/.exec(location.pathname)![1]!;
    expect(workspace.folderOfNote(id)).toBe(garden);
    expect(chosen).toContain(garden);
  });

  it('leads the folder’s context menu and makes a note in it, opened', () => {
    act(() => {
      row('Garden').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }),
      );
    });
    // New leads it, its flyout's Note first (PEN-341).
    expect(menuItems()[0]).toBe('New');
    act(() => document.querySelector<HTMLElement>('[data-testid="folder-new"]')!.click());
    const item = document.querySelector<HTMLElement>('[data-testid="folder-new-note"]')!;
    expect(item.textContent).toBe('Note');
    act(() => item.click());
    expect(document.querySelector('[role="menu"]')).toBeNull();
    const match = /^\/notes\/(.+)$/.exec(location.pathname);
    expect(match).not.toBeNull();
    const id = match![1]!;
    expect(workspace.folderOfNote(id)).toBe(garden);
    expect(notes.list().some((entry) => entry.id === id)).toBe(true);
    // New notes and folders go there next.
    expect(chosen).toContain(garden);
  });
});
