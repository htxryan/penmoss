/**
 * Every static user-visible command's metadata (id, title, area, scope, default keys) as pure
 * data in `@penmoss/core`, with zero imports so Node 24 loads it directly (ESLint rules,
 * dashboard Worker, web app, editor, and Android shortcut contract generator all read one source).
 */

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

type EditorCommandArea = 'Editor' | 'Insert' | 'Symbols';

/**
 * Where a command's keys act. `editor`: only while the note body has focus.
 * `tree`: only while a row of the folder tree has focus. `global`: anywhere.
 */
export type KeyScope = 'global' | 'editor' | 'tree';

/** Default key combinations: identical across platforms, or separate for Apple vs non-Apple. */
export type CommandKeys =
  readonly string[] | { readonly apple: readonly string[]; readonly other: readonly string[] };

export interface CommandSpec {
  readonly id: string;
  readonly title: string;
  readonly area: CommandArea;
  readonly keys: CommandKeys;
  readonly scope: KeyScope;
  readonly yields?: boolean;
  readonly hidden?: boolean;
  readonly pending?: string;
}

export interface EditorCommandSpec extends CommandSpec {
  readonly area: EditorCommandArea;
  readonly scope: 'editor';
}

/** Resolves a command's default key combinations for Apple vs non-Apple platforms. */
export function resolveCommandKeys(keys: CommandKeys, apple: boolean): readonly string[] {
  return 'apple' in keys ? (apple ? keys.apple : keys.other) : keys;
}

const platform = (
  apple: string | readonly string[],
  other: string | readonly string[],
): CommandKeys => ({
  apple: typeof apple === 'string' ? [apple] : apple,
  other: typeof other === 'string' ? [other] : other,
});

const global = (
  id: string,
  title: string,
  area: CommandArea,
  keys: CommandKeys = [],
  extra: Partial<Pick<CommandSpec, 'yields' | 'hidden' | 'pending'>> = {},
): CommandSpec => ({ id, title, area, keys, scope: 'global', ...extra });

const tree = (id: string, title: string, keys: readonly string[]): CommandSpec => ({
  id,
  title,
  area: 'Folders',
  keys,
  scope: 'tree',
  hidden: true,
});

const editor = (
  id: string,
  title: string,
  area: EditorCommandArea,
  keys: CommandKeys = [],
  extra: Partial<Pick<EditorCommandSpec, 'yields'>> = {},
): EditorCommandSpec => ({ id, title, area, keys, scope: 'editor', ...extra });

