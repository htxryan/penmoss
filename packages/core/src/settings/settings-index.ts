/**
 * Search Settings (PEN-146): every setting a person can look for, the page it is on and the group
 * there, and how a query finds it. Plain data in `@penmoss/core` so both the web app and the
 * usage dashboard's session player (PEN-178) read one list. Privacy and Logs labels are supplied
 * via `buildSettingsIndex(said)` because `@penmoss/core` stays below `@penmoss/analytics` (A1970).
 */
import type { PluginFeature } from './plugin-features';
import { SETTINGS_GROUP_SPECS, settingsPagesOn, type SettingsGroupId } from './settings-pages';
import type { IconName } from '../ui-data/icon-paths';

/** A label in kebab case: `Today’s Note` → `todays-note`, `Copy Settings…` → `copy-settings`. */
export function settingId(label: string): string {
  return label
    .toLowerCase()
    .replace(/[’'‘]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Sections of Settings (T20 onwards), in the nav's order (PEN-146): five groups, Look and Feel,
 * Writing, Notebooks, Agents and This Mac. Appearance first, so `/settings` opens there, as the
 * phone's Settings lists it first (T39 pass 3, A551).
 */
export const SETTINGS_SECTIONS = [
  // Look and Feel.
  'appearance',
  'sidebar',
  'note',
  'symbols',
  // Writing.
  'journal',
  // PEN-363: each notebook's Templates folder.
  'templates',
  'quick-capture',
  'shortcuts',
  // AI Descriptions (PEN-161): a short description of each note, for agents.
  'ai-descriptions',
  // Notebooks: the Mac app's git notebooks (T50, A856), each with a page of its own (A1098).
  'git-notebooks',
  // Plugins (PEN-296): each notebook's, on this device.
  'plugins',
  // Agents: the agents that reach them (A1098), and what they changed.
  'agents',
  'agent-activity',
  // This Mac: search by meaning (T78, A1158), the GitHub sign-in (T57, T82), Auto-Update
  // (T64 item 2, A1196) and Privacy, usage analytics and the logs (PEN-137). In a browser at a
  // relay's /app, This Browser (PEN-202) heads the group.
  'this-browser',
  'browser-extension',
  'meaning',
  'github',
  'updates',
  'privacy',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The nav's groups (PEN-146), each naming its scope once: core's, as the Mac names them. */
export type SettingsGroup = SettingsGroupId;

export const SETTINGS_GROUPS: ReadonlyArray<{
  readonly id: SettingsGroup;
  readonly label: string;
  /** Said once, at the group's heading: nothing under This Mac syncs. */
  readonly scope?: string;
}> = SETTINGS_GROUP_SPECS.map(({ id, label, scope }) => ({
  id,
  label,
  ...(scope ? { scope } : {}),
}));

/**
 * Each section's name in the nav, its group, its icon and the command that opens it, in the
 * nav's order: core's registry (`@penmoss/core/settings-pages`), which Android's Settings reads
 * too. One icon per section, the same on the phone (A902); the nav draws it, and so does the
 * usage dashboard's session player (PEN-178).
 */
export const SETTINGS_PAGES: ReadonlyArray<{
  readonly id: SettingsSection;
  readonly label: string;
  readonly group: SettingsGroup;
  readonly icon: IconName;
  readonly command?: string;
}> = settingsPagesOn('mac').map(({ id, label, group, icon, command }) => ({
  id: id as SettingsSection,
  label,
  group,
  icon: icon as IconName,
  ...(command ? { command } : {}),
}));

/** Analytics Data's icon, its entry set in under Privacy (PEN-137, PrivacyNavEntry). */
export const PRIVACY_DATA_ICON: IconName = 'checklist';

const pageLabel = (section: SettingsSection): string =>
  SETTINGS_PAGES.find((page) => page.id === section)?.label ?? section;

export interface SettingEntry {
  /** The row's `data-setting`: its label in kebab case. */
  readonly id: string;
  readonly label: string;
  readonly section: SettingsSection;
  /** The group on its page ("Text" on Appearance), when the page has groups. */
  readonly group?: string;
  /** The row's help, which a query reads too. */
  readonly help?: string;
  /** Other names people use for it ("typeface", "text size"). */
  readonly aliases?: readonly string[];
  /** The feature whose built-in plugin shows it (PEN-389): absent while that plugin is off. */
  readonly feature?: PluginFeature;
}

/** Analytics copy keys read by Privacy and Logs entries in the settings index. */
export type SettingsPrivacyCopyKey =
  | 'privacy.share.label'
  | 'privacy.share.hint'
  | 'privacy.viewData.label'
  | 'privacy.lead'
  | 'privacy.id.label'
  | 'privacy.resetId.button'
  | 'privacy.forget.button'
  | 'forget.title'
  | 'privacy.logs.label'
  | 'privacy.logs.button'
  | 'privacy.advanced.label'
  | 'limits.events.days.label'
  | 'limits.events.max.label'
  | 'limits.usage.title'
  | 'limits.logs.fileKb.label'
  | 'limits.logs.files.label'
  | 'limits.logs.days.label'
  | 'limits.logs.title'
  | 'limits.report.hours.label'
  | 'limits.report.lines.label'
  | 'limits.report.kb.label'
  | 'limits.report.title';

/**
 * A setting with a page and group, and its id, made from its label; `id` names a row whose
 * `data-setting` differs (two rows of one label on a page).
 */
const at =
  (section: SettingsSection, group?: string) =>
  (
    label: string,
    extra: Omit<SettingEntry, 'id' | 'label' | 'section' | 'group'> & { readonly id?: string } = {},
  ) =>
    ({
      id: settingId(label),
      label,
      section,
      ...(group ? { group } : {}),
      ...extra,
    }) satisfies SettingEntry;

const theme = at('appearance', 'Theme');
const text = at('appearance', 'Text');
const macWindow = at('appearance', 'Window');
const shortcuts = at('sidebar', 'Shortcuts');
const sections = at('sidebar', 'Sections');
const layout = at('note', 'Layout');
const noteBar = at('note');
const bases = at('note', 'Bases');
const launch = at('note', 'Launch');
const saves = at('quick-capture', 'Saves To');
const captureMac = at('quick-capture', 'This Mac');
const links = at('quick-capture', 'Links');
const between = at('git-notebooks', 'Between Notebooks');
const privacy = at('privacy');
const advanced = at('privacy', 'Advanced');
const browserExtension = at('browser-extension', 'This Mac');
const browserExtensionGet = at('browser-extension', 'Get the Extension');

const USAGE = ['analytics', 'telemetry', 'usage', 'retention', 'history', 'limit'];
const LOGS = ['logs', 'diagnostics', 'disk space', 'retention'];
const REPORTS = ['logs', 'diagnostics', 'bug report', 'feedback'];

/** Builds every setting a query can find, page by page in the nav's order. */
export function buildSettingsIndex(
  said: (key: SettingsPrivacyCopyKey) => string,
): readonly SettingEntry[] {
  return [
    // Appearance.
    theme('Mode', {
      help: 'Light, dark, or the same as this Mac',
      aliases: ['dark mode', 'light mode', 'night'],
    }),
    theme('Theme', { aliases: ['colours', 'colors'] }),
    theme('Customise Theme', {
      help: 'Your own copy of a theme, its colours and fonts',
      aliases: ['customize', 'duplicate', 'theme editor', 'colours', 'colors'],
    }),
    text('Interface Font', { aliases: ['typeface', 'ui font', 'menu font'] }),
    text('Note Font', { aliases: ['typeface', 'editor font'] }),
    text('Note Font Size', { aliases: ['text size', 'font size', 'zoom', 'bigger', 'smaller'] }),
    text('Show Tooltips After', { aliases: ['tooltip', 'hover', 'delay'] }),
    macWindow('Compact Title Bar', {
      help: 'Reopens the windows; your notes are saved first',
      aliases: ['toolbar', 'window'],
    }),
    // Sidebar.
    shortcuts('Search', { help: 'Always shown' }),
    shortcuts('Tags'),
    shortcuts('Tasks'),
    shortcuts('Today', { aliases: ['daily note', 'journal'] }),
    shortcuts('This Week', { aliases: ['weekly note'] }),
    shortcuts('Graph'),
    shortcuts('Commands', { aliases: ['command palette'] }),
    sections('Quick Access', { aliases: ['pinned', 'favourites', 'favorites'] }),
    sections('Show Notebook Names'),
    sections('Recent Notes', { help: 'How many notes it shows', aliases: ['recent', 'history'] }),
    sections('Notebooks'),
    sections('Calendar'),
    // The Tags section, apart from the Tags shortcut above.
    sections('Tags', { id: 'tags-section' }),
    // Note.
    layout('Note Width', { aliases: ['full width', 'wide', 'column'] }),
    layout('Note Panel', {
      help: 'Backlinks, outline and metadata beside the note',
      aliases: ['backlinks', 'outline', 'info panel'],
    }),
    launch('On Launch', {
      help: 'Last Session, Today’s Note, Homepage or New Note',
      aliases: ['startup', 'start', 'open at launch', 'restore', 'session', 'default note'],
      feature: 'homepage',
    }),
    launch('Homepage', {
      help: 'The note On Launch and Go to Homepage open',
      aliases: ['home page', 'start page', 'default note', 'startup note'],
      feature: 'homepage',
    }),
    noteBar('Title Bar Buttons', {
      aliases: ['markdown source', 'copy', 'pin', 'new window', 'move to trash'],
    }),
    noteBar('Under the Title', {
      aliases: ['notebook', 'folder', 'created', 'edited', 'tags', 'metadata'],
    }),
    noteBar('In the Status Bar', {
      aliases: ['word count', 'words', 'characters', 'reading time', 'token count'],
    }),
    bases('Guided New Base', {
      help: 'New Base asks for its notes, properties and layout',
      aliases: ['new base', 'base', 'wizard', 'steps', 'blank base', 'database'],
    }),
    // Symbols.
    at('symbols')('Symbols', {
      help: 'Mark a line with a symbol at its start',
      aliases: ['line symbols', 'markers', 'star', 'emoji', 'colour', 'color'],
    }),
    at('symbols')('Add a Symbol or List Item', {
      help: 'Up to nine: a symbol, Checkbox, Bulleted or Numbered List Item',
    }),
    at('symbols')('Change Their Shortcuts', { aliases: ['symbol keys', 'keys'] }),
    at('symbols')('Restore Defaults', { aliases: ['reset symbols'] }),
    // Daily Notes.
    at('journal')('Time Zone', { aliases: ['timezone', 'today', 'date'] }),
    at('journal')('Daily Template', { aliases: ['template', 'placeholder', 'journal'] }),
    at('journal')('Weekly Template', { aliases: ['template', 'week'] }),
    // Templates (PEN-363).
    at('templates')('Templates Folder', {
      help: 'The folder whose notes are templates',
      aliases: ['template', 'templater', 'placeholder'],
    }),
    at('templates')('Folder Templates', {
      help: 'The template a new note in a folder starts from',
      aliases: ['template', 'folder template', 'new note'],
    }),
    // Quick Capture.
    saves('Today’s Note'),
    saves('New Note in Inbox', { aliases: ['inbox'] }),
    saves('Notebook', { help: 'Your primary notebook' }),
    links('Save Page Text', {
      help: 'When a capture holds a link, start with its page’s text and pictures saved in a new note.',
      aliases: ['clip', 'web clipper', 'web page', 'article', 'link'],
    }),
    links('Save Screenshot', {
      help: 'Start with a full-length picture of the page saved too.',
      aliases: ['clip', 'screenshot', 'web page', 'full page'],
    }),
    captureMac('Shortcut from Any App', { aliases: ['hotkey', 'global shortcut', 'keys'] }),
    captureMac('Show in the Menu Bar', {
      help: 'Quick Capture, Today’s Journal and Quick Access',
      aliases: ['menu bar icon', 'tray', 'status bar'],
    }),
    // Keyboard Shortcuts.
    at('shortcuts')('Keyboard Shortcuts', {
      aliases: ['keys', 'hotkeys', 'key bindings', 'keybindings'],
    }),
    // AI Descriptions (PEN-161).
    at('ai-descriptions')('Describe Notes', {
      help: 'AI writes a short description of each note, for agents',
      aliases: ['ai', 'description', 'descriptions', 'claude', 'summary', 'summaries'],
    }),
    at('ai-descriptions')('Describe a Note', {
      help: 'After a pause, or at each sync',
      aliases: ['ai', 'description', 'when'],
    }),
    at('ai-descriptions')('Describe All Notes', {
      help: 'Every notebook’s notes that want a description, now',
      aliases: ['ai', 'description', 'describe notes now', 'bulk', 'every note', 'all notebooks'],
    }),
    at('ai-descriptions', 'AI Provider')('AI Provider', {
      help: 'Anthropic with an API key, or Claude Code on this Mac',
      aliases: ['ai', 'provider', 'claude', 'claude code', 'anthropic', 'api key', 'key'],
    }),
    at('ai-descriptions', 'AI Provider')('Model', {
      aliases: ['ai', 'claude', 'haiku', 'sonnet'],
    }),
    at('ai-descriptions', 'Note Prompt')('Note Prompt', {
      help: 'What the AI is asked for each note, with tokens',
      aliases: ['ai', 'description', 'claude', 'prompt', 'template'],
    }),
    // A tag's description (A1677): what the Tags page's Generate AI Description sends.
    at('ai-descriptions', 'Tag Prompt')('Tag Prompt', {
      help: 'What the AI is asked to generate a tag’s description, with tokens',
      aliases: ['ai', 'claude', 'prompt', 'tags', 'tag description', 'template'],
    }),
    // All Notebooks.
    at('git-notebooks')('Add Notebook', { aliases: ['git', 'repository', 'clone', 'github'] }),
    between('Primary Notebook', {
      help: 'Holds your journal, Inbox and these settings',
      aliases: ['default notebook', 'journal'],
    }),
    between('Keep Settings in Step', {
      help: 'The primary notebook’s changes go to the others',
      aliases: ['sync settings'],
    }),
    between('Copy Tags When Copying Notes'),
    between('Copy Settings…'),
    at('git-notebooks')('Commit Identity', {
      help: 'The name and email commits are made with',
      aliases: [
        'commits from this mac',
        'author',
        'commit name',
        'commit email',
        'signing',
        'git config',
      ],
    }),
    // Plugins (PEN-296): Pages' row, in every notebook.
    at('git-notebooks')('Relay URL', {
      aliases: ['relay', 'open in browser', 'browser', 'app.penmoss.app', 'mcp.penmoss.app'],
    }),
    at('plugins')('Pages', {
      help: 'Small web apps in your notebook, made with your agents',
      aliases: ['plugins', 'plug-ins', 'extensions', 'web app', 'artifact', 'page', 'turn off'],
    }),
    // The plugins that come with Penmoss (PEN-367, PEN-371, PEN-364, PEN-361), with their settings.
    at('plugins')('Natural Language Dates', {
      help: 'Type @ and a day to put that date in a note',
      aliases: ['dates', 'today', 'tomorrow', 'insert dates as', 'date format', 'iso date'],
    }),
    at('plugins')('Icons', {
      help: 'An icon of their own for notes, folders and tags',
      aliases: ['icon', 'emoji', 'set icon'],
    }),
    at('plugins')('Advanced Tables', {
      help: 'Sort a table by a column, and fill cells from formulas',
      aliases: ['tables', 'sort', 'formulas', 'tblfm'],
    }),
    at('plugins')('Outliner', {
      help: 'Move a list item with its children, and zoom into one',
      aliases: ['outline', 'list', 'move item', 'zoom', 'hoist'],
    }),
    // Same Plugins in Every Notebook (PEN-338): this Mac's, shown with more than one notebook.
    at('plugins')('Same Plugins in Every Notebook', {
      help: 'Every notebook uses the primary notebook’s plugins',
      aliases: ['sync plugins', 'all notebooks', 'between notebooks', 'primary notebook'],
    }),
    // Install from GitHub… and Check for Updates (PEN-296 T9).
    at('plugins')('From GitHub', {
      help: 'Copies a plugin’s latest release into this notebook',
      aliases: ['install from github', 'install plugin', 'add plugin', 'plugin', 'github'],
    }),
    at('plugins')('Plugin Updates', {
      help: 'Compares each plugin installed from GitHub with its latest release',
      aliases: ['check for updates', 'update plugin', 'plugin update'],
    }),
    // Agents.
    // Each label is its row's (PEN-137): the card's heading, the group's heading.
    at('agents')('The penmoss Command', {
      help: 'Agents read and edit your notes through it',
      aliases: ['cli', 'terminal', 'install'],
    }),
    at('agents')('Agent Copies on This Mac', {
      aliases: ['connected', 'connect an agent', 'claude code', 'codex', 'mcp', 'disconnect'],
    }),
    at('agent-activity')('Agent Activity', {
      id: 'agent-activity-filters',
      help: 'What agents changed, in every notebook, with Undo',
      aliases: ['undo', 'history', 'changes'],
    }),
    // Semantic Search (A1566; once Search by Meaning).
    at('meaning')('Semantic Search', {
      help: 'Runs on this Mac. Your notes never leave it.',
      aliases: [
        'search by meaning',
        'find notes by meaning',
        'embeddings',
        'ai search',
        'similar notes',
      ],
    }),
    at('meaning')('Indexing', { aliases: ['progress', 'download'] }),
    at('meaning')('Model', {
      help: 'Delete Model… frees its space on this Mac',
      aliases: [
        'embeddinggemma',
        'licence',
        'license',
        'size',
        'delete model',
        'remove model',
        'disk space',
      ],
    }),
    // Recreate Index… on, Delete Index… off (A1595).
    at('meaning')('Semantic Index', {
      help: 'Recreate it while on, or delete it while off',
      aliases: [
        'semantic index',
        'recreate index',
        'rebuild index',
        'reindex',
        'delete index',
        'vectors',
        'disk space',
      ],
    }),
    // This Browser (PEN-202), at a relay's /app only.
    at('this-browser')('Keep Notebooks Here', {
      help: 'Keep your notebooks in this browser, or nothing past the tab',
      aliases: ['shared computer', 'my computer', 'public computer', 'forget'],
    }),
    at('this-browser')('Sign Out', {
      help: 'Signs out of this browser and forgets its notebooks',
      aliases: ['log out', 'logout'],
    }),
    // GitHub.
    at('github')('GitHub Account', {
      help: 'Sign in with GitHub, kept in this Mac’s Keychain',
      aliases: ['sign in', 'sign out', 'log in', 'login', 'keychain'],
    }),
    at('github')('GitHub Token', {
      help: 'A token pasted instead of signing in',
      aliases: ['use a token instead', 'personal access token', 'pat'],
    }),
    at('github', 'Used For')('Adding Notebooks', {
      help: 'Lists your repositories when git has no sign-in',
    }),
    at('github', 'Used For')('Send Feedback', {
      help: 'Files an issue in htxryan/penmoss with your GitHub account',
      aliases: ['bug report', 'outbox', 'waiting'],
    }),
    // Updates.
    at('updates')('Version', {
      help: 'Whether this Mac has the newest Penmoss',
      aliases: ['check now', 'check for updates', 'up to date', 'install', 'about'],
    }),
    at('updates')('Open Source Notices', {
      help: 'The licences of the open source software Penmoss includes',
      aliases: ['licences', 'licenses', 'third-party notices', 'credits', 'about', 'lucide'],
    }),
    at('updates')('Update Automatically', {
      help: 'Checks at launch and every hour, and asks before restarting',
      aliases: ['auto-update', 'auto update'],
    }),
    at('updates')('Update Channel', {
      help: 'Alpha gets every build from main: newest features, may break',
      aliases: ['alpha', 'stable', 'beta'],
    }),
    at('updates')('What’s New', { aliases: ['release notes', 'changelog', 'earlier versions'] }),
    // Privacy (PEN-137): usage analytics and the logs; the limits under Advanced.
    privacy(said('privacy.share.label'), {
      help: said('privacy.share.hint'),
      aliases: [
        'analytics',
        'telemetry',
        'tracking',
        'usage',
        'usage data',
        'statistics',
        'opt out',
        'consent',
      ],
    }),
    privacy(said('privacy.viewData.label'), {
      help: said('privacy.lead'),
      aliases: ['analytics', 'telemetry', 'tracking', 'events', 'what is recorded', 'usage'],
    }),
    privacy(said('privacy.id.label'), {
      aliases: ['analytics', 'telemetry', 'install id', 'identifier'],
    }),
    privacy(said('privacy.resetId.button'), {
      aliases: ['analytics', 'telemetry', 'new id', 'reset'],
    }),
    privacy(said('privacy.forget.button'), {
      help: said('forget.title'),
      aliases: ['analytics', 'telemetry', 'tracking', 'forget', 'erase', 'gdpr', 'delete data'],
    }),
    privacy(said('privacy.logs.label'), {
      help: said('privacy.logs.button'),
      aliases: ['logs', 'log file', 'diagnostics', 'debug', 'crash'],
    }),
    privacy(said('privacy.advanced.label'), {
      aliases: ['analytics', 'telemetry', 'limits', 'storage', 'retention', 'diagnostics'],
    }),
    advanced(said('limits.events.days.label'), {
      help: said('limits.usage.title'),
      aliases: USAGE,
    }),
    advanced(said('limits.events.max.label'), { help: said('limits.usage.title'), aliases: USAGE }),
    advanced(said('limits.logs.fileKb.label'), { help: said('limits.logs.title'), aliases: LOGS }),
    advanced(said('limits.logs.files.label'), { help: said('limits.logs.title'), aliases: LOGS }),
    advanced(said('limits.logs.days.label'), { help: said('limits.logs.title'), aliases: LOGS }),
    advanced(said('limits.report.hours.label'), {
      help: said('limits.report.title'),
      aliases: REPORTS,
    }),
    // The two At Most rows, lines and size, are told apart by their own ids.
    advanced(said('limits.report.lines.label'), {
      id: 'report-at-most-lines',
      help: `${said('limits.report.title')}: lines`,
      aliases: REPORTS,
    }),
    advanced(said('limits.report.kb.label'), {
      id: 'report-at-most-kb',
      help: `${said('limits.report.title')}: KB`,
      aliases: REPORTS,
    }),
    browserExtension('Connect Browsers', {
      help: 'Register Penmoss as a native messaging host for installed Chromium and Firefox browsers on this Mac.',
      aliases: [
        'extension',
        'chrome',
        'firefox',
        'edge',
        'brave',
        'arc',
        'native messaging',
        'clipper',
      ],
    }),
    browserExtensionGet('Chrome and Chromium Browsers', {
      help: 'Works in Chrome, Edge, Brave, Arc, Vivaldi, Opera and Chromium.',
      aliases: ['extension', 'chrome web store'],
    }),
    browserExtensionGet('Firefox and Gecko Browsers', {
      help: 'Works in Firefox, Zen and LibreWolf.',
      aliases: ['extension', 'firefox add-ons', 'amo'],
    }),
  ];
}

/** A result: the setting, where its label matched the query (to mark), and its place. */
export interface SettingMatch {
  readonly entry: SettingEntry;
  /** `[start, end)` ranges of the label that the query's words matched. */
  readonly marks: ReadonlyArray<readonly [number, number]>;
  /** "Appearance › Text": the page, and the group on it. */
  readonly place: string;
}

const fold = (value: string) => value.toLowerCase().replace(/[’‘]/g, "'");

/**
 * Shared 5-tier ranker for Search Settings across Mac and Android (PEN-146, PEN-409, A1985):
 * 0 = label starts with query, 1 = a word in label starts with query, 2 = label contains query
 * or every query word, 3 = an alias contains query, 4 = match via help/section/group.
 */
export function rankSettingMatch(
  normalizedQuery: string,
  words: readonly string[],
  label: string,
  aliases: readonly string[],
  extraParts: readonly (string | undefined)[],
): number | null {
  const foldedLabel = fold(label);
  const haystack = [foldedLabel, ...aliases, ...extraParts]
    .filter(Boolean)
    .map((part) => fold(part!))
    .join('\n');
  if (!words.every((word) => haystack.includes(word))) return null;
  return foldedLabel.startsWith(normalizedQuery)
    ? 0
    : foldedLabel.split(/[^a-z0-9']+/).some((part) => part.startsWith(normalizedQuery))
      ? 1
      : foldedLabel.includes(normalizedQuery) || words.every((word) => foldedLabel.includes(word))
        ? 2
        : aliases.some((alias) => fold(alias).includes(normalizedQuery))
          ? 3
          : 4;
}

/**
 * The settings a query finds, best first. Every word of the query must be in the setting's
 * label, help, other names, page or group; a label that starts with the query ranks first,
 * then one with a word that starts with it, then a label that has it anywhere, then the rest.
 * Only sections in `available` (the ones this build shows) are searched.
 */
export function searchSettings(
  query: string,
  index: readonly SettingEntry[],
  available: ReadonlySet<SettingsSection> | readonly SettingsSection[] = SETTINGS_PAGES.map(
    (page) => page.id,
  ),
  featureOn: (feature: PluginFeature) => boolean = () => true,
): SettingMatch[] {
  const q = fold(query.trim().replace(/\s+/g, ' '));
  if (!q) return [];
  const words = q.split(' ');
  const shown = available instanceof Set ? available : new Set(available);
  const found: Array<{ match: SettingMatch; rank: number; order: number }> = [];
  index.forEach((entry, order) => {
    if (!shown.has(entry.section)) return;
    if (entry.feature && !featureOn(entry.feature)) return;
    const page = pageLabel(entry.section);
    const rank = rankSettingMatch(q, words, entry.label, entry.aliases ?? [], [
      entry.help,
      page,
      entry.group,
    ]);
    if (rank === null) return;
    found.push({
      match: {
        entry,
        marks: marksOf(fold(entry.label), words),
        place: entry.group ? `${page} › ${entry.group}` : page,
      },
      rank,
      order,
    });
  });
  found.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return found.map((each) => each.match);
}

/** Phone page id in `settingsPagesOn('phone')` for Android's Search Settings index (A1985). */
type PhoneSettingsPageId =
  | 'appearance'
  | 'home'
  | 'note'
  | 'symbols'
  | 'daily'
  | 'templates'
  | 'capture'
  | 'ai-descriptions'
  | 'shortcuts'
  | 'git'
  | 'plugins'
  | 'agent-activity'
  | 'storage'
  | 'github'
  | 'whatsnew'
  | 'privacy';

/** One row in Android's Search Settings index, generated into `SettingsSearchCore.kt` (A1985). */
export interface PhoneSettingIndexSpec {
  readonly id: string;
  readonly label: string;
  readonly section: string;
  readonly page: PhoneSettingsPageId;
  readonly help?: string;
  /** Analytics copy key resolved via `AnalyticsCopy.text(...)` on Android (keeps core below analytics, A1970). */
  readonly helpKey?: SettingsPrivacyCopyKey;
  readonly aliases: readonly string[];
  readonly feature?: PluginFeature;
}

const phoneEntry = (
  label: string,
  section: string,
  page: PhoneSettingsPageId,
  help: string | null,
  aliases: readonly string[],
  extra: {
    readonly id?: string;
    readonly helpKey?: SettingsPrivacyCopyKey;
    readonly feature?: PluginFeature;
  } = {},
): PhoneSettingIndexSpec => ({
  id: extra.id ?? settingId(label),
  label,
  section,
  page,
  ...(help !== null ? { help } : {}),
  ...(extra.helpKey ? { helpKey: extra.helpKey } : {}),
  aliases,
  ...(extra.feature ? { feature: extra.feature } : {}),
});

const PHONE_PRIVACY = 'Privacy';
const PHONE_PRIVACY_ADVANCED = 'Privacy › Advanced';

/** Every setting on the phone's Settings, screen by screen in the list's order (PEN-146, A1985). */
export const PHONE_SETTINGS_INDEX: readonly PhoneSettingIndexSpec[] = [
  phoneEntry('Mode', 'Appearance', 'appearance', 'Light, dark, or the same as this phone', [
    'dark',
    'light',
    'night',
    'system',
  ]),
  phoneEntry('Theme', 'Appearance', 'appearance', 'Penmoss, Paper, Slate, Nord and your own', [
    'colours',
    'colors',
    'palette',
  ]),
  phoneEntry(
    'Customise Theme',
    'Appearance',
    'appearance',
    'Your own copy of a theme, its colours and fonts',
    ['customize', 'theme editor', 'custom theme', 'duplicate'],
  ),
  phoneEntry('Interface Font', 'Appearance', 'appearance', 'The app’s own text', ['typeface']),
  phoneEntry('Note Font', 'Appearance', 'appearance', 'Your notes’ text', ['typeface']),
  phoneEntry('Note Font Size', 'Appearance', 'appearance', '12 to 28 px', [
    'text size',
    'bigger',
    'smaller',
  ]),
  phoneEntry('Shortcuts on Home', 'Home', 'home', 'Tags, Today, This Week, Graph and Commands', [
    'hide',
    'sidebar',
    'buttons',
  ]),
  phoneEntry(
    'Sections',
    'Home',
    'home',
    'Quick Access, Recent Notes and Notebooks, in your order',
    ['reorder', 'sidebar'],
  ),
  phoneEntry('Show Notebook Names', 'Home', 'home', 'In Quick Access', ['quick access']),
  phoneEntry('Notes in the Sidebar', 'Home', 'home', 'Quick Access’s notes, one tap each', [
    'quick access',
    'drawer',
    'menu',
    'pinned',
  ]),
  phoneEntry('Recent Notes', 'Home', 'home', 'How many Home lists', ['recent count']),
  phoneEntry('Note Width', 'Note', 'note', 'The theme’s width or the full width', [
    'full width',
    'wide',
    'layout',
  ]),
  phoneEntry(
    'On Launch',
    'Note',
    'note',
    'Last Session, Today’s Note, Homepage or New Note',
    ['startup', 'start', 'open at launch', 'restore', 'session', 'default note'],
    { feature: 'homepage' },
  ),
  phoneEntry(
    'Homepage',
    'Note',
    'note',
    'The note On Launch and Go to Homepage open',
    ['home page', 'start page', 'default note', 'startup note'],
    { feature: 'homepage' },
  ),
  phoneEntry(
    'Description Under the Title',
    'Note',
    'note',
    'The note’s description under its title',
    ['description', 'under the title', 'metadata', 'ai'],
  ),
  phoneEntry(
    'Guided New Base',
    'Note',
    'note',
    'New Base asks for its notes, properties and layout',
    ['new base', 'base', 'wizard', 'steps', 'blank base', 'database'],
  ),
  phoneEntry(
    'Symbols',
    'Symbols',
    'symbols',
    'Mark a line with a symbol at its start',
    ['line symbols', 'glyph', 'emoji', 'star'],
    { feature: 'lineSymbols' },
  ),
  phoneEntry(
    'Add a Symbol or List Item',
    'Symbols',
    'symbols',
    'Up to nine: a symbol, Checkbox, Bulleted or Numbered List Item',
    [],
    { feature: 'lineSymbols' },
  ),
  phoneEntry('Change Their Shortcuts', 'Symbols', 'symbols', null, ['symbol keys', 'keys'], {
    feature: 'lineSymbols',
  }),
  phoneEntry('Restore Defaults', 'Symbols', 'symbols', null, ['reset symbols', 'default symbols'], {
    feature: 'lineSymbols',
  }),
  phoneEntry('Time Zone', 'Daily Notes', 'daily', 'Which day today is', [
    'timezone',
    'zone',
    'clock',
  ]),
  phoneEntry('Daily Template', 'Daily Notes', 'daily', 'What a new daily note starts with', [
    'journal',
    'today',
  ]),
  phoneEntry('Weekly Template', 'Daily Notes', 'daily', 'What a new weekly note starts with', [
    'journal',
    'week',
  ]),
  phoneEntry('Templates Folder', 'Templates', 'templates', 'The folder whose notes are templates', [
    'template',
    'templater',
    'placeholders',
  ]),
  phoneEntry(
    'Folder Templates',
    'Templates',
    'templates',
    'The template a new note in a folder starts from',
    ['template', 'folder template', 'new note'],
  ),
  phoneEntry('Saves To', 'Quick Capture', 'capture', 'Today’s note or a new note in Inbox', [
    'capture',
    'inbox',
    'share',
    'widget',
    'tile',
  ]),
  phoneEntry('Save Page Text', 'Quick Capture', 'capture', 'A link’s page saved in a new note', [
    'links',
    'web page',
    'clip',
    'article',
    'url',
  ]),
  phoneEntry(
    'Save Screenshot',
    'Quick Capture',
    'capture',
    'A full-length picture of a link’s page',
    ['links', 'web page', 'clip', 'screenshot', 'url'],
  ),
  phoneEntry(
    'Describe Notes',
    'AI Descriptions',
    'ai-descriptions',
    'AI writes a short description of each note, for agents',
    ['ai', 'claude', 'anthropic', 'summary', 'description'],
  ),
  phoneEntry(
    'Describe a Note',
    'AI Descriptions',
    'ai-descriptions',
    'After a pause, or at each sync',
    ['ai', 'when', 'pause'],
  ),
  phoneEntry(
    'Describe All Notes',
    'AI Descriptions',
    'ai-descriptions',
    'Every notebook’s notes that want a description, now',
    ['ai', 'describe notes now', 'bulk', 'every note', 'all notebooks'],
  ),
  phoneEntry(
    'AI Provider',
    'AI Descriptions',
    'ai-descriptions',
    'Anthropic with an API key, or Not Set Up',
    ['ai', 'anthropic', 'api key', 'claude'],
  ),
  phoneEntry('Model', 'AI Descriptions', 'ai-descriptions', null, [
    'ai',
    'claude',
    'haiku',
    'sonnet',
  ]),
  phoneEntry(
    'Note Prompt',
    'AI Descriptions',
    'ai-descriptions',
    'What the AI is asked for each note, with tokens',
    ['ai', 'prompt', 'tokens', 'template'],
  ),
  phoneEntry(
    'Tag Prompt',
    'AI Descriptions',
    'ai-descriptions',
    'What the AI is asked to generate a tag’s description, with tokens',
    ['ai', 'prompt', 'tags', 'tag description', 'tokens', 'template'],
  ),
  phoneEntry('Keyboard Shortcuts', 'Keyboard Shortcuts', 'shortcuts', 'For a hardware keyboard', [
    'keys',
    'hotkey',
    'keybindings',
  ]),
  phoneEntry('All Notebooks', 'All Notebooks', 'git', 'The notebooks on this phone', [
    'git',
    'repository',
    'repo',
  ]),
  phoneEntry('Add Notebook', 'All Notebooks', 'git', 'From a private GitHub repository', [
    'new notebook',
    'clone',
    'repository',
  ]),
  phoneEntry(
    'Primary Notebook',
    'All Notebooks',
    'git',
    'Holds your journal, Inbox and these settings',
    ['journal notebook', 'default notebook'],
  ),
  phoneEntry(
    'Keep Settings in Step',
    'All Notebooks',
    'git',
    'The primary notebook’s changes go to the others',
    ['between notebooks', 'sync settings', 'same settings'],
  ),
  phoneEntry(
    'Copy Tags When Copying Notes',
    'All Notebooks',
    'git',
    'Copy to Notebook’s starting choice',
    ['between notebooks'],
  ),
  phoneEntry('Copy Settings…', 'All Notebooks', 'git', null, [
    'between notebooks',
    'same settings',
    'duplicate settings',
  ]),
  phoneEntry(
    'Commit Identity',
    'All Notebooks',
    'git',
    'The name and email commits are made with',
    [
      'commits from this phone',
      'author',
      'commit name',
      'commit email',
      'signing',
      'git config',
      'git identity',
      'email',
      'signing key',
      'ssh',
    ],
  ),
  phoneEntry('Background Sync', 'All Notebooks', 'git', null, [
    'battery',
    'doze',
    'every',
    'period',
  ]),
  phoneEntry('Relay URL', 'All Notebooks', 'git', null, [
    'relay',
    'open in browser',
    'browser',
    'app.penmoss.app',
    'mcp.penmoss.app',
  ]),
  phoneEntry(
    'Pages',
    'Plugins',
    'plugins',
    'Small web apps in your notebook, made with your agents',
    ['plugins', 'plug-ins', 'extensions', 'web app', 'artifact', 'page', 'turn off'],
  ),
  phoneEntry(
    'Natural Language Dates',
    'Plugins',
    'plugins',
    'Type @ and a day to put that date in a note',
    ['dates', 'today', 'tomorrow', 'insert dates as', 'date format', 'iso date'],
  ),
  phoneEntry('Icons', 'Plugins', 'plugins', 'An icon of their own for notes, folders and tags', [
    'icon',
    'emoji',
    'set icon',
  ]),
  phoneEntry(
    'Advanced Tables',
    'Plugins',
    'plugins',
    'Sort a table by a column, and fill cells from formulas',
    ['tables', 'sort', 'formulas', 'tblfm'],
  ),
  phoneEntry(
    'Outliner',
    'Plugins',
    'plugins',
    'Move a list item with its children, and zoom into one',
    ['outline', 'list', 'move item', 'zoom', 'hoist'],
  ),
  phoneEntry(
    'Same Plugins in Every Notebook',
    'Plugins',
    'plugins',
    'Every notebook uses the primary notebook’s plugins',
    ['sync plugins', 'all notebooks', 'between notebooks', 'primary notebook'],
  ),
  phoneEntry(
    'From GitHub',
    'Plugins',
    'plugins',
    'Copies a plugin’s latest release into this notebook',
    ['install from github', 'install plugin', 'add plugin', 'plugin', 'github'],
  ),
  phoneEntry(
    'Plugin Updates',
    'Plugins',
    'plugins',
    'Compares each plugin installed from GitHub with its latest release',
    ['check for updates', 'update plugin', 'plugin update'],
  ),
  phoneEntry(
    'Agent Activity',
    'Agent Activity',
    'agent-activity',
    'What agents changed, in every notebook, with Undo',
    ['agents', 'undo', 'mcp', 'cli'],
  ),
  phoneEntry(
    'Files and Pictures in Notes',
    'Storage',
    'storage',
    'The space they take on this phone',
    ['attachments', 'space', 'disk'],
  ),
  phoneEntry(
    'Pictures from the Web',
    'Storage',
    'storage',
    'Kept to show again; Clear empties them',
    ['cache', 'images'],
  ),
  phoneEntry('Load Pictures from the Web', 'Storage', 'storage', 'Always, On Wi-Fi or Never', [
    'privacy',
    'images',
    'mobile data',
    'wifi',
  ]),
  phoneEntry('GitHub', 'GitHub', 'github', 'Your GitHub account on this phone', [
    'account',
    'sign in',
    'sign out',
    'login',
  ]),
  phoneEntry(
    'GitHub Token',
    'GitHub',
    'github',
    'Use a token instead of signing in, or add an account with one',
    ['token', 'personal access token', 'pat'],
  ),
  phoneEntry(
    'Send Feedback',
    'GitHub',
    'github',
    'Files an issue in htxryan/penmoss with your GitHub account',
    ['bug', 'report', 'feature request', 'outbox'],
  ),
  phoneEntry('What’s New', 'What’s New', 'whatsnew', 'This version and earlier ones', [
    'version',
    'release notes',
    'changelog',
    'update',
  ]),
  phoneEntry(
    'Open Source Notices',
    'What’s New',
    'whatsnew',
    'The licences of the open source software Penmoss includes',
    ['licences', 'licenses', 'third-party notices', 'credits', 'about', 'lucide'],
  ),
  // Settings → Privacy (PEN-137): the Mac's data-setting ids and aliases, "Privacy" or "Privacy › Advanced".
  phoneEntry(
    'Share Usage Data',
    PHONE_PRIVACY,
    'privacy',
    null,
    [
      'analytics',
      'telemetry',
      'tracking',
      'usage',
      'usage data',
      'statistics',
      'opt out',
      'consent',
    ],
    { helpKey: 'privacy.share.hint' },
  ),
  phoneEntry(
    'View Analytics Data',
    PHONE_PRIVACY,
    'privacy',
    null,
    ['analytics', 'telemetry', 'tracking', 'events', 'what is recorded', 'usage'],
    { helpKey: 'privacy.lead' },
  ),
  phoneEntry('Analytics ID', PHONE_PRIVACY, 'privacy', null, [
    'analytics',
    'telemetry',
    'install id',
    'identifier',
  ]),
  phoneEntry('Reset My Analytics ID', PHONE_PRIVACY, 'privacy', null, [
    'analytics',
    'telemetry',
    'new id',
    'reset',
  ]),
  phoneEntry(
    'Delete My Shared Data',
    PHONE_PRIVACY,
    'privacy',
    null,
    ['analytics', 'telemetry', 'tracking', 'forget', 'erase', 'gdpr', 'delete data'],
    { helpKey: 'forget.title' },
  ),
  phoneEntry(
    'Logs',
    PHONE_PRIVACY,
    'privacy',
    null,
    ['logs', 'log file', 'diagnostics', 'debug', 'crash', 'share logs'],
    { helpKey: 'privacy.logs.button' },
  ),
  phoneEntry('Advanced', PHONE_PRIVACY, 'privacy', null, [
    'analytics',
    'telemetry',
    'limits',
    'storage',
    'retention',
    'diagnostics',
  ]),
  phoneEntry('Keep Events For', PHONE_PRIVACY_ADVANCED, 'privacy', '1–360 days', USAGE),
  phoneEntry('Keep at Most', PHONE_PRIVACY_ADVANCED, 'privacy', '500–800,000 events', USAGE),
  phoneEntry('Log File Size', PHONE_PRIVACY_ADVANCED, 'privacy', '250–80,000 KB', LOGS),
  phoneEntry('Log Files Kept', PHONE_PRIVACY_ADVANCED, 'privacy', '1–5 files', LOGS),
  phoneEntry('Keep Log Lines For', PHONE_PRIVACY_ADVANCED, 'privacy', '1–360 days', LOGS),
  phoneEntry(
    'Attach Logs from the Last',
    PHONE_PRIVACY_ADVANCED,
    'privacy',
    '1–168 hours of logs in a bug report',
    REPORTS,
  ),
  phoneEntry(
    'At Most',
    PHONE_PRIVACY_ADVANCED,
    'privacy',
    '50–2,000 lines in a bug report',
    REPORTS,
    { id: 'report-at-most-lines' },
  ),
  phoneEntry(
    'At Most',
    PHONE_PRIVACY_ADVANCED,
    'privacy',
    '4–40 KB of logs in a bug report',
    REPORTS,
    { id: 'report-at-most-kb' },
  ),
];

/** Where each word is in the label, merged and in order. */
function marksOf(label: string, words: readonly string[]): Array<readonly [number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const word of words) {
    const at = label.indexOf(word);
    if (at !== -1) ranges.push([at, at + word.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}
