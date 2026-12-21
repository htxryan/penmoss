/**
 * Android Search Settings index and ranking contract, generated from
 * `packages/core/src/settings/settings-index.ts` (PEN-146, PEN-409, A1985).
 *
 * After changing `PHONE_SETTINGS_INDEX` or `rankSettingMatch`, write them again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/settings-index-kotlin.test.ts`.
 */
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generated, kotlinFile, kotlinString } from '../src/node/kotlin-source';
import {
  PHONE_SETTINGS_INDEX,
  rankSettingMatch,
  settingId,
  type PhoneSettingIndexSpec,
} from '../src/settings/settings-index';
import { settingsPagesOn } from '../src/settings/settings-pages';

const ANDROID = resolve(import.meta.dirname, '../../../apps/android');
const CORE_KT = resolve(ANDROID, 'app/src/main/java/app/penmoss/ui/settings/SettingsSearchCore.kt');
const CONTRACT = resolve(ANDROID, 'contract/settings-search-v1.json');
const INDENT = '    ';
const WRITER = { package: '@penmoss/core', test: 'test/settings-index-kotlin.test.ts' };

const kotlinNullable = (value: string | undefined): string =>
  value === undefined ? 'null' : kotlinString(value);

const kotlinList = (values: readonly string[]): string =>
  values.length === 0 ? 'emptyList()' : `listOf(${values.map(kotlinString).join(', ')})`;

function renderSpec(spec: PhoneSettingIndexSpec): string {
  const args = [
    kotlinString(spec.id),
    kotlinString(spec.label),
    kotlinString(spec.section),
    kotlinString(spec.page),
    kotlinNullable(spec.help),
    kotlinNullable(spec.helpKey),
    kotlinList(spec.aliases),
    kotlinNullable(spec.feature),
  ];
  return `${INDENT}${INDENT}PhoneSettingSpec(${args.join(', ')}),`;
}

function searchCoreKotlin(): string {
  return kotlinFile({
    pkg: 'app.penmoss.ui.settings',
    writer: WRITER,
    about: [
      'Phone Search Settings index from `packages/core/src/settings/settings-index.ts` (PEN-146, PEN-409, A1985).',
    ],
    declarations: [
      [
        'internal data class PhoneSettingSpec(',
        `${INDENT}val id: String,`,
        `${INDENT}val label: String,`,
        `${INDENT}val section: String,`,
        `${INDENT}val page: String,`,
        `${INDENT}val help: String?,`,
        `${INDENT}val helpKey: String?,`,
        `${INDENT}val aliases: List<String>,`,
        `${INDENT}val feature: String?,`,
        ')',
      ].join('\n'),
      [
        'internal object SettingsSearchCore {',
        `${INDENT}val ENTRIES: List<PhoneSettingSpec> = listOf(`,
        ...PHONE_SETTINGS_INDEX.map(renderSpec),
        `${INDENT})`,
        '}',
      ].join('\n'),
    ],
  });
}

interface FixtureEntry {
  readonly id: string;
  readonly label: string;
  readonly section: string;
  readonly help: string | null;
  readonly aliases: readonly string[];
  readonly feature: string | null;
}

const RANKING_ENTRIES: readonly FixtureEntry[] = [
  {
    id: 'help-match',
    label: 'Appearance',
    section: 'Look',
    help: 'Adjust the theme token here',
    aliases: [],
    feature: null,
  },
  {
    id: 'alias-match',
    label: 'Personal Key',
    section: 'GitHub',
    help: null,
    aliases: ['personal access token'],
    feature: null,
  },
  {
    id: 'contains-match',
    label: 'Retokenize Index',
    section: 'Search',
    help: null,
    aliases: [],
    feature: null,
  },
  {
    id: 'word-prefix',
    label: 'GitHub Token',
    section: 'GitHub',
    help: null,
    aliases: [],
    feature: null,
  },
  {
    id: 'label-prefix',
    label: 'Token Store',
    section: 'GitHub',
    help: null,
    aliases: [],
    feature: null,
  },
  {
    id: 'apostrophe',
    label: 'What’s New',
    section: 'Updates',
    help: 'Today’s release notes',
    aliases: ['changelog'],
    feature: null,
  },
  {
    id: 'gated',
    label: 'Token Symbols',
    section: 'Symbols',
    help: null,
    aliases: [],
    feature: 'lineSymbols',
  },
];

function rankFixture(query: string, entries: readonly FixtureEntry[]): string[] {
  const q = query.toLowerCase().replace(/[’‘]/g, "'").trim().replace(/\s+/g, ' ');
  if (!q) return [];
  const words = q.split(' ');
  const found: Array<{ id: string; rank: number; order: number }> = [];
  entries.forEach((entry, order) => {
    const rank = rankSettingMatch(q, words, entry.label, entry.aliases, [
      entry.help ?? undefined,
      entry.section,
    ]);
    if (rank !== null) found.push({ id: entry.id, rank, order });
  });
  found.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return found.map((item) => item.id);
}

function contractJson(): string {
  const idLabels = [
    'Mode',
    'Copy Settings…',
    'What’s New',
    "Today's Note",
    'Add a Symbol or List Item',
    '  Show in the Menu Bar! ',
    'Note Font Size',
    'AI Provider',
  ];
  const queries = [
    'token',
    '  TOKEN  ',
    '   ',
    "what's",
    'what’s',
    'today’s notes',
    'personal access token',
    'github token',
    'no-such-setting',
  ];
  return (
    JSON.stringify(
      {
        $comment:
          'Search Settings id and 5-tier ranking cases (PEN-146, PEN-409, A1985); written by packages/core/test/settings-index-kotlin.test.ts.',
        ids: idLabels.map((label) => ({ label, id: settingId(label) })),
        entries: RANKING_ENTRIES,
        queries: queries.map((query) => ({
          query,
          expected: rankFixture(query, RANKING_ENTRIES),
        })),
      },
      null,
      2,
    ) + '\n'
  );
}

describe('phone settings search index', () => {
  it('references valid phone pages and unique setting ids', () => {
    const phonePages = new Set(settingsPagesOn('phone').map((page) => page.id));
    const ids = new Set<string>();
    for (const spec of PHONE_SETTINGS_INDEX) {
      expect(phonePages.has(spec.page), `${spec.id} -> ${spec.page}`).toBe(true);
      expect(ids.has(spec.id), `duplicate id ${spec.id}`).toBe(false);
      ids.add(spec.id);
    }
    expect(PHONE_SETTINGS_INDEX.length).toBeGreaterThanOrEqual(70);
  });

  it('orders all five ranking tiers best-first', () => {
    expect(rankFixture('token', RANKING_ENTRIES)).toEqual([
      'label-prefix',
      'gated',
      'word-prefix',
      'contains-match',
      'alias-match',
      'help-match',
    ]);
  });
});

describe('SettingsSearchCore.kt and settings-search-v1.json', () => {
  it('match packages/core/src/settings/settings-index.ts', () => {
    expect(generated(CORE_KT, searchCoreKotlin())).toBe(searchCoreKotlin());
    expect(JSON.parse(generated(CONTRACT, contractJson()))).toEqual(JSON.parse(contractJson()));
  });
});
