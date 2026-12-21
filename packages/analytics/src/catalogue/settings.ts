import { DISPLAY_SETTING_KEYS, PHONE_SHORTCUT_SETTING_KEYS } from '@penmoss/core/display';
import {
  FONT_PRESETS,
  FONT_SETTING_KEYS,
  INTERFACE_FONT_SETTING,
  NOTE_FONT_SETTING,
} from '@penmoss/core/fonts';
import { STATUS_BAR_SETTING, UNDER_TITLE_SETTING } from '@penmoss/core/note-metadata';
import {
  HIDDEN_SECTIONS_SETTING,
  QUICK_ACCESS_IN_DRAWER_SETTING,
  QUICK_ACCESS_NOTEBOOK_SETTING,
  RECENT_COUNT_SETTING,
  SECTION_ORDER_SETTING,
} from '@penmoss/core/sidebar-layout';
import { TOOLTIP_DELAY_SETTING, TOOLTIP_NEVER } from '@penmoss/core/tooltips';
import { LIMIT_KEYS } from '../limits';
import { BUILTIN_THEMES } from '../themes';

/**
 * Settings whose changes are recorded: a value that is an enum, a boolean or a number (sent as
 * a bucket), or `changed: true` for a text setting. Never a key built from data (a custom
 * theme's name, say), so `theme.custom.*` is not here.
 */
export const SETTING_NAMES: readonly string[] = [
  'theme.id',
  'theme.mode',
  ...FONT_SETTING_KEYS,
  ...DISPLAY_SETTING_KEYS,
  ...PHONE_SHORTCUT_SETTING_KEYS,
  SECTION_ORDER_SETTING,
  HIDDEN_SECTIONS_SETTING,
  RECENT_COUNT_SETTING,
  QUICK_ACCESS_NOTEBOOK_SETTING,
  QUICK_ACCESS_IN_DRAWER_SETTING,
  TOOLTIP_DELAY_SETTING,
  UNDER_TITLE_SETTING,
  STATUS_BAR_SETTING,
  'timeZone',
  'template.daily',
  'template.weekly',
  // PEN-363: a notebook's Templates folder, only as changed.
  'template.folder',
  'capture.destination',
  'capture.pageText',
  'capture.screenshot',
  'note.fullWidth',
  // AI Descriptions (PEN-161): the switch, when, the pause, the provider, the model; the prompt
  // and the notebook's value only as changed.
  'ai.description',
  'ai.description.global',
  'ai.description.when',
  'ai.description.pause',
  'ai.description.model',
  'ai.description.prompt',
  'ai.description.tagPrompt',
  'ai.provider',
  'home.dadJokes',
  'bases.guided',
  'copyToNotebook.tags',
  'symbols.list',
  'shortcuts.custom',
  'titleBar.compact',
  'menuBar.icon',
  'capture.hotkey',
  'updates.channel',
  'updates.auto',
  'meaning.enabled',
  'git.signCommits',
  'git.pushAfter',
  'git.pullEvery',
  'git.wifiOnly',
  'pictures.fromWeb',
  'privacy.share',
  'privacy.reset',
  'privacy.forget',
  'privacy.limits.reset',
  ...LIMIT_KEYS.map((key) => `privacy.limits.${key}`),
];

/**
 * The words a setting's `value` may be, by setting (PEN-137). A setting not listed takes no
 * word at all: its value is a boolean, a whole number or a count bucket, or the event says only
 * `changed: true`. So a notebook's name, a time zone, a template or a font's family can never
 * pass as a value. A font names its preset or `custom`, a theme its built-in id or `custom`.
 */
export const SETTING_VALUES: Readonly<Record<string, readonly string[]>> = {
  'theme.id': [...BUILTIN_THEMES, 'custom'],
  'theme.mode': ['light', 'dark', 'system'],
  [INTERFACE_FONT_SETTING]: [...FONT_PRESETS, 'custom'],
  [NOTE_FONT_SETTING]: [...FONT_PRESETS, 'custom'],
  [TOOLTIP_DELAY_SETTING]: [TOOLTIP_NEVER],
  'capture.destination': ['daily', 'inbox'],
  'ai.description': ['on', 'off'],
  'ai.description.when': ['pause', 'sync'],
  'ai.description.model': ['claude-haiku-5-5', 'claude-sonnet-5-5', 'haiku', 'sonnet'],
  'ai.provider': ['none', 'anthropic', 'claude-code'],
  'updates.channel': ['stable', 'alpha'],
  // Android's Load Pictures from the Web (Settings → Storage).
  'pictures.fromWeb': ['on', 'wifi', 'off'],
};

/** Whether `value` is one of the words setting `name` may be. */
export function isSettingWord(name: string, value: string): boolean {
  return Object.hasOwn(SETTING_VALUES, name) && SETTING_VALUES[name]!.includes(value);
}