/** App and folder-tree commands, in registry order. */
export const APP_COMMAND_SPECS: readonly CommandSpec[] = [
  global('app.palette', 'Command Palette', 'General', ['Mod+K'], { hidden: true }),
  global('app.quickOpen', 'Quick Open Note…', 'Navigation', ['Mod+P']),
  global('app.newTabPicker', 'New Tab…', 'Tabs', [], { hidden: true }),
  global('app.search', 'Search Notes…', 'Navigation', ['Mod+Shift+F']),
  global('app.recent', 'Switch to a Recent Note', 'Navigation', ['Mod+E']),
  global('app.cheatsheet', 'Keyboard Shortcuts', 'General', ['Mod+/']),
  global('app.settings', 'Settings', 'General', ['Mod+,']),
  global('app.shortcuts', 'Customise Keyboard Shortcuts', 'General'),
  global('app.gitNotebooks', 'Notebook Settings', 'General'),
  global('app.status', 'GitHub Settings', 'General'),
  global('app.checkForUpdates', 'Check for Updates…', 'General'),
  global('app.privacy', 'Privacy Settings', 'General'),
  global('app.sendFeedback', 'Send Feedback', 'General'),
  global('app.home', 'Close the Note', 'Navigation'),
  global('app.homepage', 'Go to Homepage', 'Navigation'),
  global('note.random', 'Open Random Note', 'Navigation'),
  global('app.toggleSidebar', 'Collapse or Expand the Sidebar', 'Navigation', ['Mod+\\']),
  global('app.graph', 'Graph', 'Navigation', platform('Mod+Alt+G', 'Mod+Shift+G')),
  global('note.new', 'New Note', 'Note', platform('Mod+Alt+N', 'Alt+N')),
  global('base.new', 'New Base', 'Note'),
  global('page.new', 'New Page…', 'Note'),
  global('note.newFromTemplate', 'New Note from Template…', 'Note'),
  global('note.insertTemplate', 'Insert Template…', 'Note'),
  global('note.extract', 'Extract to New Note…', 'Note'),
  global('note.merge', 'Merge into Note…', 'Note'),
  global('app.capture', 'Quick Capture…', 'Note', ['Mod+Shift+K']),
  global('app.importObsidian', 'Import Obsidian Vault…', 'Note'),
  global('note.toggleSource', 'Toggle Markdown Source', 'Note', ['Mod+Shift+M']),
  global('note.find', 'Find in Note', 'Note', ['Mod+F']),
  global('note.findReplace', 'Find and Replace', 'Note', platform('Mod+Alt+F', 'Mod+H')),
  global('note.findNext', 'Find Next', 'Note', platform('Mod+G', 'F3')),
  global('note.findPrevious', 'Find Previous', 'Note', platform('Mod+Shift+G', 'Shift+F3')),
  global('note.delete', 'Move to Trash', 'Note'),
  global('note.move', 'Move to Folder…', 'Note'),
  global('note.history', 'Version History', 'Note', platform('Mod+Alt+Shift+H', 'Alt+Shift+H')),
  global('note.saveVersion', 'Save a Version of This Note Now', 'Note'),
  global('note.togglePanel', 'Show or Hide the Note Panel', 'Note'),
  global(
    'note.backlinks',
    'Show or Hide the Note’s Metadata',
    'Note',
    platform('Mod+Alt+Shift+I', 'Alt+Shift+I'),
  ),
  global('note.backlinksPanel', 'Show or Hide the Note’s Links', 'Navigation'),
  global('note.footnotesPanel', 'Show or Hide the Note’s Footnotes', 'Navigation'),
  global(
    'note.comments',
    'Show or Hide Comments',
    'Note',
    platform('Mod+Alt+Shift+A', 'Alt+Shift+C'),
  ),
  global('note.addNoteComment', 'Add Note Comment', 'Note'),
  global('note.localGraph', 'Show or Hide the Note’s Local Graph', 'Navigation'),
  global('app.trash', 'Trash', 'Navigation'),
  global('app.tags', 'Tags', 'Navigation'),
  global('app.properties', 'Properties', 'Navigation'),
  global('app.tasks', 'Tasks', 'Navigation'),
  global('note.openInNewWindow', 'Open in New Window', 'Note', platform('Mod+Alt+O', 'Alt+O')),
  global('note.openInBrowser', 'Open in Browser', 'Note'),
  global('note.pinQuickAccess', 'Pin or Unpin from Quick Access', 'Note'),
  global('note.bookmarkHeading', 'Add Heading to Quick Access', 'Note'),
  global('note.setHomepage', 'Set as Homepage', 'Note'),
  global('window.back', 'Back', 'Navigation', platform('Mod+[', 'Alt+Left')),
  global('window.forward', 'Forward', 'Navigation', platform('Mod+]', 'Alt+Right')),
  global('window.keepOnTop', 'Keep on Top', 'General'),
  global('note.focusTitle', 'Edit the Note Title', 'Note'),
  global('note.copyMarkdown', 'Copy Note as Markdown', 'Note'),
  global('note.copyRich', 'Copy Note as Rich Text', 'Note'),
  global('note.copyAgentReference', 'Copy Agent Reference', 'Note'),
  global('journal.today', 'Today’s Note', 'Daily notes', ['Mod+D']),
  global(
    'journal.thisWeek',
    'This Week’s Note',
    'Daily notes',
    platform(['Mod+Alt+W'], ['Mod+Shift+W', 'Alt+W']),
  ),
  global('journal.previous', 'Previous Day or Week', 'Daily notes'),
  global('journal.next', 'Next Day or Week', 'Daily notes'),
  global('journal.week', 'The Week of This Daily Note', 'Daily notes'),
  global('journal.calendar', 'Show the Calendar', 'Daily notes'),
  global('journal.settings', 'Time Zone and Templates', 'Daily notes'),
  global('app.templates', 'Templates Settings', 'General'),
  global('note.addTag', 'Add a Tag to This Note', 'Tags'),
  global('folder.new', 'New Folder', 'Folders', platform('Mod+Alt+Shift+N', 'Alt+Shift+N')),
  global('folder.topLevel', 'File New Notes at the Top Level', 'Folders'),
  global('folder.sortManual', 'Sort the Current Folder: Manual', 'Folders'),
  global('folder.sortAlpha', 'Sort the Current Folder: A–Z', 'Folders'),
  global('folder.sortModified', 'Sort the Current Folder: Last Modified', 'Folders'),
  tree('folder.moveUp', 'Move the Focused Row Up', ['Alt+Up']),
  tree('folder.moveDown', 'Move the Focused Row Down', ['Alt+Down']),
  tree('folder.rename', 'Rename the Focused Folder', ['F2']),
  tree('folder.delete', 'Delete the Focused Folder', ['Delete', 'Backspace']),
  global('git.syncNow', 'Sync This Git Notebook Now', 'Sync'),
  global('git.signCommits', 'Sign This Git Notebook’s Commits, or Stop', 'Sync'),
  global('git.pushAfter', 'Set When This Git Notebook Pushes…', 'Sync'),
  global('git.pullEvery', 'Set How Often This Git Notebook Pulls…', 'Sync'),
  global('git.useToken', 'Use a Token for This Git Notebook…', 'Sync'),
  global('git.forgetToken', 'Forget This Git Notebook’s Token', 'Sync'),
  global('git.identity', 'Set This Git Notebook’s Commit Name and Email…', 'Sync'),
  global('git.reconfirmPurges', 'Confirm Delete for Good Again…', 'Sync'),
  global('git.remove', 'Remove This Git Notebook from This Mac…', 'Sync'),
  global('app.appearance', 'Appearance and Themes', 'Appearance'),
  global('app.display', 'Sidebar Settings', 'Appearance'),
  global('app.symbols', 'Edit Line Symbols', 'Symbols'),
  global('theme.switch', 'Switch Theme…', 'Appearance'),
  global('theme.toggleDark', 'Toggle Dark Mode', 'Appearance'),
  global('tab.new', 'New Tab…', 'Tabs', ['Mod+T']),
  global('tab.close', 'Close Tab', 'Tabs', ['Mod+W']),
  global('tab.reopenClosed', 'Reopen Closed Tab', 'Tabs', ['Mod+Shift+T']),
  global('tab.closeOthers', 'Close Other Tabs', 'Tabs'),
  global('tab.closeRight', 'Close Tabs to the Right', 'Tabs'),
  global('tab.next', 'Show Next Tab', 'Tabs', platform('Ctrl+Tab', 'Mod+Tab')),
  global('tab.previous', 'Show Previous Tab', 'Tabs', platform('Ctrl+Shift+Tab', 'Mod+Shift+Tab')),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) =>
    global(`tab.select${n}`, `Show Tab ${n}`, 'Tabs', [`Mod+${n}`]),
  ),
  global('tab.selectLast', 'Show the Last Tab', 'Tabs', ['Mod+9']),
  global('tab.pin', 'Pin or Unpin Tab', 'Tabs'),
  global('tab.duplicate', 'Duplicate Tab', 'Tabs'),
  global('tab.moveToWindow', 'Move Tab to New Window', 'Tabs'),
  global('tab.all', 'Show All Tabs', 'Tabs'),
  global('pane.splitRight', 'Split Right', 'Tabs'),
  global('pane.splitDown', 'Split Down', 'Tabs'),
  global('pane.focusNext', 'Focus Next Pane', 'Tabs'),
  global('pane.focusPrevious', 'Focus Previous Pane', 'Tabs'),
  global('pane.moveTab', 'Move Tab to Next Pane', 'Tabs'),
  global('pane.stack', 'Stack or Unstack Tabs', 'Tabs'),
  global('pane.close', 'Close Pane', 'Tabs'),
  global('workspace.open', 'Workspaces…', 'Tabs'),
  global('workspace.save', 'Save Workspace…', 'Tabs'),
  global(
    'note.fullWidth',
    'Toggle Full-Width Notes',
    'Note',
    platform('Mod+Alt+Shift+W', 'Alt+Shift+W'),
  ),
];

