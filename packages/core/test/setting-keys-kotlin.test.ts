/**
 * Android's setting keys, Display shortcut keys, fixed choices, limits and scalar defaults,
 * generated as Kotlin from `@penmoss/core` (A1736, A1989 / PEN-414):
 * `apps/android/shared-rules/src/main/kotlin/app/penmoss/engine/settings/SettingKeysCore.kt`.
 *
 * After changing any setting key, choice, limit or default, write it again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/setting-keys-kotlin.test.ts`.
 */
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SYMBOLS_SETTING } from '../src/line-symbols';
import { generated, kotlinFile, kotlinLiteral, kotlinString } from '../src/node/kotlin-source';
import {
  DEFAULT_DAILY_TEMPLATE,
  DEFAULT_TIME_ZONE,
  DEFAULT_WEEKLY_TEMPLATE,
} from '../src/periodic';
import {
  DISPLAY_SETTING_KEYS,
  PHONE_SHORTCUT_ITEMS,
  SIDEBAR_ITEMS,
  sidebarSetting,
} from '../src/settings/display';
import {
  INTERFACE_FONT_SETTING,
  NOTE_FONT_SETTING,
  NOTE_FONT_SIZE_SETTING,
} from '../src/settings/fonts';
import { BOOKMARKS_SETTING, QUICK_ACCESS_SETTING } from '../src/settings/quick-access';
import {
  CAPTURE_DESTINATIONS,
  CAPTURE_DESTINATION_SETTING,
  CAPTURE_PAGE_TEXT_SETTING,
  CAPTURE_SCREENSHOT_SETTING,
  CUSTOM_THEME_PREFIX,
  DEFAULT_THEME_ID,
  DEFAULT_THEME_MODE,
  FULL_WIDTH_SETTING,
  GUIDED_NEW_BASE_SETTING,
  MODE_SETTING,
  RELAY_URL_SETTING,
  SETTINGS_PER_REQUEST,
  TEMPLATE_MAX_CHARS,
  THEME_MODE_CHOICES,
  THEME_SETTING,
  TIME_ZONE_SETTING,
  captureDestinationOf,
  capturePageTextOf,
  captureScreenshotOf,
  fullWidthOf,
  guidedNewBaseOf,
  templateSetting,
} from '../src/settings/settings';
import {
  HIDDEN_SECTIONS_SETTING,
  QUICK_ACCESS_IN_DRAWER_SETTING,
  QUICK_ACCESS_NOTEBOOK_SETTING,
  RECENT_COUNT_SETTING,
  SECTION_ORDER_SETTING,
  quickAccessInDrawer,
  quickAccessShowsNotebook,
} from '../src/settings/sidebar-layout';

const KOTLIN = resolve(
  import.meta.dirname,
  '../../../apps/android/shared-rules/src/main/kotlin/app/penmoss/engine/settings/SettingKeysCore.kt',
);
const INDENT = '    ';

const SETTING_KEYS: ReadonlyArray<readonly [string, string, boolean]> = [
  ['THEME', THEME_SETTING, true],
  ['MODE', MODE_SETTING, true],
  ['TIME_ZONE', TIME_ZONE_SETTING, true],
  ['DAILY_TEMPLATE', templateSetting('daily'), true],
  ['WEEKLY_TEMPLATE', templateSetting('weekly'), true],
  ['CAPTURE', CAPTURE_DESTINATION_SETTING, true],
  ['FULL_WIDTH', FULL_WIDTH_SETTING, true],
  ['SYMBOLS', SYMBOLS_SETTING, true],
  ['INTERFACE_FONT', INTERFACE_FONT_SETTING, true],
  ['NOTE_FONT', NOTE_FONT_SETTING, true],
  ['NOTE_FONT_SIZE', NOTE_FONT_SIZE_SETTING, true],
  ['QUICK_ACCESS', QUICK_ACCESS_SETTING, true],
  ['SECTION_ORDER', SECTION_ORDER_SETTING, true],
  ['HIDDEN_SECTIONS', HIDDEN_SECTIONS_SETTING, true],
  ['RECENT_COUNT', RECENT_COUNT_SETTING, true],
  ['QUICK_ACCESS_NOTEBOOK', QUICK_ACCESS_NOTEBOOK_SETTING, true],
  ['QUICK_ACCESS_IN_DRAWER', QUICK_ACCESS_IN_DRAWER_SETTING, true],
  ['CAPTURE_PAGE_TEXT', CAPTURE_PAGE_TEXT_SETTING, true],
  ['CAPTURE_SCREENSHOT', CAPTURE_SCREENSHOT_SETTING, true],
  ['GUIDED_NEW_BASE', GUIDED_NEW_BASE_SETTING, true],
  ['RELAY_URL', RELAY_URL_SETTING, false],
  ['BOOKMARKS', BOOKMARKS_SETTING, true],
];

const DISPLAY_CONST_NAMES: Readonly<Record<string, string>> = {
  tags: 'TAGS',
  properties: 'PROPERTIES',
  tasks: 'TASKS',
  today: 'TODAY',
  thisWeek: 'THIS_WEEK',
  graph: 'GRAPH',
  commands: 'COMMANDS',
  journal: 'JOURNAL',
  capture: 'CAPTURE',
};

