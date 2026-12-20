/**
 * Every user-visible action in the app as a command (T20, FR-NAV-1): an id,
 * a title, a palette group and default key combinations (`Mod+Shift+E`,
 * see @penmoss/editor/keys). The editor's own commands come from
 * @penmoss/editor. Handlers are registered at run time by whatever owns the
 * action (the shell, the open note, the folder tree); definitions are static
 * so the palette, the cheat sheet, the shortcut editor and the coverage test
 * all read one list.
 */
import { EDITOR_COMMANDS } from '@penmoss/editor/commands';
import { applePlatformOr } from '@penmoss/editor/keys';

export type CommandArea =
  | 'General'
  | 'Navigation'
  | 'Daily notes'
  | 'Note'
  | 'Editor'
  | 'Insert'
  | 'Symbols'
  | 'Folders'
  | 'Tags'
  | 'Appearance'
  | 'Sync'
  // PEN-140: the main window's note tabs.
  | 'Tabs'
  // Plugin API 2 (PEN-364, PEN-361): plugins' editor actions.
  | 'Plugins';

/**
 * Where a command's keys act. `editor`: only while the note body has focus.
 * `tree`: only while a row of the folder tree has focus. `global`: anywhere.
 */
export type CommandScope = 'global' | 'editor' | 'tree';

export interface CommandDefinition {
  readonly id: string;
  readonly title: string;
  readonly area: CommandArea;
  /** Default key combinations; the user's bindings (synced settings) replace them. */
  readonly keys: readonly string[];
  readonly scope: CommandScope;
  /**
   * Acts only in a narrow situation and otherwise passes its keys on to the
   * next command bound to them, so sharing them is not a conflict (A42: Mod+K
   * links selected text, and opens the palette otherwise).
   */
  readonly yields?: boolean;
  /** Not in the palette (it acts on the focused row, or is the palette itself). */
  readonly hidden?: boolean;
  /**
   * Arrives with another task (named here): listed in the shortcut editor so
   * its keys stay reserved, but never run and not in the palette.
   */
  readonly pending?: string;
}

const global = (
  id: string,
  title: string,
  area: CommandArea,
  keys: readonly string[] = [],
  extra: Partial<CommandDefinition> = {},
): CommandDefinition => ({ id, title, area, keys, scope: 'global', ...extra });

const tree = (id: string, title: string, keys: readonly string[]): CommandDefinition => ({
  id,
  title,
  area: 'Folders',
  keys,
  scope: 'tree',
  hidden: true,
});

