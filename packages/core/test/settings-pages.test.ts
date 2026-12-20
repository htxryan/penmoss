/**
 * Settings' pages, groups and setting labels for Android, generated as Kotlin (T1 of PEN-219,
 * A1736): `SettingsCore.kt` beside the phone's Settings screens holds the pages the phone has, in
 * the nav's order, with their groups and icons, and `SettingLabelsCore.kt` the settings' names,
 * both written from `src/settings-pages.ts`, so the phone's Settings list is the Mac's.
 *
 * After changing the registry, write them again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/settings-pages.test.ts`.
 */
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generated, kotlinFile, kotlinString } from '../src/node/kotlin-source';
import {
  SETTING_LABELS,
  SETTINGS_GROUP_SPECS,
  SETTINGS_PAGE_SPECS,
  groupLabelOn,
  settingsPagesOn,
} from '../src/settings/settings-pages';

const ANDROID = resolve(import.meta.dirname, '../../../apps/android');
const PAGES = resolve(ANDROID, 'app/src/main/java/app/penmoss/ui/settings/SettingsCore.kt');
const LABELS = resolve(
  ANDROID,
  'engine-bridge/src/main/kotlin/app/penmoss/engine/settings/SettingLabelsCore.kt',
);
const INDENT = '    ';
const WRITER = { package: '@penmoss/core', test: 'test/settings-pages.test.ts' };

function pagesKotlin(): string {
  const groups = SETTINGS_GROUP_SPECS.map(
    (group) =>
      `${INDENT}${INDENT}${kotlinString(group.id)} to ${kotlinString(groupLabelOn(group, 'phone'))},`,
  );
  const pages = settingsPagesOn('phone').map(
    (page) =>
      `${INDENT}${INDENT}SettingsPage(${[page.id, page.label, page.group, page.icon].map(kotlinString).join(', ')}),`,
  );
  return kotlinFile({
    pkg: 'app.penmoss.ui.settings',
    writer: WRITER,
    about: [
      'Settings’ pages and groups on the phone, from core’s registry (`packages/core/src/settings-pages.ts`):',
      'each page’s id, name, group and icon, in the nav’s order (PEN-146, A902).',
    ],
    declarations: [
      [
        '/** One page of Settings: its id, its name, its group’s id and its icon’s name. */',
        'internal data class SettingsPage(val id: String, val title: String, val group: String, val icon: String)',
      ].join('\n'),
      [
        'internal object SettingsCore {',
        `${INDENT}/** The groups, in order: their ids and their headings on the phone. */`,
        `${INDENT}val GROUPS: List<Pair<String, String>> = listOf(`,
        ...groups,
        `${INDENT})`,
        '',
        `${INDENT}/** The phone’s pages, in the nav’s order. */`,
        `${INDENT}val PAGES: List<SettingsPage> = listOf(`,
        ...pages,
        `${INDENT})`,
        '}',
      ].join('\n'),
    ],
  });
}

function labelsKotlin(): string {
  const labels = Object.entries(SETTING_LABELS).map(
    ([key, label]) => `${INDENT}${INDENT}${kotlinString(key)} to ${kotlinString(label)},`,
  );
  return kotlinFile({
    pkg: 'app.penmoss.engine.settings',
    writer: WRITER,
    about: [
      'Synced settings’ names as Settings shows them, from core’s registry',
      '(`packages/core/src/settings-pages.ts`), for a message that names settings (A411).',
    ],
    declarations: [
      [
        'internal object SettingLabelsCore {',
        `${INDENT}val LABELS: Map<String, String> = linkedMapOf(`,
        ...labels,
        `${INDENT})`,
        '}',
      ].join('\n'),
    ],
  });
}

describe('settings pages', () => {
  it('gives each page one group that exists, and each id once per client', () => {
    const groups = new Set(SETTINGS_GROUP_SPECS.map((group) => group.id));
    for (const page of SETTINGS_PAGE_SPECS) expect(groups.has(page.group), page.id).toBe(true);
    for (const client of ['mac', 'phone'] as const) {
      const ids = settingsPagesOn(client).map((page) => page.id);
      expect(new Set(ids).size, client).toBe(ids.length);
    }
  });

  it('names the phone’s pages as its routes did', () => {
    expect(settingsPagesOn('phone').map((page) => page.id)).toEqual([
      'appearance',
      'home',
      'note',
      'symbols',
      'daily',
      'templates',
      'capture',
      'shortcuts',
      'ai-descriptions',
      'git',
      'plugins',
      'agent-activity',
      'storage',
      'github',
      'whatsnew',
      'privacy',
    ]);
  });
});

describe('SettingsCore.kt and SettingLabelsCore.kt', () => {
  it('are the registry’s phone pages and setting names', () => {
    for (const [file, text] of [
      [PAGES, pagesKotlin()],
      [LABELS, labelsKotlin()],
    ] as const)
      expect(generated(file, text)).toBe(text);
  });
});