const BLOCK_INSERT_SPECS: ReadonlyArray<readonly [string, string]> = [
  ['paragraph', 'Text'],
  ['heading1', 'Heading 1'],
  ['heading2', 'Heading 2'],
  ['heading3', 'Heading 3'],
  ['bulletList', 'Bulleted List'],
  ['orderedList', 'Numbered List'],
  ['taskList', 'Checklist'],
  ['blockquote', 'Quote'],
  ['horizontalRule', 'Divider'],
  ['codeBlock', 'Code Block'],
  ['table', 'Table'],
  ['callout', 'Callout'],
  ['callout-note', 'Note Callout'],
  ['callout-abstract', 'Abstract Callout'],
  ['callout-info', 'Info Callout'],
  ['callout-todo', 'Todo Callout'],
  ['callout-tip', 'Tip Callout'],
  ['callout-success', 'Success Callout'],
  ['callout-question', 'Question Callout'],
  ['callout-warning', 'Warning Callout'],
  ['callout-failure', 'Failure Callout'],
  ['callout-danger', 'Danger Callout'],
  ['callout-bug', 'Bug Callout'],
  ['callout-example', 'Example Callout'],
  ['callout-quote', 'Quote Callout'],
  ['toggle', 'Toggle'],
  ['mermaid', 'Diagram: Mermaid'],
  ['drawing', 'Diagram: Excalidraw'],
  ['base', 'Base'],
  ['blockMath', 'Math Block'],
  ['inlineMath', 'Inline Math'],
  ['footnote', 'Footnote'],
  ['hiddenComment', 'Hidden Comment'],
  ['wikilink', 'Link to Note'],
  ['embed', 'Embed Note'],
  ['image', 'Image'],
  ['file', 'File'],
  ['symbol', 'Symbol'],
];

