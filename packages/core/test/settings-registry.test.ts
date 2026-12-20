/**
 * Table-driven settings registry checks (PEN-404): verifies each setting's scope (`local`,
 * `notebook`, or `synced`), default value, valid value parsing, invalid-value fallback, and
 * validator without scattering constant-pinning files per setting.
 */
import { describe, expect, it } from 'vitest';
import {
  AI_DESCRIPTION_SETTING_KEYS,
  AI_TAG_PROMPT_SETTING,
  aiDescriptionSettingProblem,
  aiGlobalOf,
  aiProviderOf,
  DEFAULT_PAUSE_SECONDS,
  DEFAULT_PROMPT,
  DEFAULT_TAG_PROMPT,
  describeWhenOf,
  pauseSecondsOf,
  promptOf,
  tagPromptOf,
} from '../src/ai-description';
import { DEFAULT_DAILY_TEMPLATE, DEFAULT_WEEKLY_TEMPLATE } from '../src/periodic';
import { COPY_TAGS_SETTING, copiesTags } from '../src/settings/copy-to-notebook';
import {
  DISPLAY_SETTING_KEYS,
  displaySettingProblem,
  isDisplaySetting,
  PHONE_SHORTCUT_ITEMS,
  PHONE_SHORTCUT_SETTING_KEYS,
  SIDEBAR_ITEMS,
  sidebarShows,
} from '../src/settings/display';
import {
  captureDestinationOf,
  DAD_JOKES_SETTING,
  dadJokesOf,
  fullWidthOf,
  isLocalSetting,
  isNotebookSetting,
  noteBarSetting,
  templateOf,
  templateSetting,
  timeZoneOf,
} from '../src/settings/settings';
import {
  DEFAULT_TOOLTIP_DELAY_MS,
  TOOLTIP_DELAY_CHOICES,
  TOOLTIP_DELAY_SETTING,
  tooltipDelay,
  tooltipDelayChoice,
} from '../src/settings/tooltips';

type Scope = 'local' | 'notebook' | 'synced';

interface SettingCase {
  readonly key: string;
  readonly scope: Scope;
  readonly read: (bag: Record<string, unknown>) => unknown;
  readonly fallback: unknown;
  readonly valid: readonly (readonly [unknown, unknown])[];
  readonly invalid: readonly unknown[];
  readonly problem?: (value: unknown) => string | null;
  readonly validForProblem?: readonly unknown[];
  readonly invalidForProblem?: readonly unknown[];
}

const REGISTRY: readonly SettingCase[] = [
  {
    key: 'timeZone',
    scope: 'notebook',
    read: timeZoneOf,
    fallback: 'America/Chicago',
    valid: [['Asia/Tokyo', 'Asia/Tokyo']],
    invalid: ['Mars/Olympus', 42],
  },
  {
    key: templateSetting('daily'),
    scope: 'notebook',
    read: (bag) => templateOf(bag, 'daily'),
    fallback: DEFAULT_DAILY_TEMPLATE,
    valid: [['# {{date}}\n', '# {{date}}\n']],
    invalid: [123],
  },
  {
    key: templateSetting('weekly'),
    scope: 'notebook',
    read: (bag) => templateOf(bag, 'weekly'),
    fallback: DEFAULT_WEEKLY_TEMPLATE,
    valid: [['', '']],
    invalid: [null],
  },
  {
    key: 'capture.destination',
    scope: 'synced',
    read: captureDestinationOf,
    fallback: 'daily',
    valid: [['inbox', 'inbox']],
    invalid: ['elsewhere', 1],
  },
  {
    key: DAD_JOKES_SETTING,
    scope: 'local',
    read: dadJokesOf,
    fallback: true,
    valid: [
      [true, true],
      [false, false],
    ],
    invalid: ['off', 0],
  },
  {
    key: 'note.fullWidth',
    scope: 'local',
    read: fullWidthOf,
    fallback: null,
    valid: [
      [true, true],
      [false, false],
      ['yes', false],
    ],
    invalid: [],
  },
  {
    key: COPY_TAGS_SETTING,
    scope: 'synced',
    read: copiesTags,
    fallback: true,
    valid: [
      [true, true],
      [false, false],
    ],
    invalid: [null, 'no', 0, []],
  },
  {
    key: 'sidebar.graph',
    scope: 'local',
    read: (bag) => sidebarShows(bag, 'graph'),
    fallback: true,
    valid: [
      [true, true],
      [false, false],
    ],
    invalid: ['no', 0],
    problem: (value) => displaySettingProblem('sidebar.today', value),
    validForProblem: [true, false, null],
    invalidForProblem: ['false', 0, 1, {}, []],
  },
  {
    key: TOOLTIP_DELAY_SETTING,
    scope: 'local',
    read: tooltipDelay,
    fallback: DEFAULT_TOOLTIP_DELAY_MS,
    valid: [
      [500, 500],
      [1000, 1000],
      [1500, 1500],
      [2000, 2000],
      ['never', null],
    ],
    invalid: [0, 400, 750, 3000, -1, '1000', 'Never', true, null, [], {}, Number.NaN],
  },
  {
    key: 'ai.description.global',
    scope: 'synced',
    read: aiGlobalOf,
    fallback: false,
    valid: [[true, true]],
    invalid: ['on'],
    problem: (value) => aiDescriptionSettingProblem('ai.description.global', value),
    validForProblem: [true, false, null],
    invalidForProblem: ['on'],
  },
  {
    key: 'ai.description.when',
    scope: 'synced',
    read: describeWhenOf,
    fallback: 'pause',
    valid: [['sync', 'sync']],
    invalid: ['never'],
    problem: (value) => aiDescriptionSettingProblem('ai.description.when', value),
    validForProblem: ['pause', 'sync', null],
    invalidForProblem: ['other'],
  },
  {
    key: 'ai.description.pause',
    scope: 'synced',
    read: pauseSecondsOf,
    fallback: DEFAULT_PAUSE_SECONDS,
    valid: [[30, 30]],
    invalid: ['x'],
    problem: (value) => aiDescriptionSettingProblem('ai.description.pause', value),
    validForProblem: [30, null],
    invalidForProblem: [2],
  },
  {
    key: 'ai.provider',
    scope: 'local',
    read: aiProviderOf,
    fallback: 'none',
    valid: [['claude-code', 'claude-code']],
    invalid: ['gpt'],
    problem: (value) => aiDescriptionSettingProblem('ai.provider', value),
    validForProblem: ['anthropic', 'claude-code', null],
    invalidForProblem: ['x'],
  },
  {
    key: 'ai.description.prompt',
    scope: 'synced',
    read: promptOf,
    fallback: DEFAULT_PROMPT,
    valid: [['Custom {{body}}', 'Custom {{body}}']],
    invalid: ['  '],
  },
  {
    key: AI_TAG_PROMPT_SETTING,
    scope: 'synced',
    read: tagPromptOf,
    fallback: DEFAULT_TAG_PROMPT,
    valid: [['Mine: {{tag}}', 'Mine: {{tag}}']],
    invalid: ['  '],
    problem: (value) => aiDescriptionSettingProblem(AI_TAG_PROMPT_SETTING, value),
    validForProblem: ['text', null],
    invalidForProblem: [3, 'x'.repeat(20_001)],
  },
];

