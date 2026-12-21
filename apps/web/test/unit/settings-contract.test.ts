/**
 * The synced settings a phone reads (A1014), from TypeScript's side: Android's
 * `apps/android/contract/settings-v1.json` lists their keys and defaults, and the Kotlin
 * `SettingsContractTest` checks the phone against it. Here each key is the constant the Mac reads
 * it by, and each default is what that reader gives while the setting is unset, so the contract
 * cannot drift from either side.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  fontChoiceOf,
  INTERFACE_FONT_SETTING,
  NOTE_FONT_SETTING,
  NOTE_FONT_SIZE_SETTING,
  noteFontSizeOf,
} from '@penmoss/core/fonts';
import {
  DEFAULT_SYMBOLS,
  SYMBOLS_SETTING,
  storedSymbolList,
  symbolsOf,
} from '@penmoss/core/line-symbols';
import {
  BOOKMARKS_SETTING,
  bookmarksOf,
  bookmarksProblem,
  QUICK_ACCESS_SETTING,
  quickAccessOf,
  quickAccessProblem,
} from '@penmoss/core/quick-access';
import {
  CAPTURE_DESTINATION_SETTING,
  CAPTURE_PAGE_TEXT_SETTING,
  CAPTURE_SCREENSHOT_SETTING,
  CUSTOM_THEME_PREFIX,
  DEFAULT_THEME_ID,
  DEFAULT_THEME_MODE,
  THEME_MODE_CHOICES,
  captureDestinationOf,
  capturePageTextOf,
  captureScreenshotOf,
  FULL_WIDTH_SETTING,
  fullWidthOf,
  GUIDED_NEW_BASE_SETTING,
  guidedNewBaseOf,
  templateOf,
  templateSetting,
  TIME_ZONE_SETTING,
  timeZoneOf,
  TEMPLATE_MAX_CHARS,
} from '@penmoss/core/settings';
import {
  HIDDEN_SECTIONS_SETTING,
  hiddenSectionsOf,
  QUICK_ACCESS_IN_DRAWER_SETTING,
  QUICK_ACCESS_NOTEBOOK_SETTING,
  quickAccessInDrawer,
  quickAccessShowsNotebook,
  RECENT_COUNT_SETTING,
  recentCountOf,
  SECTION_ORDER_SETTING,
  sectionOrderOf,
} from '@penmoss/core/sidebar-layout';
import {
  CUSTOM_THEME_PREFIX as UI_CUSTOM_THEME_PREFIX,
  MODE_SETTING,
  resolveThemeSettings,
  THEME_MODES,
  THEME_SETTING,
} from '@penmoss/ui/theme';
import { describe, expect, it } from 'vitest';

const FILE = fileURLToPath(new URL('../../../android/contract/settings-v1.json', import.meta.url));

interface Contract {
  readonly keys: readonly string[];
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly templateMaxChars: number;
  readonly values: Readonly<
    Record<string, { readonly valid: readonly unknown[]; readonly invalid: readonly unknown[] }>
  >;
}

const contract = JSON.parse(readFileSync(FILE, 'utf8')) as Contract;
const unset = {};

/** Each key the phone reads, with what the Mac shows while it is unset. */
const READERS: ReadonlyArray<readonly [string, () => unknown]> = [
  [THEME_SETTING, () => resolveThemeSettings(unset).theme.id],
  [MODE_SETTING, () => resolveThemeSettings(unset).mode],
  [TIME_ZONE_SETTING, () => timeZoneOf(unset)],
  [templateSetting('daily'), () => templateOf(unset, 'daily')],
  [templateSetting('weekly'), () => templateOf(unset, 'weekly')],
  [CAPTURE_DESTINATION_SETTING, () => captureDestinationOf(unset)],
  // Unset, the note keeps the theme's width.
  [FULL_WIDTH_SETTING, () => fullWidthOf(unset) ?? false],
  // As stored: a list item is `{ kind }` (A1632).
  [SYMBOLS_SETTING, () => storedSymbolList(symbolsOf(unset))],
  [INTERFACE_FONT_SETTING, () => fontChoiceOf(unset, INTERFACE_FONT_SETTING)],
  [NOTE_FONT_SETTING, () => fontChoiceOf(unset, NOTE_FONT_SETTING)],
  [NOTE_FONT_SIZE_SETTING, () => noteFontSizeOf(unset)],
  [QUICK_ACCESS_SETTING, () => quickAccessOf(unset)],
  [SECTION_ORDER_SETTING, () => sectionOrderOf(unset)],
  [HIDDEN_SECTIONS_SETTING, () => [...hiddenSectionsOf(unset)]],
  [RECENT_COUNT_SETTING, () => recentCountOf(unset)],
  [QUICK_ACCESS_NOTEBOOK_SETTING, () => quickAccessShowsNotebook(unset)],
  [QUICK_ACCESS_IN_DRAWER_SETTING, () => quickAccessInDrawer(unset)],
  [CAPTURE_PAGE_TEXT_SETTING, () => capturePageTextOf(unset)],
  [CAPTURE_SCREENSHOT_SETTING, () => captureScreenshotOf(unset)],
  [GUIDED_NEW_BASE_SETTING, () => guidedNewBaseOf(unset)],
  [BOOKMARKS_SETTING, () => bookmarksOf(unset)],
];

describe('apps/android/contract/settings-v1.json (A1014)', () => {
  it('lists exactly the keys the Mac reads, by their constants, in its order', () => {
    expect(contract.keys).toEqual(READERS.map(([key]) => key));
    expect(contract.templateMaxChars).toBe(TEMPLATE_MAX_CHARS);
  });

  it('gives each key the default the Mac shows while it is unset', () => {
    expect(DEFAULT_THEME_ID).toBe(resolveThemeSettings(unset).theme.id);
    expect(DEFAULT_THEME_MODE).toBe(resolveThemeSettings(unset).mode);
    expect(THEME_MODE_CHOICES).toEqual(THEME_MODES);
    expect(CUSTOM_THEME_PREFIX).toBe(UI_CUSTOM_THEME_PREFIX);
    for (const [key, read] of READERS) {
      expect(contract.defaults[key], key).toEqual(read());
    }
    expect(contract.defaults[SYMBOLS_SETTING]).toEqual(storedSymbolList(DEFAULT_SYMBOLS));
  });

  it('gives Quick Access values core takes and refuses as Kotlin is checked against (PEN-370)', () => {
    for (const [key, problem] of [
      [QUICK_ACCESS_SETTING, quickAccessProblem],
      [BOOKMARKS_SETTING, bookmarksProblem],
    ] as const) {
      for (const valid of contract.values[key]!.valid) expect(problem(valid), key).toBeNull();
      for (const invalid of contract.values[key]!.invalid) {
        expect(problem(invalid), JSON.stringify(invalid).slice(0, 80)).not.toBeNull();
      }
    }
  });
});
