/**
 * The Mac app's menus from the command registry (T29): every Penmoss menu
 * item is a command, titled as in the palette (less what its menu says already) and showing the shortcut the
 * user has now (their synced bindings, A70). The main process adds only the
 * system's own items (About, Services, Hide, Quit, Cut, Copy, Paste, Select
 * All, the Window menu), which are not app commands (A222).
 */
import type { CommandArea, CommandDefinition } from '../commands';
import type { DesktopMenu, DesktopMenuItem } from '@penmoss/host-api';

/** The menus in order. `Penmoss` is the application menu on a Mac. */
const MENU_ORDER = [
  'Penmoss',
  'File',
  'Edit',
  'Format',
  'Insert',
  'View',
  'Go',
  // PEN-140: the tab commands that are not the File menu's, added to the system's Window menu.
  'Window',
  'Help',
] as const;
export type MenuLabel = (typeof MENU_ORDER)[number];

const AREA_MENU: Readonly<Record<CommandArea, MenuLabel>> = {
  Note: 'File',
  Folders: 'File',
  Sync: 'File',
  Editor: 'Format',
  Insert: 'Insert',
  // T44 (A744): the symbol toggles and the picker, a group of their own in Format.
  Symbols: 'Format',
  General: 'View',
  Appearance: 'View',
  Tags: 'View',
  Navigation: 'Go',
  'Daily notes': 'Go',
  // PEN-140 (A1503): New Tab, Reopen Closed Tab, Close Tab and Close Other Tabs.
  Tabs: 'File',
  // Plugin API 2: plugins' editor actions (sort a table, move a list item) act on the note.
  Plugins: 'Format',
};

/** Commands whose menu is not their area's. */
const PLACED: Readonly<Record<string, MenuLabel>> = {
  'app.settings': 'Penmoss',
  // The sections of Settings with a command of their own, in a submenu under it.
  'app.gitNotebooks': 'Penmoss',
  'app.status': 'Penmoss',
  'app.privacy': 'Penmoss',
  'app.templates': 'Penmoss',
  // T64 item 2 (A1196): where Mac apps put it.
  'app.checkForUpdates': 'Penmoss',
  'editor.undo': 'Edit',
  'editor.redo': 'Edit',
  'copy-markdown': 'Edit',
  'copy-rich-text': 'Edit',
  'note.copyMarkdown': 'Edit',
  'note.copyRich': 'Edit',
  'note.copyAgentReference': 'Edit',
  'app.search': 'Edit',
  // PEN-360: with Search Notes, in Edit's find group.
  'note.find': 'Edit',
  'note.findReplace': 'Edit',
  'note.findNext': 'Edit',
  'note.findPrevious': 'Edit',
  'app.cheatsheet': 'Help',
  'app.shortcuts': 'Help',
  // T49 (A798): Help → Send feedback, as Mac apps put it.
  'app.sendFeedback': 'Help',
  // How the window looks (T41): with the theme commands in View.
  'note.togglePanel': 'View',
  'note.backlinks': 'View',
  'note.backlinksPanel': 'View',
  'note.footnotesPanel': 'View',
  // T48: the Comments panel, beside Info.
  'note.comments': 'View',
  'note.addNoteComment': 'View',
  'note.fullWidth': 'View',
  'app.toggleSidebar': 'View',
  // T46 (A720): a checkbox for the window in front.
  'window.keepOnTop': 'View',
  // PEN-361: how much of the note shows, as Mac editors put folding.
  'editor.fold': 'View',
  'editor.unfold': 'View',
  'editor.foldAll': 'View',
  'editor.unfoldAll': 'View',
  // PEN-140 (A1503): moving between tabs, and the tab's own commands.
  'tab.next': 'Window',
  'tab.previous': 'Window',
  'tab.pin': 'Window',
  'tab.duplicate': 'Window',
  'tab.moveToWindow': 'Window',
  'tab.all': 'Window',
  // PEN-368: the panes are how the window looks, so View; PEN-374's workspaces are the window's.
  'pane.splitRight': 'View',
  'pane.splitDown': 'View',
  'pane.focusNext': 'View',
  'pane.focusPrevious': 'View',
  'pane.moveTab': 'View',
  'pane.stack': 'View',
  'pane.close': 'View',
  'workspace.open': 'Window',
  'workspace.save': 'Window',
};

