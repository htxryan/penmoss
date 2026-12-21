/**
 * Synced settings that belong to no feature module of their own (A827, A1014): the Journal's time
 * zone and templates, where Quick Capture starts, full-width notes and the note's title-bar
 * buttons, the empty window's dad jokes, Guided New Base. Each key has its reader, which gives the value typed, or the default when it is unset
 * or unreadable. The other keys live beside what reads them: `fonts.ts`, `display.ts`,
 * `line-symbols.ts`, `quick-access.ts`, `sidebar-layout.ts`, `note-metadata.ts`, `tooltips.ts`,
 * `copy-to-notebook.ts`, and the theme's in `@penmoss/ui/theme`. Android's
 * `apps/android/contract/settings-v1.json` lists the keys a phone reads, with their defaults.
 *
 * Which settings are the notebook's own and which a device's is `isNotebookSetting`, here; where
 * each is kept is `@penmoss/model`'s (`NOTEBOOK_MAP`, `DEVICE_MAP`, `mergedSettings`).
 */
import { AI_DESCRIPTION_NOTEBOOK_SETTING, AI_PROVIDER_SETTING } from '../ai-description';
import { normalizeRelayUrl } from '../penmoss-links';
import { DISPLAY_SETTING_KEYS, PHONE_SHORTCUT_SETTING_KEYS } from './display';
import { FONT_SETTING_KEYS } from './fonts';
import { ICON_SETTING_PREFIX } from '../ui-data/item-icons';
import { STATUS_BAR_SETTING, UNDER_TITLE_SETTING } from './note-metadata';
import {
  DEFAULT_DAILY_TEMPLATE,
  DEFAULT_TIME_ZONE,
  DEFAULT_WEEKLY_TEMPLATE,
  isTimeZone,
  type PeriodKind,
} from '../periodic';
import {
  HIDDEN_SECTIONS_SETTING,
  QUICK_ACCESS_IN_DRAWER_SETTING,
  QUICK_ACCESS_NOTEBOOK_SETTING,
  RECENT_COUNT_SETTING,
  SECTION_ORDER_SETTING,
} from './sidebar-layout';
import { TOOLTIP_DELAY_SETTING } from './tooltips';

type Settings = Readonly<Record<string, unknown>>;

/** The Journal's time zone (A77): an IANA name. */
export const TIME_ZONE_SETTING = 'timeZone';
/** A period note's template (T19). */
export const templateSetting = (kind: PeriodKind): `template.${PeriodKind}` => `template.${kind}`;
/** Where Quick Capture's form starts (A947): `daily` or `inbox`. */
export const CAPTURE_DESTINATION_SETTING = 'capture.destination';
/** Whether a capture holding a link starts with Save Page Text ticked (PEN-213): on unless `false`. */
export const CAPTURE_PAGE_TEXT_SETTING = 'capture.pageText';
/** Whether a capture holding a link starts with Save Screenshot ticked (PEN-213): only for `true`. */
export const CAPTURE_SCREENSHOT_SETTING = 'capture.screenshot';
/** Full-width notes (T41, A501): `true`, or the theme's width. */
export const FULL_WIDTH_SETTING = 'note.fullWidth';
/** Whether a button shows in the note's title bar (`noteBar.<button>`). */
export const noteBarSetting = (button: string): string => `noteBar.${button}`;
/** A dad joke heads the empty window (A1576): `false` for Welcome to Penmoss instead. */
export const DAD_JOKES_SETTING = 'home.dadJokes';
/** New Base opens the guided steps (PEN-274): `false` for a blank base straight away. */
export const GUIDED_NEW_BASE_SETTING = 'bases.guided';
/** A notebook's configured Relay URL origin (`https://app.penmoss.app`, PEN-354). */
export const RELAY_URL_SETTING = 'relay.url';

/**
 * The graph's Filter, its toggles and its colour groups (PEN-379; Ryan chose "sync per notebook",
 * 17 Dec 2026): the notebook's own, as JSON text, so every Mac and phone shows its graph alike.
 * `@penmoss/ui/graph/model`'s `graphSettingsOf` reads it; anything unreadable is the default.
 */
export const GRAPH_VIEW_SETTING = 'graph.view';
/** The longest graph view a notebook keeps, in characters (17 searches of 500, escaped, and the rest). */
export const GRAPH_VIEW_MAX_CHARS = 20_000;

/**
 * A plugin's own settings in a notebook (Plugin API 2; Ryan's answer, 18 Dec 2026: they follow
 * the notebook and sync): `plugin.<plugin id>`, its chosen values as JSON text (`{"format":"iso"}`).
 * A value it no longer offers reads as the default.
 */
export const PLUGIN_SETTING_PREFIX = 'plugin.';
export const pluginSettingKey = (pluginId: string): string => `${PLUGIN_SETTING_PREFIX}${pluginId}`;
/** The longest a plugin's settings may be in a notebook, in characters. */
export const PLUGIN_SETTINGS_MAX_CHARS = 4_000;

/**
 * A git notebook's own settings (A827): the same in every client of the notebook, kept in its
 * notebook map. Its badge (PEN-140, A1504: `badge.color`, `badge.glyph`) is one: it names the
 * notebook on every Mac. So is its AI Descriptions value (PEN-161, `ai.description`), its
 * Relay URL (PEN-354, `relay.url`), the icons on its notes, folders and tags (PEN-371,
 * `icon.<target>.<id>`), its graph's view (PEN-379, `graph.view`) and its plugins' settings
 * (`plugin.<id>`). Every other key is a device's.
 */
