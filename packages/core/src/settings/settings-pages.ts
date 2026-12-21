/**
 * Settings' pages and groups, for the Mac (and the web) and Android at once (PEN-146, A902, T1 of
 * PEN-219): each page's name, its group in the nav, its icon (one per page, the same on every
 * client), the command that opens it, and which clients have it. A page the phone shows under
 * another name or id says so in `phone`. The web's `settings-index.ts` reads the Mac's pages from
 * here, and Android's are generated as `SettingsCore.kt` by core's `settings-pages.test.ts`.
 *
 * Icons are named as `@penmoss/ui/icons` names them; the web checks each Mac page's against its
 * icon set, and Android maps each phone page's to its own drawing (a page only the phone has names
 * Android's: `storage`, `whatsNew`).
 */
import { sidebarSetting } from './display';
import { INTERFACE_FONT_SETTING, NOTE_FONT_SETTING, NOTE_FONT_SIZE_SETTING } from './fonts';
import { SYMBOLS_SETTING } from '../line-symbols';
import { BOOKMARKS_SETTING, QUICK_ACCESS_SETTING } from './quick-access';
import {
  CAPTURE_DESTINATION_SETTING,
  CAPTURE_PAGE_TEXT_SETTING,
  GUIDED_NEW_BASE_SETTING,
  CAPTURE_SCREENSHOT_SETTING,
  FULL_WIDTH_SETTING,
  MODE_SETTING,
  RELAY_URL_SETTING,
  THEME_SETTING,
  TIME_ZONE_SETTING,
  templateSetting,
} from './settings';
import {
  HIDDEN_SECTIONS_SETTING,
  QUICK_ACCESS_IN_DRAWER_SETTING,
  QUICK_ACCESS_NOTEBOOK_SETTING,
  RECENT_COUNT_SETTING,
  SECTION_ORDER_SETTING,
} from './sidebar-layout';

/** The clients a page is on: the Mac app and the web, or the Android app. */
export type SettingsClient = 'mac' | 'phone';

/** The nav's groups (PEN-146), each naming its scope once. */
export type SettingsGroupId = 'look' | 'writing' | 'notebooks' | 'agents' | 'device';

export interface SettingsGroupSpec {
  readonly id: SettingsGroupId;
  /** Its heading on the Mac. */
  readonly label: string;
  /** Its heading on the phone, where it differs. */
  readonly phoneLabel?: string;
  /** Said once, at the group's heading: nothing under This Mac syncs. */
  readonly scope?: string;
}

export const SETTINGS_GROUP_SPECS: readonly SettingsGroupSpec[] = [
  { id: 'look', label: 'Look and Feel' },
  { id: 'writing', label: 'Writing' },
  { id: 'notebooks', label: 'Notebooks' },
  { id: 'agents', label: 'Agents' },
  { id: 'device', label: 'This Mac', phoneLabel: 'This Phone', scope: 'Not Synced' },
];

export interface SettingsPageSpec {
  /** The Mac's section (`/settings/<id>`). */
  readonly id: string;
  readonly label: string;
  readonly group: SettingsGroupId;
  /** `@penmoss/ui/icons`' name. */
  readonly icon: string;
  /** The command that opens it, its id kept from before PEN-146 so bound keys still work. */
  readonly command?: string;
  readonly on: readonly SettingsClient[];
  /** The phone's own id or name for it (Android's routes predate PEN-146). */
  readonly phone?: { readonly id?: string; readonly label?: string };
}

const BOTH: readonly SettingsClient[] = ['mac', 'phone'];
const MAC: readonly SettingsClient[] = ['mac'];
const PHONE: readonly SettingsClient[] = ['phone'];