/**
 * Commands with keys but no menu item (PEN-140): ⌘1–⌘9 would be nine items, and Close Tabs to
 * the Right is the tab menu's. The block menu's Footnote is Insert Footnote, there already.
 */
export const NO_MENU_COMMANDS: ReadonlySet<string> = new Set([
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `tab.select${n}`),
  'tab.selectLast',
  'tab.closeRight',
  'editor.insert.footnote',
]);

/** Commands in a submenu of their menu, so the menu stays short enough to read. */
const SUBMENUS: Readonly<Record<string, string>> = {
  'app.gitNotebooks': 'Settings Sections',
  'app.status': 'Settings Sections',
  'app.privacy': 'Settings Sections',
  'app.templates': 'Settings Sections',
  'folder.sortManual': 'Sort the Current Folder',
  'folder.sortAlpha': 'Sort the Current Folder',
  'folder.sortModified': 'Sort the Current Folder',
  'git.signCommits': 'This Git Notebook',
  'git.pushAfter': 'This Git Notebook',
  'git.pullEvery': 'This Git Notebook',
  'git.useToken': 'This Git Notebook',
  'git.forgetToken': 'This Git Notebook',
  'git.identity': 'This Git Notebook',
  'git.reconfirmPurges': 'This Git Notebook',
  'git.remove': 'This Git Notebook',
  'editor.previousCell': 'Table',
  'editor.nextCell': 'Table',
  'editor.addRow': 'Table',
  'editor.addColumn': 'Table',
};

/**
 * An item's place in its menu and its words there: the command's title, without what the menu
 * around it says already (“Insert: Table” in Insert, “Sort the Current Folder: Manual” in its
 * submenu). Settings opens a window's worth of choices, so it ends in “…” as every Mac app's does.
 */
function wording({ id, title }: CommandDefinition): { title: string; submenu?: string } {
  if (id === 'app.settings') return { title: `${title}…` };
  const callout = /^Insert: (.+) Callout$/.exec(title);
  if (callout) return { title: callout[1]!, submenu: 'Callout Types' };
  const submenu = SUBMENUS[id];
  const short =
    submenu && title.startsWith(`${submenu}: `) ? title.slice(submenu.length + 2) : title;
  return {
    title: short.replace(/^Insert(?:: | (?=Footnote$))/, ''),
    ...(submenu ? { submenu } : {}),
  };
}

/**
 * In a window with no tabs (a note window, D37), only New Tab of the tab commands, which opens a
 * tab in the main window; ⌘W there still closes the window (A1503).
 */
const isTabCommand = (id: string) =>
  (id.startsWith('tab.') && id !== 'tab.new') ||
  id.startsWith('pane.') ||
  id.startsWith('workspace.');

/**
 * Items that sit right after another item of their menu rather than in their area's group
 * (PEN-140, A1503): New Tab after New Note and Reopen Closed Tab after Open in New Window, as
 * in other tabbed Mac apps, so the File menu's Tabs group is left with Close Tab and Close
 * Other Tabs, which the Mac app ends with Close Window.
 */
const FOLLOWS: Readonly<Record<string, string>> = {
  'tab.new': 'note.new',
  'tab.reopenClosed': 'note.openInNewWindow',
};

/** Moves each FOLLOWS item to just after its anchor, when the anchor is in the same menu. */
function placeFollowers(groups: DesktopMenuItem[][]): DesktopMenuItem[][] {
  let out = groups.map((items) => [...items]);
  for (const [id, anchor] of Object.entries(FOLLOWS)) {
    const where = (target: string) => {
      for (const [g, items] of out.entries()) {
        const i = items.findIndex((item) => item.id === target);
        if (i >= 0) return [g, i] as const;
      }
      return null;
    };
    const from = where(id);
    if (!from || !where(anchor)) continue;
    const [item] = out[from[0]]!.splice(from[1], 1);
    const to = where(anchor)!;
    out[to[0]]!.splice(to[1] + 1, 0, item!);
    out = out.filter((items) => items.length > 0);
  }
  return out;
}