/** Static editor commands, in registry order. */
export const EDITOR_COMMAND_SPECS: readonly EditorCommandSpec[] = [
  editor('editor.bold', 'Bold', 'Editor', ['Mod+B']),
  editor('editor.italic', 'Italic', 'Editor', ['Mod+I']),
  editor('editor.strike', 'Strikethrough', 'Editor', ['Mod+Shift+S']),
  editor('editor.code', 'Inline Code', 'Editor', ['Mod+Shift+E']),
  editor('editor.highlight', 'Highlight', 'Editor', ['Mod+Shift+H']),
  editor('editor.link', 'Link Selected Text', 'Editor', ['Mod+K'], { yields: true }),
  editor('editor.toolbar', 'Focus the Formatting Toolbar', 'Editor', ['Alt+F10'], { yields: true }),
  editor('editor.comment', 'Comment', 'Editor', platform('Mod+Alt+Shift+M', 'Alt+Shift+M')),
  editor('editor.paragraph', 'Turn into Text', 'Editor', platform('Mod+Alt+0', 'Mod+Shift+0')),
  ...[1, 2, 3, 4, 5, 6].map((level) =>
    editor(
      `editor.heading${level}`,
      `Heading ${level}`,
      'Editor',
      platform(`Mod+Alt+${level}`, `Mod+Shift+${level}`),
    ),
  ),
  editor('editor.bulletList', 'Bulleted List', 'Editor', ['Mod+Shift+8']),
  editor('editor.orderedList', 'Numbered List', 'Editor', ['Mod+Shift+7']),
  editor('editor.taskList', 'Checklist', 'Editor', ['Mod+Shift+9']),
  editor('editor.dueDate', 'Set Due Date…', 'Editor', ['Mod+Shift+D']),
  editor('editor.blockquote', 'Quote', 'Editor', ['Mod+Shift+B']),
  editor('editor.codeBlock', 'Code Block', 'Editor', platform('Mod+Alt+C', 'Alt+C')),
  editor(
    'editor.hiddenComment',
    'Toggle Hidden Comment',
    'Editor',
    platform('Mod+Alt+/', 'Mod+Shift+/'),
  ),
  editor('editor.footnote', 'Insert Footnote', 'Insert'),
  editor('editor.undo', 'Undo', 'Editor', ['Mod+Z']),
  editor('editor.redo', 'Redo', 'Editor', ['Mod+Shift+Z', 'Mod+Y']),
  editor('editor.moveBlockUp', 'Move Block Up', 'Editor', ['Alt+Shift+Up'], { yields: true }),
  editor('editor.moveBlockDown', 'Move Block Down', 'Editor', ['Alt+Shift+Down'], { yields: true }),
  editor('editor.duplicateBlock', 'Duplicate Block', 'Editor'),
  editor('editor.deleteBlock', 'Delete Block', 'Editor'),
  editor('editor.indent', 'Indent', 'Editor'),
  editor('editor.outdent', 'Outdent', 'Editor'),
  editor('editor.previousCell', 'Previous Cell', 'Editor'),
  editor('editor.nextCell', 'Next Cell', 'Editor'),
  editor('editor.addRow', 'Add Row', 'Editor'),
  editor('editor.addColumn', 'Add Column', 'Editor'),
  editor('editor.fold', 'Fold', 'Editor', platform('Mod+Alt+[', 'Mod+Shift+[')),
  editor('editor.unfold', 'Unfold', 'Editor', platform('Mod+Alt+]', 'Mod+Shift+]')),
  editor('editor.foldAll', 'Fold All', 'Editor'),
  editor('editor.unfoldAll', 'Unfold All', 'Editor'),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((slot) =>
    editor(
      `editor.symbol${slot}`,
      `Toggle Symbol ${slot}`,
      'Symbols',
      platform(`Ctrl+${slot}`, `Alt+Shift+${slot}`),
    ),
  ),
  editor('editor.symbolPicker', 'Symbols…', 'Symbols', platform('Ctrl+0', 'Alt+Shift+0')),
  editor('copy-markdown', 'Copy as Markdown', 'Editor', ['Mod+Shift+C']),
  editor('copy-rich-text', 'Copy as Rich Text', 'Editor', platform(['Mod+Alt+Shift+C'], [])),
  editor('editor.insertBlock', 'Insert a Block…', 'Insert'),
  ...BLOCK_INSERT_SPECS.map(([id, label]) =>
    editor(`editor.insert.${id}`, `Insert: ${label}`, 'Insert'),
  ),
];

/** Every static command in the app, app/tree commands first, then editor commands. */
export const COMMAND_SPECS: readonly CommandSpec[] = [
  ...APP_COMMAND_SPECS,
  ...EDITOR_COMMAND_SPECS,
];