const APP_COMMANDS: readonly CommandDefinition[] = [
  global('app.palette', 'Command Palette', 'General', ['Mod+K'], { hidden: true }),
  global('app.quickOpen', 'Quick Open Note…', 'Navigation', ['Mod+P']),
  // New Tab's picker (A1594), which tab.new opens in a window with tabs.
  global('app.newTabPicker', 'New Tab…', 'Tabs', [], { hidden: true }),
  // T22. Mod+Shift+F, as in Obsidian and VS Code (Mod+F stays the browser's find, A90).
  global('app.search', 'Search Notes…', 'Navigation', ['Mod+Shift+F']),
  global('app.recent', 'Switch to a Recent Note', 'Navigation', ['Mod+E']),
  global('app.cheatsheet', 'Keyboard Shortcuts', 'General', ['Mod+/']),
  global('app.settings', 'Settings', 'General', ['Mod+,']),
  global('app.shortcuts', 'Customise Keyboard Shortcuts', 'General'),
  // T50 (A856): Settings → All Notebooks, in the Mac app. No default keys. Each settings command
  // is titled for the page it opens (PEN-148); the ids are the Android contract's
  // (commands-v1.json), so bindings made for them still work.
  global('app.gitNotebooks', 'Notebook Settings', 'General'),
  // Settings → GitHub (Status until PEN-146): the GitHub sign-in Send Feedback files with (T57,
  // T59 A1036).
  global('app.status', 'GitHub Settings', 'General'),
  // T64 item 2 (A1196): Settings → Updates, checking now. The Mac app only.
  global('app.checkForUpdates', 'Check for Updates…', 'General'),
  // PEN-137: Settings → Privacy, usage analytics and the logs. The Mac app only.
  global('app.privacy', 'Privacy Settings', 'General'),
  // T49 (D41, A797): a bug report or feature request to the Penmoss board. No default keys.
  global('app.sendFeedback', 'Send Feedback', 'General'),
  global('app.home', 'Close the Note', 'Navigation'),
  // PEN-372: the Homepage, this device's chosen note (Settings → Note → On Launch). No keys.
  global('app.homepage', 'Go to Homepage', 'Navigation'),
  // PEN-373: a note at random from the open note's notebook. No default keys, as in Obsidian.
  global('note.random', 'Open Random Note', 'Navigation'),
  // T41 (A508): the sidebar down to an icon rail. Mod+\\, as Notion's sidebar key.
  global('app.toggleSidebar', 'Collapse or Expand the Sidebar', 'Navigation', ['Mod+\\']),
  // T17. Around the open note when there is one. ⌥⌘G on Apple platforms since PEN-360 gave ⇧⌘G
  // to Find Previous, as every Mac app has it; Ctrl+Shift+G elsewhere.
  global('app.graph', 'Graph', 'Navigation', [applePlatformOr('Mod+Alt+G', 'Mod+Shift+G')]),
  // ⌘⌥ on Apple platforms; elsewhere Ctrl+Alt is AltGr, which types on many layouts (Polish ń
  // is AltGr+N), so those defaults drop Ctrl: Alt+N, Alt+Shift+N, Alt+Shift+H, Alt+W (A90).
  global('note.new', 'New Note', 'Note', [applePlatformOr('Mod+Alt+N', 'Alt+N')]),
  // PEN-27: a base in the folder New Note would use, filtered to it. No default keys.
  global('base.new', 'New Base', 'Note'),
  // PEN-297: a page (Pages, a plugin shipped with the app) in the folder New Note would use.
  global('page.new', 'New Page…', 'Note'),
  // PEN-363: a note from a template of the notebook's Templates folder, in that folder; and a
  // template put in at the caret of the open note. No default keys.
  global('note.newFromTemplate', 'New Note from Template…', 'Note'),
  global('note.insertTemplate', 'Insert Template…', 'Note'),
  // PEN-373, Note Composer: the selection (or the heading's section) to a note of its own, and the
  // open note into another. No default keys.
  global('note.extract', 'Extract to New Note…', 'Note'),
  global('note.merge', 'Merge into Note…', 'Note'),
  // T30. To today's note under ## Captures, or a new note in Inbox. The Mac app also has a
  // system-wide hotkey for its capture window (A226).
  global('app.capture', 'Quick Capture…', 'Note', ['Mod+Shift+K']),
  // PEN-208 T5 (A1759): a vault's notes into a folder named after it.
  global('app.importObsidian', 'Import Obsidian Vault…', 'Note'),
  global('note.toggleSource', 'Toggle Markdown Source', 'Note', ['Mod+Shift+M']),
  // PEN-360: Find and Replace in the open note. ⌘F is a command's own default, so A90 lets it
  // be one; outside a note nothing answers it and the browser's find runs. ⌘⌥F as in Obsidian,
  // Ctrl+H elsewhere; ⌘G as every Mac app (F3 elsewhere). Find Previous is ⇧⌘G, as every Mac
  // app (Graph moved to ⌥⌘G); Shift+F3 elsewhere. Shift+Enter in the bar steps back too.
  global('note.find', 'Find in Note', 'Note', ['Mod+F']),
  global('note.findReplace', 'Find and Replace', 'Note', [applePlatformOr('Mod+Alt+F', 'Mod+H')]),
  global('note.findNext', 'Find Next', 'Note', [applePlatformOr('Mod+G', 'F3')]),
  global('note.findPrevious', 'Find Previous', 'Note', [
    applePlatformOr('Mod+Shift+G', 'Shift+F3'),
  ]),
  global('note.delete', 'Move to Trash', 'Note'),
  // T39. A note into another folder without dragging it (keyboard, phone); no default key.
  global('note.move', 'Move to Folder…', 'Note'),
  // T21. Google Docs' version-history keys; Mod+Alt+H hides other apps on a Mac.
  global('note.history', 'Version History', 'Note', [
    applePlatformOr('Mod+Alt+Shift+H', 'Alt+Shift+H'),
  ]),
  global('note.saveVersion', 'Save a Version of This Note Now', 'Note'),
  // T51 review (A936): the note bar's panel button. Closes the side panel when it is open, on
  // whichever tab, else opens it on the tab shown last. No default keys: each tab has its own.
  global('note.togglePanel', 'Show or Hide the Note Panel', 'Note'),
  // T16, T17. The Backlinks panel became the Info panel in T41 (A502), the side panel's Metadata
  // tab in T51 (A936); the id is kept, so bindings made for it still work. ⌘⌥⇧I (Alt+Shift+I
  // elsewhere, A90).
  global('note.backlinks', 'Show or Hide the Note’s Metadata', 'Note', [
    applePlatformOr('Mod+Alt+Shift+I', 'Alt+Shift+I'),
  ]),
  // PEN-311 item 14: Backlinks, a tab of their own beside Metadata; Links since PEN-373, with
  // Outgoing Links under them. The id is kept, so bindings made for it still work. No default keys.
  global('note.backlinksPanel', 'Show or Hide the Note’s Links', 'Navigation'),
  // PEN-362: the note's footnotes, a tab after Links. No default keys.
  global('note.footnotesPanel', 'Show or Hide the Note’s Footnotes', 'Navigation'),
  // T48 (A770): the note's comment threads, beside the note where the Info panel goes. ⌘⌥⇧A,
  // as Google Docs' discussion threads (A951: ⌘⌥⇧C is Copy as Rich Text's in the note's body);
  // Alt+Shift+C elsewhere (A90). A new thread on the selection is the editor's Comment.
  global('note.comments', 'Show or Hide Comments', 'Note', [
    applePlatformOr('Mod+Alt+Shift+A', 'Alt+Shift+C'),
  ]),
  // T52 item 5: a thread on the note as a whole, with no passage: the Comments tab's composer.
  global('note.addNoteComment', 'Add Note Comment', 'Note'),
  // T17; a tab of the note's side panel since T51 (A936), the full graph one click away.
  global('note.localGraph', 'Show or Hide the Note’s Local Graph', 'Navigation'),
  global('app.trash', 'Trash', 'Navigation'),
  // PEN-68: every tag, with what each means. No default keys.
  global('app.tags', 'Tags', 'Navigation'),
  // PEN-377: every property, with its type, notes and options. No default keys.
  global('app.properties', 'Properties', 'Navigation'),
  global('app.tasks', 'Tasks', 'Navigation'),
  // T45 (A710): the open note in a window of its own (a popup on the web). ⌘⌥O (Alt+O elsewhere,
  // A90): free in the app, the browsers and macOS.
  global('note.openInNewWindow', 'Open in New Window', 'Note', [
    applePlatformOr('Mod+Alt+O', 'Alt+O'),
  ]),
  // PEN-354: open the current note, base or page in the notebook's configured Relay browser app.
  global('note.openInBrowser', 'Open in Browser', 'Note'),
  // T51 (A946): the open note in Quick Access (the menu bar icon, the sidebar, Android's Home),
  // or out of it. No default keys.
  global('note.pinQuickAccess', 'Pin or Unpin from Quick Access', 'Note'),
  // PEN-370: the heading the caret is under, as a Quick Access bookmark.
  global('note.bookmarkHeading', 'Add Heading to Quick Access', 'Note'),
  // PEN-372: the open note (a base, a page) as this device's Homepage. No default keys.
  global('note.setHomepage', 'Set as Homepage', 'Note'),
  // T45. Back and Forward in a note window: ⌘[ and ⌘] in the Mac app; in a browser its own
  // keys (the same ones) go back and forward, and the commands leave the keys to it.
  global('window.back', 'Back', 'Navigation', [applePlatformOr('Mod+[', 'Alt+Left')]),
  global('window.forward', 'Forward', 'Navigation', [applePlatformOr('Mod+]', 'Alt+Right')]),
  // T46 (D38, A720). The Mac app only: this window above other apps' windows (View menu, its
  // pin button). No default keys; bind them in Settings → Keyboard Shortcuts.
  global('window.keepOnTop', 'Keep on Top', 'General'),
  global('note.focusTitle', 'Edit the Note Title', 'Note'),
  // The header's Copy menu (T15): always the whole note. The editor's copy-markdown and
  // copy-rich-text (selection, or the whole note) carry T15's keys.
  global('note.copyMarkdown', 'Copy Note as Markdown', 'Note'),
  global('note.copyRich', 'Copy Note as Rich Text', 'Note'),
  // T52 item 4: the note's title, id, notebook and folders and its read_note call, for an agent
  // conversation (core's agentReference, the same text on every client). No default keys.
  global('note.copyAgentReference', 'Copy Agent Reference', 'Note'),
  // T19. Mod+Shift+W was the plan's key, and Mod+Alt+W the web build's (Alt+W off Apple
  // platforms, A90).
  global('journal.today', "Today's Note", 'Daily notes', ['Mod+D']),
  // PEN-140 (A1503): on the Mac ⇧⌘W is Close Window now, as in every tabbed Mac app, and ⌥⌘W
  // stays. Off Apple platforms (the Android app, which has no tabs) Ctrl+Shift+W stays too.
  global(
    'journal.thisWeek',
    "This Week's Note",
    'Daily notes',
    applePlatformOr(['Mod+Alt+W'], ['Mod+Shift+W', 'Alt+W']),
  ),
  global('journal.previous', 'Previous Day or Week', 'Daily notes'),
  global('journal.next', 'Next Day or Week', 'Daily notes'),
  global('journal.week', 'The Week of This Daily Note', 'Daily notes'),
  global('journal.calendar', 'Show the Calendar', 'Daily notes'),
  global('journal.settings', 'Time Zone and Templates', 'Daily notes'),
  // PEN-363: Settings → Templates, the notebooks' Templates folders. No default keys.
  global('app.templates', 'Templates Settings', 'General'),
  global('note.addTag', 'Add a Tag to This Note', 'Tags'),
  global('folder.new', 'New Folder', 'Folders', [
    applePlatformOr('Mod+Alt+Shift+N', 'Alt+Shift+N'),
  ]),
  global('folder.topLevel', 'File New Notes at the Top Level', 'Folders'),
  global('folder.sortManual', 'Sort the Current Folder: Manual', 'Folders'),
  global('folder.sortAlpha', 'Sort the Current Folder: A–Z', 'Folders'),
  global('folder.sortModified', 'Sort the Current Folder: Last Modified', 'Folders'),
  tree('folder.moveUp', 'Move the Focused Row Up', ['Alt+Up']),
  tree('folder.moveDown', 'Move the Focused Row Down', ['Alt+Down']),
  tree('folder.rename', 'Rename the Focused Folder', ['F2']),
  tree('folder.delete', 'Delete the Focused Folder', ['Delete', 'Backspace']),
  // #170 F5: Settings → Notebooks' actions, for the open note's git notebook (or the only
  // one), in the Mac app only (sources/git-commands.ts). No default keys.
  global('git.syncNow', 'Sync This Git Notebook Now', 'Sync'),
  global('git.signCommits', 'Sign This Git Notebook’s Commits, or Stop', 'Sync'),
  global('git.pushAfter', 'Set When This Git Notebook Pushes…', 'Sync'),
  global('git.pullEvery', 'Set How Often This Git Notebook Pulls…', 'Sync'),
  global('git.useToken', 'Use a Token for This Git Notebook…', 'Sync'),
  global('git.forgetToken', 'Forget This Git Notebook’s Token', 'Sync'),
  global('git.identity', 'Set This Git Notebook’s Commit Name and Email…', 'Sync'),
  global('git.reconfirmPurges', 'Confirm Delete for Good Again…', 'Sync'),
  global('git.remove', 'Remove This Git Notebook from This Mac…', 'Sync'),
  // T28. No default keys: users bind them in Settings → Keyboard Shortcuts (A70, A90).
  global('app.appearance', 'Appearance and Themes', 'Appearance'),
  // T42 (A576): which shortcuts the sidebar shows; Settings → Sidebar since PEN-146.
  global('app.display', 'Sidebar Settings', 'Appearance'),
  // T44 (A743): the line symbols, their names, colours and order. The picker's "Edit symbols…".
  global('app.symbols', 'Edit Line Symbols', 'Symbols'),
  global('theme.switch', 'Switch Theme…', 'Appearance'),
  global('theme.toggleDark', 'Toggle Dark Mode', 'Appearance'),
  // T41 (A501): the note column fills the window; in the Mac's View menu. ⌘⌥⇧W (Alt+Shift+W
  // elsewhere, A90).
  // PEN-140 (A1503): the main window's tabs. ⌘T, ⌘W and ⇧⌘T are the browser's on the web
  // (BROWSER_RESERVED): they reach the page as the Mac menu's accelerators. ⌃Tab, ⇧⌃Tab and
  // ⌘1–⌘9 are the page's own.
  // A1594: it opens a picker of notes (Quick Open's, with New Note), so its name ends with "…".
  global('tab.new', 'New Tab…', 'Tabs', ['Mod+T']),
  global('tab.close', 'Close Tab', 'Tabs', ['Mod+W']),
  global('tab.reopenClosed', 'Reopen Closed Tab', 'Tabs', ['Mod+Shift+T']),
  global('tab.closeOthers', 'Close Other Tabs', 'Tabs'),
  global('tab.closeRight', 'Close Tabs to the Right', 'Tabs'),
  global('tab.next', 'Show Next Tab', 'Tabs', [applePlatformOr('Ctrl+Tab', 'Mod+Tab')]),
  global('tab.previous', 'Show Previous Tab', 'Tabs', [
    applePlatformOr('Ctrl+Shift+Tab', 'Mod+Shift+Tab'),
  ]),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) =>
    global(`tab.select${n}`, `Show Tab ${n}`, 'Tabs', [`Mod+${n}`]),
  ),
  global('tab.selectLast', 'Show the Last Tab', 'Tabs', ['Mod+9']),
  global('tab.pin', 'Pin or Unpin Tab', 'Tabs'),
  global('tab.duplicate', 'Duplicate Tab', 'Tabs'),
  global('tab.moveToWindow', 'Move Tab to New Window', 'Tabs'),
  global('tab.all', 'Show All Tabs', 'Tabs'),
  // PEN-368: panes in the main window, each with its own tabs. No default keys (⌘\\, VS Code's
  // split, is Collapse the Sidebar); the View menu, a tab's menu and the palette have them.
  global('pane.splitRight', 'Split Right', 'Tabs'),
  global('pane.splitDown', 'Split Down', 'Tabs'),
  global('pane.focusNext', 'Focus Next Pane', 'Tabs'),
  global('pane.focusPrevious', 'Focus Previous Pane', 'Tabs'),
  global('pane.moveTab', 'Move Tab to Next Pane', 'Tabs'),
  global('pane.stack', 'Stack or Unstack Tabs', 'Tabs'),
  global('pane.close', 'Close Pane', 'Tabs'),
  // PEN-374: named layouts of panes and tabs, kept on this device.
  global('workspace.open', 'Workspaces…', 'Tabs'),
  global('workspace.save', 'Save Workspace…', 'Tabs'),
  global('note.fullWidth', 'Toggle Full-Width Notes', 'Note', [
    applePlatformOr('Mod+Alt+Shift+W', 'Alt+Shift+W'),
  ]),
];

/** The app's commands, then the editor's (formatting, then one "Insert: …" per block). */
export const COMMANDS: readonly CommandDefinition[] = [
  ...APP_COMMANDS,
  ...EDITOR_COMMANDS.map((command): CommandDefinition => ({
    id: command.id,
    title: command.title,
    area: command.area,
    keys: command.keys,
    scope: 'editor',
    ...(command.yields ? { yields: true } : {}),
  })),
];