/** Edit's find group: finding in the note (PEN-360), then Search Notes. */
const FIND_COMMANDS = new Set([
  'note.find',
  'note.findReplace',
  'note.findNext',
  'note.findPrevious',
  'app.search',
]);

/** Edit: undo and redo, then the copy commands, then find (the system's Cut, Copy and Paste sit between). */
const EDIT_GROUPS = ['history', 'copy', 'find'] as const;

/**
 * The Mac's window behaviours (T46, A726): left out of the menus of a window that does not have
 * them (a Mac app from before T46, the suite off a Mac), not greyed out.
 */
const MAC_WINDOW_COMMANDS = new Set(['window.keepOnTop']);

/**
 * Items that take something away, after the rest of their group with a separator of their own
 * (T39 pass 3, A890): Move to Trash ends the note's commands, as it ends the note's ⋯ menu here
 * and on Android, instead of sitting between Markdown source and Move to folder….
 */
const SET_APART = new Set(['note.delete']);

/** Hidden from the palette, but a menu item all the same. */
const SHOWN_HIDDEN = new Set(['app.palette']);

/** Where a command goes, or null when it has no menu item. */
export function menuOf(definition: CommandDefinition): MenuLabel | null {
  if (definition.pending || definition.scope === 'tree') return null;
  if (definition.hidden && !SHOWN_HIDDEN.has(definition.id)) return null;
  if (NO_MENU_COMMANDS.has(definition.id)) return null;
  return PLACED[definition.id] ?? AREA_MENU[definition.area];
}

/**
 * The menus for the registry's commands, in registry order, grouped by area
 * (a separator between groups), each with its current combinations.
 */
export function menuModel(
  definitions: Iterable<CommandDefinition>,
  keysOf: (id: string) => readonly string[],
  options: {
    /** Whether a command can run now; an item that cannot is greyed out (A526). */
    readonly available?: (id: string) => boolean;
    /** A checkbox item's tick (T46: Keep on top for this window); undefined for the rest. */
    readonly checked?: (id: string) => boolean | undefined;
    /** The window has the Mac's window behaviours (keep on top, A726). */
    readonly macWindow?: boolean;
    /** The window has tabs (the main window, PEN-140); without, only New Tab of theirs. */
    readonly tabs?: boolean;
  },
): DesktopMenu[] {
  const menus = new Map<MenuLabel, Map<string, DesktopMenuItem[]>>();
  for (const definition of definitions) {
    const label = menuOf(definition);
    if (!label) continue;
    if (MAC_WINDOW_COMMANDS.has(definition.id) && !options.macWindow) continue;
    if (isTabCommand(definition.id) && !options.tabs) continue;
    const groups = menus.get(label) ?? new Map<string, DesktopMenuItem[]>();
    menus.set(label, groups);
    // Edit keeps undo apart from the copy commands; other menus group by area.
    const group =
      label === 'Edit'
        ? definition.id.startsWith('editor.')
          ? 'history'
          : FIND_COMMANDS.has(definition.id)
            ? 'find'
            : 'copy'
        : definition.area;
    // Its own group, made (empty) right after its area's, so it keeps that place.
    if (SET_APART.has(definition.id) && !groups.has(group)) groups.set(group, []);
    const key = SET_APART.has(definition.id) ? `${group}:apart` : group;
    const items = groups.get(key) ?? [];
    const enabled = options.available?.(definition.id) ?? true;
    const checked = options.checked?.(definition.id);
    items.push({
      id: definition.id,
      ...wording(definition),
      keys: [...keysOf(definition.id)],
      ...(enabled ? {} : { enabled: false }),
      ...(checked === undefined ? {} : { checked }),
    });
    groups.set(key, items);
  }
  return MENU_ORDER.filter((label) => menus.has(label)).map((label) => {
    const groups = menus.get(label)!;
    const ordered =
      label === 'Edit'
        ? EDIT_GROUPS.map((name) => groups.get(name)).filter((items) => items !== undefined)
        : [...groups].flatMap(([key, items]) =>
            key.endsWith(':apart')
              ? []
              : [items, ...(groups.has(`${key}:apart`) ? [groups.get(`${key}:apart`)!] : [])],
          );
    return { label, groups: placeFollowers(ordered.filter((items) => items.length > 0)) };
  });
}