const SCOPE_MATRIX: readonly (readonly [string, Scope])[] = [
  ['theme.id', 'local'],
  ['theme.mode', 'local'],
  ['font.note', 'local'],
  ['font.noteSize', 'local'],
  ['sidebar.hiddenSections', 'local'],
  ['sidebar.recentCount', 'local'],
  ['quickAccess.showNotebook', 'local'],
  ['quickAccess.inDrawer', 'local'],
  [noteBarSetting('delete'), 'local'],
  ['metadata.underTitle', 'local'],
  ['metadata.statusBar', 'local'],
  ['ai.description', 'notebook'],
  ['graph.view', 'notebook'],
  ['theme.custom.ink', 'synced'],
  ['symbols.list', 'synced'],
  ['keys.app.search', 'synced'],
  ['quickAccess.notes', 'synced'],
  ['badge.color', 'notebook'],
];

describe('settings registry', () => {
  it.each(REGISTRY)('$key: scope, default, valid values, fallbacks and validation', (entry) => {
    expect(isLocalSetting(entry.key)).toBe(entry.scope === 'local');
    expect(isNotebookSetting(entry.key)).toBe(entry.scope === 'notebook');
    expect(entry.read({})).toEqual(entry.fallback);
    for (const [raw, want] of entry.valid) {
      expect(entry.read({ [entry.key]: raw }), JSON.stringify(raw)).toEqual(want);
    }
    for (const bad of entry.invalid) {
      expect(entry.read({ [entry.key]: bad }), JSON.stringify(bad)).toEqual(entry.fallback);
    }
    if (entry.problem) {
      for (const ok of entry.validForProblem ?? []) {
        expect(entry.problem(ok), JSON.stringify(ok)).toBeNull();
      }
      for (const bad of entry.invalidForProblem ?? []) {
        expect(entry.problem(bad), JSON.stringify(bad)).not.toBeNull();
      }
    }
  });

  it.each(SCOPE_MATRIX)('scopes %s as %s', (key, scope) => {
    expect(isLocalSetting(key)).toBe(scope === 'local');
    expect(isNotebookSetting(key)).toBe(scope === 'notebook');
  });

  it('derives sidebar, phone shortcut, tooltip and AI description key invariants cleanly', () => {
    expect(DISPLAY_SETTING_KEYS).toEqual(SIDEBAR_ITEMS.map((item) => `sidebar.${item}`));
    expect(isDisplaySetting('sidebar.graph')).toBe(true);
    expect(isDisplaySetting('sidebar.search')).toBe(false);
    expect(PHONE_SHORTCUT_SETTING_KEYS).toEqual(
      PHONE_SHORTCUT_ITEMS.map((item) => `sidebar.${item}`),
    );
    for (const key of PHONE_SHORTCUT_SETTING_KEYS) {
      expect(isLocalSetting(key), key).toBe(true);
      expect(isDisplaySetting(key), key).toBe(false);
    }
    expect(sidebarShows({ 'sidebar.graph': false }, 'today')).toBe(true);

    expect(TOOLTIP_DELAY_CHOICES.map((choice) => choice.value)).toEqual([
      500,
      1000,
      1500,
      2000,
      'never',
    ]);
    expect(tooltipDelayChoice({})).toBe(DEFAULT_TOOLTIP_DELAY_MS);
    expect(tooltipDelayChoice({ [TOOLTIP_DELAY_SETTING]: 'never' })).toBe('never');
    expect(tooltipDelayChoice({ [TOOLTIP_DELAY_SETTING]: 'bad' })).toBe(DEFAULT_TOOLTIP_DELAY_MS);

    expect(AI_DESCRIPTION_SETTING_KEYS).toContain(AI_TAG_PROMPT_SETTING);
    expect(aiDescriptionSettingProblem('ai.description', 'on')).toBeNull();
  });
});