/** Every page, in the nav's order. */
export const SETTINGS_PAGE_SPECS: readonly SettingsPageSpec[] = [
  {
    id: 'appearance',
    label: 'Appearance',
    group: 'look',
    icon: 'palette',
    command: 'app.appearance',
    on: BOTH,
  },
  // Display became Sidebar (PEN-146); the phone's is Home (A1613).
  {
    id: 'sidebar',
    label: 'Sidebar',
    group: 'look',
    icon: 'panelL',
    command: 'app.display',
    on: BOTH,
    phone: { id: 'home', label: 'Home' },
  },
  { id: 'note', label: 'Note', group: 'look', icon: 'file', on: BOTH },
  // T44 (A743): how notes look, beside Note.
  {
    id: 'symbols',
    label: 'Symbols',
    group: 'look',
    icon: 'star',
    command: 'app.symbols',
    on: BOTH,
  },
  {
    id: 'journal',
    label: 'Daily Notes',
    group: 'writing',
    icon: 'journal',
    command: 'journal.settings',
    on: BOTH,
    phone: { id: 'daily' },
  },
  // PEN-363: each notebook's Templates folder.
  {
    id: 'templates',
    label: 'Templates',
    group: 'writing',
    icon: 'copy',
    command: 'app.templates',
    on: BOTH,
  },
  {
    id: 'quick-capture',
    label: 'Quick Capture',
    group: 'writing',
    icon: 'inbox',
    on: BOTH,
    phone: { id: 'capture' },
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    group: 'writing',
    icon: 'keyboard',
    command: 'app.shortcuts',
    on: BOTH,
  },
  // PEN-161: a short description of each note, for agents.
  { id: 'ai-descriptions', label: 'AI Descriptions', group: 'writing', icon: 'sparkle', on: BOTH },
  // T50 (A856): the git notebooks on this device; on the phone, after each notebook's own row.
  {
    id: 'git-notebooks',
    label: 'All Notebooks',
    group: 'notebooks',
    icon: 'terminal',
    command: 'app.gitNotebooks',
    on: BOTH,
    phone: { id: 'git' },
  },
  // Each notebook's plugins on this device (PEN-296, A1810): Pages and the notebook's own.
  { id: 'plugins', label: 'Plugins', group: 'notebooks', icon: 'plugin', on: BOTH },
  // The agents that reach them, and the penmoss command (Ryan's feedback, 5 Nov 2026; A1098).
  { id: 'agents', label: 'Agents', group: 'agents', icon: 'agentRef', on: MAC },
  { id: 'agent-activity', label: 'Agent Activity', group: 'agents', icon: 'history', on: BOTH },
  // The browser at a relay's /app (PEN-202, A1712): its storage and its sign-in.
  { id: 'this-browser', label: 'This Browser', group: 'device', icon: 'globe', on: MAC },
  // The browser extension's native messaging host on this Mac (PEN-256, A1910).
  { id: 'browser-extension', label: 'Browser Extension', group: 'device', icon: 'panelR', on: MAC },
  // Search by meaning on this Mac (T78, A1158): the Mac app's.
  { id: 'meaning', label: 'Semantic Search', group: 'device', icon: 'search', on: MAC },
  // What the phone's notebooks take on it (T40 P2).
  { id: 'storage', label: 'Storage', group: 'device', icon: 'storage', on: PHONE },
  // Status became GitHub (PEN-146): the sign-in Send Feedback and Add Notebook use.
  { id: 'github', label: 'GitHub', group: 'device', icon: 'key', command: 'app.status', on: BOTH },
  // Auto-Update (T64 item 2, A1196): the Mac app's; the phone's store updates it.
  {
    id: 'updates',
    label: 'Updates',
    group: 'device',
    icon: 'refresh',
    command: 'app.checkForUpdates',
    on: MAC,
  },
  // What changed in this version and earlier ones (PEN-109).
  { id: 'whatsnew', label: 'What’s New', group: 'device', icon: 'whatsNew', on: PHONE },
  // Usage analytics and the logs (PEN-137), the last of the group on both.
  {
    id: 'privacy',
    label: 'Privacy',
    group: 'device',
    icon: 'shield',
    command: 'app.privacy',
    on: BOTH,
  },
];

/** A page as `client` shows it: its id and name there. */
function pageOn(page: SettingsPageSpec, client: SettingsClient): SettingsPageSpec {
  if (client === 'mac' || !page.phone) return page;
  return { ...page, id: page.phone.id ?? page.id, label: page.phone.label ?? page.label };
}

/** The pages `client` has, in the nav's order, as it names them. */
export const settingsPagesOn = (client: SettingsClient): SettingsPageSpec[] =>
  SETTINGS_PAGE_SPECS.filter((page) => page.on.includes(client)).map((page) =>
    pageOn(page, client),
  );

/** A group's heading on `client`. */
export const groupLabelOn = (group: SettingsGroupSpec, client: SettingsClient): string =>
  client === 'phone' ? (group.phoneLabel ?? group.label) : group.label;

/**
 * A synced setting's name as Settings shows it, for a message that names settings (a change the
 * notebook refused, A411): its row's label.
 */
export const SETTING_LABELS: Readonly<Record<string, string>> = {
  [THEME_SETTING]: 'Theme',
  [MODE_SETTING]: 'Mode',
  [TIME_ZONE_SETTING]: 'Time Zone',
  [templateSetting('daily')]: 'Daily Template',
  [templateSetting('weekly')]: 'Weekly Template',
  [CAPTURE_DESTINATION_SETTING]: 'Quick Capture',
  [CAPTURE_PAGE_TEXT_SETTING]: 'Save Page Text',
  [CAPTURE_SCREENSHOT_SETTING]: 'Save Screenshot',
  [GUIDED_NEW_BASE_SETTING]: 'Guided New Base',
  [RELAY_URL_SETTING]: 'Relay URL',
  [FULL_WIDTH_SETTING]: 'Note Width',
  [SYMBOLS_SETTING]: 'Symbols',
  [INTERFACE_FONT_SETTING]: 'Interface Font',
  [NOTE_FONT_SETTING]: 'Note Font',
  [NOTE_FONT_SIZE_SETTING]: 'Note Font Size',
  [QUICK_ACCESS_SETTING]: 'Quick Access',
  [BOOKMARKS_SETTING]: 'Quick Access',
  [SECTION_ORDER_SETTING]: 'Section Order',
  [HIDDEN_SECTIONS_SETTING]: 'Hidden Sections',
  [RECENT_COUNT_SETTING]: 'Recent Notes',
  [QUICK_ACCESS_NOTEBOOK_SETTING]: 'Show Notebook Names in Quick Access',
  [QUICK_ACCESS_IN_DRAWER_SETTING]: 'Quick Access Notes in the Sidebar',
  [sidebarSetting('tags')]: 'Tags',
  [sidebarSetting('properties')]: 'Properties',
  [sidebarSetting('tasks')]: 'Tasks',
  [sidebarSetting('today')]: 'Today',
  [sidebarSetting('thisWeek')]: 'This Week',
  [sidebarSetting('graph')]: 'Graph',
  [sidebarSetting('commands')]: 'Commands',
};