export function isNotebookSetting(key: string): boolean {
  return (
    key === TIME_ZONE_SETTING ||
    key === AI_DESCRIPTION_NOTEBOOK_SETTING ||
    key === RELAY_URL_SETTING ||
    key === GRAPH_VIEW_SETTING ||
    key.startsWith('template.') ||
    key.startsWith('badge.') ||
    key.startsWith(ICON_SETTING_PREFIX) ||
    key.startsWith(PLUGIN_SETTING_PREFIX)
  );
}

/** The longest Daily or Weekly template a notebook takes, in characters. */
export const TEMPLATE_MAX_CHARS = 10_000;

/** The theme and its mode (`@penmoss/ui/theme` re-exports them). */
export const THEME_SETTING = 'theme.id';
export const MODE_SETTING = 'theme.mode';
export const CUSTOM_THEME_PREFIX = 'theme.custom.';
export const DEFAULT_THEME_ID = 'penmoss';
export const DEFAULT_THEME_MODE = 'system';
/** The theme mode choices offered on every client. */
export const THEME_MODE_CHOICES = ['light', 'dark', 'system'] as const;
/** Quick Capture's starting destinations. */
export const CAPTURE_DESTINATIONS = ['daily', 'inbox'] as const;
/** At most this many settings in one settings batch request. */
export const SETTINGS_PER_REQUEST = 20;

/** The sidebar's (Home's) sections, Recent Notes' length and Quick Access's display. */
const SIDEBAR_LAYOUT_KEYS: readonly string[] = [
  SECTION_ORDER_SETTING,
  HIDDEN_SECTIONS_SETTING,
  RECENT_COUNT_SETTING,
  QUICK_ACCESS_NOTEBOOK_SETTING,
  QUICK_ACCESS_IN_DRAWER_SETTING,
];

/** Synced settings hold each command's keyboard shortcuts under this prefix: `keys.<command id>` (A70). */
export const SHORTCUT_SETTING_PREFIX = 'keys.';

/**
 * The look and layout (Ryan, 18 Nov 2026, A1626): the theme and its mode, the fonts and note text's
 * size, the tooltips' delay and the dad jokes (Appearance), the sidebar's or Home's shortcuts and
 * sections, Recent Notes' length and Quick Access's display (Sidebar, Home), and the note's width,
 * title-bar buttons and fields (Note). Each device keeps its own, never synced, so a notebook's
 * look never follows another device's. Symbols, custom themes and the keyboard shortcuts stay
 * synced, one copy for every Mac and phone (A1741).
 */
export const LOCAL_SETTING_KEYS: readonly string[] = [
  THEME_SETTING,
  MODE_SETTING,
  ...FONT_SETTING_KEYS,
  TOOLTIP_DELAY_SETTING,
  DAD_JOKES_SETTING,
  ...DISPLAY_SETTING_KEYS,
  ...PHONE_SHORTCUT_SETTING_KEYS,
  ...SIDEBAR_LAYOUT_KEYS,
  FULL_WIDTH_SETTING,
  UNDER_TITLE_SETTING,
  STATUS_BAR_SETTING,
  // The AI provider is this device's own (PEN-161): a key or Claude Code is per device.
  AI_PROVIDER_SETTING,
];

/** The local keys by prefix: the note's title-bar buttons (`noteBar.<button>`). */
export const LOCAL_SETTING_PREFIXES: readonly string[] = ['noteBar.'];

/**
 * A setting this device keeps alone (A1626): written only to the device's own storage (the Mac's
 * and browser's `localStorage`, the phone's database), and read from there over the synced value,
 * which shows only while this device has never changed it.
 */
export function isLocalSetting(key: string): boolean {
  return (
    LOCAL_SETTING_KEYS.includes(key) ||
    LOCAL_SETTING_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

/** The time zone setting, or the default when unset or unknown here. */
export function timeZoneOf(settings: Settings): string {
  const zone = settings[TIME_ZONE_SETTING];
  return typeof zone === 'string' && isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
}

/** A period note's template, or the default when unset (an empty one is kept). */
export function templateOf(settings: Settings, kind: PeriodKind): string {
  const template = settings[templateSetting(kind)];
  if (typeof template === 'string') return template;
  return kind === 'daily' ? DEFAULT_DAILY_TEMPLATE : DEFAULT_WEEKLY_TEMPLATE;
}

export type CaptureDestination = 'daily' | 'inbox';

/** Where Quick Capture's form starts (A947): today's note while unset. */
export function captureDestinationOf(settings: Settings): CaptureDestination {
  return settings[CAPTURE_DESTINATION_SETTING] === 'inbox' ? 'inbox' : 'daily';
}

/** Whether Quick Capture's Save Page Text box starts ticked: on unless turned off. */
export function capturePageTextOf(settings: Settings): boolean {
  return settings[CAPTURE_PAGE_TEXT_SETTING] !== false;
}

/** Whether Quick Capture's Save Screenshot box starts ticked: off unless turned on. */
export function captureScreenshotOf(settings: Settings): boolean {
  return settings[CAPTURE_SCREENSHOT_SETTING] === true;
}

/** Whether the empty window's heading is a dad joke: on unless turned off (`false`). */
export function dadJokesOf(settings: Settings): boolean {
  return settings[DAD_JOKES_SETTING] !== false;
}

/** Whether New Base opens the guided steps: on unless turned off (`false`). */
export function guidedNewBaseOf(settings: Settings): boolean {
  return settings[GUIDED_NEW_BASE_SETTING] !== false;
}

/** The full-width setting: true only for `true`; null while unset (the device's copy shows). */
export function fullWidthOf(settings: Settings): boolean | null {
  const value = settings[FULL_WIDTH_SETTING];
  return value === undefined ? null : value === true;
}

/** The notebook's Relay URL origin (`https://app.penmoss.app`), or null when unset or invalid. */
export function relayUrlOf(settings: Settings): string | null {
  return normalizeRelayUrl(settings[RELAY_URL_SETTING]);
}