function kotlin(): string {
  const unset = {};
  const settingKeyMembers = [
    ...SETTING_KEYS.map(([name, value]) => `${INDENT}const val ${name} = ${kotlinString(value)}`),
    `${INDENT}const val CUSTOM_THEME_PREFIX = ${kotlinString(CUSTOM_THEME_PREFIX)}`,
    '',
    `${INDENT}/** Every setting the phone may change, in the contract's order. */`,
    `${INDENT}val ALL: List<String> = listOf(\n${SETTING_KEYS.filter(([, , inAll]) => inAll)
      .map(([name]) => `${INDENT}${INDENT}${name},`)
      .join('\n')}\n${INDENT})`,
  ];

  const displaySidebarNames = SIDEBAR_ITEMS.map((item) => {
    const constName = DISPLAY_CONST_NAMES[item];
    if (!constName) throw new Error(`Missing Kotlin DisplayKeys constant name for ${item}`);
    return [constName, sidebarSetting(item)] as const;
  });
  const displayPhoneNames = PHONE_SHORTCUT_ITEMS.map((item) => {
    const constName = DISPLAY_CONST_NAMES[item];
    if (!constName) throw new Error(`Missing Kotlin DisplayKeys constant name for ${item}`);
    return [constName, `sidebar.${item}`] as const;
  });

  const displayKeyMembers = [
    ...displaySidebarNames.map(
      ([name, value]) => `${INDENT}const val ${name} = ${kotlinString(value)}`,
    ),
    `${INDENT}val ALL: List<String> = listOf(${displaySidebarNames.map(([name]) => name).join(', ')})`,
    '',
    `${INDENT}/** The phone's own shortcuts on Home's row (A1613), core's \`PHONE_SHORTCUT_SETTING_KEYS\`. */`,
    ...displayPhoneNames.map(
      ([name, value]) => `${INDENT}const val ${name} = ${kotlinString(value)}`,
    ),
    `${INDENT}val PHONE: List<String> = listOf(${displayPhoneNames.map(([name]) => name).join(', ')})`,
  ];

  const defaultsMembers = [
    `${INDENT}const val THEME = ${kotlinString(DEFAULT_THEME_ID)}`,
    `${INDENT}const val MODE = ${kotlinString(DEFAULT_THEME_MODE)}`,
    `${INDENT}const val TIME_ZONE = ${kotlinString(DEFAULT_TIME_ZONE)}`,
    `${INDENT}const val DAILY_TEMPLATE = ${kotlinString(DEFAULT_DAILY_TEMPLATE)}`,
    `${INDENT}const val WEEKLY_TEMPLATE = ${kotlinString(DEFAULT_WEEKLY_TEMPLATE)}`,
    `${INDENT}const val CAPTURE = ${kotlinString(captureDestinationOf(unset))}`,
    `${INDENT}const val FULL_WIDTH = ${String(fullWidthOf(unset) ?? false)}`,
    `${INDENT}const val QUICK_ACCESS_NOTEBOOK = ${String(quickAccessShowsNotebook(unset))}`,
    `${INDENT}const val QUICK_ACCESS_IN_DRAWER = ${String(quickAccessInDrawer(unset))}`,
    `${INDENT}const val CAPTURE_PAGE_TEXT = ${String(capturePageTextOf(unset))}`,
    `${INDENT}const val CAPTURE_SCREENSHOT = ${String(captureScreenshotOf(unset))}`,
    `${INDENT}const val GUIDED_NEW_BASE = ${String(guidedNewBaseOf(unset))}`,
  ];

  const limitsMembers = [
    `${INDENT}/** A template longer than this is refused by the notebook (core's TEMPLATE_MAX_CHARS). */`,
    `${INDENT}const val TEMPLATE_MAX_CHARS = ${TEMPLATE_MAX_CHARS}`,
    `${INDENT}/** At most this many settings in one settings batch request. */`,
    `${INDENT}const val PER_REQUEST = ${SETTINGS_PER_REQUEST}`,
  ];

  const choicesMembers = [
    `${INDENT}val MODES: List<String> = ${kotlinLiteral([...THEME_MODE_CHOICES], INDENT)}`,
    `${INDENT}val DESTINATIONS: List<String> = ${kotlinLiteral([...CAPTURE_DESTINATIONS], INDENT)}`,
  ];

  return kotlinFile({
    pkg: 'app.penmoss.engine.settings',
    writer: { package: '@penmoss/core', test: 'test/setting-keys-kotlin.test.ts' },
    about: [
      'Android’s setting keys, Display shortcut keys, scalar defaults, limits and choices (A1736, A1989): `packages/core/src/settings`.',
    ],
    declarations: [
      ['object SettingKeys {', settingKeyMembers.join('\n'), '}'].join('\n'),
      ['object DisplayKeys {', displayKeyMembers.join('\n'), '}'].join('\n'),
      ['internal object SettingDefaultsCore {', defaultsMembers.join('\n'), '}'].join('\n'),
      ['object SettingLimits {', limitsMembers.join('\n'), '}'].join('\n'),
      ['object SettingChoices {', choicesMembers.join('\n'), '}'].join('\n'),
    ],
  });
}

describe('SettingKeysCore.kt', () => {
  it('covers every Display shortcut key in core order', () => {
    expect(SIDEBAR_ITEMS.map(sidebarSetting)).toEqual(DISPLAY_SETTING_KEYS);
  });

  it('is core’s setting keys, defaults, limits and choices', () => {
    const text = kotlin();
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
