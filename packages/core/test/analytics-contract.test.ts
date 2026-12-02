/**
 * The event format Android records in (PEN-137): `apps/android/contract/analytics-v1.json` holds
 * the catalogue by kind, each kind's props, the setting words and CLI flags (which the app ships
 * and reads), and the cases of behaviour Kotlin reimplements, all from `@penmoss/core/analytics`.
 * The Kotlin `TrackedControlsTest` checks Android's ids against its catalogue.
 *
 * The format's data (the kinds, the fields' values, the buckets, the states, the patterns, the
 * limits, sending, session detail's numbers, the scroll timings and the agent clients) is
 * generated as Kotlin instead, `AnalyticsCore.kt` (A1736, PEN-222).
 *
 * The catalogue only grows: after adding a name, or changing the data, write both again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/analytics-contract`,
 * then `pnpm exec prettier --write apps/android/contract/analytics-v1.json`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENT_CLIENTS } from '../src/analytics/actors';
import {
  CATALOGUE,
  CLI_FLAGS,
  RETIRED_CLICK_NAMES,
  SETTING_VALUES,
} from '../src/analytics/catalogue';
import {
  ACTORS,
  BATCH_VERSION,
  CHANNELS,
  CLIENTS,
  COUNT_BUCKETS,
  DURATION_BUCKETS,
  INSTALL_PATTERN,
  KINDS,
  MAX_BACKOFF_MS,
  MAX_LENGTH,
  MAX_BATCH_BYTES,
  MAX_BATCH_EVENTS,
  OSES,
  SEND_AT_WAITING,
  SEND_EVERY_MS,
  SEND_TIMEOUT_MS,
  SESSION_PATTERN,
  SIZE_CLASSES,
  STATE_LABELS,
  STATE_NAMES,
  STATE_ORDER,
  STATES,
} from '../src/analytics/events';
import { LIMITS } from '../src/analytics/limits';
import {
  BLOCK_PATTERN,
  clampUsage,
  INPUT_FIELDS,
  INPUT_SETTLE_MS,
  MAX_CHARS,
  MAX_INDEX,
  MAX_LIST_DEPTH,
  MAX_SHAPE_BYTES,
  MAX_SHAPE_TOKENS,
  MAX_TABLE_SIDE,
  REF_PATTERN,
  type ClampType,
} from '../src/analytics/detail';
import { PROPS_LIST_SHOWN, propsLine } from '../src/analytics/viewer';
import { refOf } from '../src/analytics/node/ref-key';
import { DETAIL_CASES } from './support/detail-cases';
import { SCROLL_MIN_GAP_MS, SCROLL_SETTLE_MS } from '../src/analytics/scroll';
import { MIN_KNOWN_NAME } from '../src/analytics/scrub';
import { generated, kotlinFile, kotlinLiteral, kotlinString } from '../src/node/kotlin-source';
import {
  eventProblem,
  KEYS_PATTERN,
  KIND_CLIENTS,
  MAX_FLAGS,
  MAX_SETTING_NUMBER,
  NAME_PROP_SPECS,
  OS_VERSION_PATTERN,
  PROP_SPECS,
  VERSION_PATTERN,
} from '../src/analytics/validate';

const FILE = fileURLToPath(
  new URL('../../../apps/android/contract/analytics-v1.json', import.meta.url),
);
const KOTLIN = fileURLToPath(
  new URL(
    '../../../apps/android/app/src/main/java/app/penmoss/analytics/AnalyticsCore.kt',
    import.meta.url,
  ),
);

const COMMENT =
  'The usage analytics event format (PEN-137), written from packages/core/src/analytics by packages/core/test/analytics-contract.test.ts, which also checks it. The app ships this file and reads `catalogue`, `settingValues`, `cliFlags` and `kindClients`; the format\u2019s data (kinds, buckets, states, patterns, limits, sending, session detail\u2019s numbers, scroll timings, agent clients) is generated for it as AnalyticsCore.kt. A name must be in `catalogue` under its kind, and each prop one of `props` for its kind (`enum`: one of `values`; `bool`; `count`: a count bucket; `duration`: a duration bucket; `keys`: matches KEYS_PATTERN; `flags`: at most MAX_FLAGS names, each one of `cliFlags`; `setting`: a boolean, a whole number 0 to MAX_SETTING_NUMBER, a count bucket, or one of the words `settingValues` lists for the event name (a setting not listed takes no word); `screen`: a name in `catalogue.screen`; `length`: a whole number, a multiple of 10, 0 to MAX_LENGTH; `fraction`: a number from 0 to 1 that is a whole number of hundredths). An event whose `kind.name` is a key of `nameProps` takes the props of that entry instead of those of its kind, and no other name of the kind takes them. A kind listed in `kindClients` comes only from those clients. Session detail (PEN-177): `ref` matches REF_PATTERN (16 hex characters, the first of hex(HMAC-SHA256(the key\u2019s 32 bytes, type + ":" + id)), `refVectors` pinning it). `clamp` holds clampUsage\u2019s cases ([type, value, clamped]), `propsLine` the viewers\u2019 line for each props object, and `eventCases` events of the new kinds with the problem eventProblem finds (null: valid). No control records a click id in `retiredClickNames`; they stay catalogued. The catalogue only grows.';

/** A pattern as Kotlin's Regex takes it: the source, no flags. */
const source = (pattern: RegExp) => {
  expect(pattern.flags).toBe('');
  return pattern.source;
};

function contract() {
  return {
    $comment: COMMENT,
    version: BATCH_VERSION,
    cliFlags: CLI_FLAGS,
    settingValues: SETTING_VALUES,
    props: PROP_SPECS,
    nameProps: NAME_PROP_SPECS,
    kindClients: KIND_CLIENTS,
    catalogue: CATALOGUE,
    retiredClickNames: RETIRED_CLICK_NAMES,
    refVectors: REF_VECTORS.map(([key, type, id]) => ({
      key,
      type,
      id,
      ref: refOf(key, type, id),
    })),
    clamp: CLAMP_CASES.map(([type, value]) => [type, value, clampUsage(type, value)]),
    propsLine: PROPS_LINE_CASES.map((props) => ({ props, line: propsLine(props) })),
    eventCases: DETAIL_CASES.map((event) => ({ event, problem: eventProblem(event) })),
  };
}

/** Keys, types and ids whose refs Kotlin must make the same. */
const REF_VECTORS: ReadonlyArray<readonly [string, 'note' | 'folder', string]> = [
  ['00'.repeat(32), 'note', '01JB7Q3V6M8K2T9RZ4XN5C1HPD'],
  ['00'.repeat(32), 'folder', 'Projects/Penmoss'],
  ['0123456789abcdef'.repeat(4), 'note', '01JB7Q3V6M8K2T9RZ4XN5C1HPD'],
  ['0123456789abcdef'.repeat(4), 'note', 'notebook-1/Plans for the week.md'],
  ['f'.repeat(64), 'folder', 'Journal/2026/Ünïcødé ✓'],
  ['a1b2c3d4'.repeat(8), 'folder', ''],
];

const CLAMP_CASES: ReadonlyArray<readonly [ClampType, number]> = [
  ['chars', 0],
  ['chars', 182],
  ['chars', 1_000_000],
  ['chars', 2_000_000],
  ['chars', -3],
  ['chars', 12.7],
  ['index', 4999],
  ['index', 5000],
  ['index', 6000],
  ['side', 0],
  ['side', 4],
  ['side', 999],
  ['side', 1200],
  ['depth', 1],
  ['depth', 9],
  ['depth', 12],
];

const PROPS_LINE_CASES: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  {},
  { source: 'key', keys: 'Mod+K' },
  { state: 'on', remote: true, typed: 12 },
  { flags: ['json', 'notebook'] },
  { shape: Array.from({ length: 12 }, (_, i) => `p:${i}`) },
  { note: '0123456789abcdef', shape: Array.from({ length: 500 }, (_, i) => `p:${i}`), more: true },
];

const text = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

if (process.env['PENMOSS_WRITE_CONTRACTS'] === '1') writeFileSync(FILE, text(contract()));

describe('apps/android/contract/analytics-v1.json', () => {
  const stored = JSON.parse(readFileSync(FILE, 'utf8')) as ReturnType<typeof contract>;

  it('holds the event format as core has it', () => {
    expect(stored).toEqual(JSON.parse(text(contract())));
  });

  it('lists a catalogue for every kind and props for every kind', () => {
    expect(Object.keys(stored.catalogue).sort()).toEqual([...KINDS].sort());
    expect(Object.keys(stored.props).sort()).toEqual([...KINDS].sort());
  });

  it('ties name props to catalogued names only', () => {
    for (const key of Object.keys(stored.nameProps)) {
      const [kind, ...rest] = key.split('.');
      expect(stored.catalogue[kind as keyof typeof stored.catalogue], key).toContain(
        rest.join('.'),
      );
    }
    expect(Object.keys(stored.nameProps).sort()).toEqual([
      'app.clip',
      'app.layout',
      'app.window',
      'note.blocks',
      'note.cursor',
      'note.open',
      'note.select',
      'note.typing',
      'tree.collapse',
      'tree.expand',
      'tree.open',
    ]);
  });

  it('has a case for every prop of every new name, valid and refused (PEN-177)', () => {
    for (const [named, props] of Object.entries(stored.nameProps)) {
      if (!/^(note|tree)\./.test(named)) continue;
      for (const prop of Object.keys(props)) {
        const cases = stored.eventCases.filter(
          (each) => `${each.event.kind}.${each.event.name}` === named && prop in each.event.props,
        );
        expect(
          cases.some((each) => each.problem === null),
          `${named}.${prop} valid`,
        ).toBe(true);
        expect(
          cases.some((each) => each.problem === `prop ${prop} value`),
          `${named}.${prop} refused`,
        ).toBe(true);
      }
    }
    for (const prop of ['field', 'chars']) {
      const cases = stored.eventCases.filter(
        (each) => each.event.kind === 'input' && prop in each.event.props,
      );
      expect(cases.some((each) => each.problem === null)).toBe(true);
      expect(cases.some((each) => each.problem === `prop ${prop} value`)).toBe(true);
    }
    for (const kind of ['note', 'input', 'tree']) {
      for (const client of ['cli', 'mcp']) {
        expect(
          stored.eventCases.some(
            (each) =>
              each.event.kind === kind && each.event.client === client && each.problem === 'client',
          ),
          `${kind} from ${client}`,
        ).toBe(true);
      }
    }
  });
});

const INDENT = '    ';
const constant = (doc: string, name: string, value: number, long = false) =>
  `${INDENT}/** ${doc} */\n${INDENT}const val ${name} = ${value}${long ? 'L' : ''}`;
const words = (doc: string, name: string, list: readonly string[]) =>
  `${INDENT}/** ${doc} */\n${INDENT}val ${name}: List<String> = ${kotlinLiteral([...list], INDENT)}`;
const pattern = (doc: string, name: string, regex: RegExp) =>
  `${INDENT}/** ${doc} */\n${INDENT}const val ${name} = ${kotlinString(source(regex))}`;

/** The patterns Kotlin's Regex takes as they are: each one's words, its name and itself. */
const PATTERNS: ReadonlyArray<readonly [string, string, RegExp]> = [
  ['An install id.', 'INSTALL_PATTERN', INSTALL_PATTERN],
  ['A session id.', 'SESSION_PATTERN', SESSION_PATTERN],
  ['An app version.', 'VERSION_PATTERN', VERSION_PATTERN],
  ['A system version: major, or major.minor.', 'OS_VERSION_PATTERN', OS_VERSION_PATTERN],
  ['A normalised key combination.', 'KEYS_PATTERN', KEYS_PATTERN],
  ['A note’s or folder’s ref.', 'REF_PATTERN', REF_PATTERN],
  ['A block’s token.', 'BLOCK_PATTERN', BLOCK_PATTERN],
];

/** Android's copy of the event format's data (A1736). */
function kotlin(): string {
  const states = STATE_NAMES.map(
    (name) =>
      `${INDENT}${INDENT}Triple(${kotlinString(name)}, ${STATES[name]}, ${kotlinString(STATE_LABELS[name])}),\n`,
  ).join('');
  const limits = LIMITS.map(
    (spec) =>
      `${INDENT}${INDENT}LimitSpec(${[
        spec.key,
        spec.default,
        spec.min,
        spec.max,
        spec.unit,
        spec.group,
      ]
        .map((value) => (typeof value === 'string' ? kotlinString(value) : String(value)))
        .join(', ')}),\n`,
  ).join('');
  const members = [
    constant('The batch format’s version.', 'BATCH_VERSION', BATCH_VERSION),
    constant('Events a batch carries at most.', 'MAX_BATCH_EVENTS', MAX_BATCH_EVENTS),
    constant('Bytes a batch carries at most.', 'MAX_BATCH_BYTES', MAX_BATCH_BYTES),
    constant('How often the waiting events are sent.', 'SEND_EVERY_MS', SEND_EVERY_MS, true),
    constant('Waiting events that send at once.', 'SEND_AT_WAITING', SEND_AT_WAITING),
    constant('How long a send may take.', 'SEND_TIMEOUT_MS', SEND_TIMEOUT_MS, true),
    constant('The longest wait between tries.', 'MAX_BACKOFF_MS', MAX_BACKOFF_MS, true),
    constant(
      'The longest a window’s side is recorded as (PEN-174), in dp.',
      'MAX_LENGTH',
      MAX_LENGTH,
    ),
    constant('CLI flags an event names at most.', 'MAX_FLAGS', MAX_FLAGS),
    constant(
      'The largest number a setting’s value is recorded as.',
      'MAX_SETTING_NUMBER',
      MAX_SETTING_NUMBER,
      true,
    ),
    constant(
      'How long an area must be still before its position is recorded.',
      'SCROLL_SETTLE_MS',
      SCROLL_SETTLE_MS,
      true,
    ),
    constant(
      'The least time between two events for one area.',
      'SCROLL_MIN_GAP_MS',
      SCROLL_MIN_GAP_MS,
      true,
    ),
    constant(
      'Known names shorter than this are not scrubbed from logs.',
      'MIN_KNOWN_NAME',
      MIN_KNOWN_NAME,
    ),
    constant('The largest block index or span (PEN-177).', 'MAX_INDEX', MAX_INDEX),
    constant('The longest text a length is recorded for.', 'MAX_CHARS', MAX_CHARS),
    constant('Tokens a shape holds at most.', 'MAX_SHAPE_TOKENS', MAX_SHAPE_TOKENS),
    constant('Bytes a shape takes at most, as JSON.', 'MAX_SHAPE_BYTES', MAX_SHAPE_BYTES),
    constant('A table’s largest side.', 'MAX_TABLE_SIDE', MAX_TABLE_SIDE),
    constant('A list’s deepest level.', 'MAX_LIST_DEPTH', MAX_LIST_DEPTH),
    constant(
      'How long typing pauses before a field’s length is recorded.',
      'INPUT_SETTLE_MS',
      INPUT_SETTLE_MS,
      true,
    ),
    constant('A list prop’s items the viewers show.', 'PROPS_LIST_SHOWN', PROPS_LIST_SHOWN),
    words('The kinds of event.', 'KINDS', KINDS),
    words('The clients that record.', 'CLIENTS', CLIENTS),
    words('Who acted.', 'ACTORS', ACTORS),
    words('The release channels.', 'CHANNELS', CHANNELS),
    words('The systems.', 'OSES', OSES),
    words('The window size classes.', 'SIZE_CLASSES', SIZE_CLASSES),
    words('The count buckets, smallest first.', 'COUNT_BUCKETS', COUNT_BUCKETS),
    words('The duration buckets, shortest first.', 'DURATION_BUCKETS', DURATION_BUCKETS),
    words('The agents an MCP client is named as.', 'AGENT_CLIENTS', AGENT_CLIENTS),
    words('The fields an input’s length is recorded for.', 'INPUT_FIELDS', INPUT_FIELDS),
    `${INDENT}/** Each state of a stored event: its name, its stored code and its words. */\n${INDENT}val STATES: List<Triple<String, Int, String>> = listOf(\n${states}${INDENT})`,
    words('The order counts are written in.', 'STATE_ORDER', STATE_ORDER),
    `${INDENT}/** The usage record’s and logs’ limits: key, default, least, most, unit, group. */\n${INDENT}val LIMITS: List<LimitSpec> = listOf(\n${limits}${INDENT})`,
    ...PATTERNS.map(([doc, name, regex]) => pattern(doc, name, regex)),
  ];
  return kotlinFile({
    pkg: 'app.penmoss.analytics',
    writer: { package: '@penmoss/core', test: 'test/analytics-contract.test.ts' },
    about: ['The usage analytics event format’s data (PEN-137): `packages/core/src/analytics`.'],
    declarations: [['internal object AnalyticsCore {', members.join('\n\n'), '}'].join('\n')],
  });
}

describe('AnalyticsCore.kt', () => {
  it('has patterns Kotlin can read as they are', () => {
    for (const [, name, regex] of PATTERNS) {
      const pattern = source(regex);
      // Kotlin's (Java's) Regex differs from JavaScript's for these; none is used.
      expect(pattern, name).not.toMatch(/\(\?<[!=]|\\p\{|\(\?<\w+>/);
      // A [ inside a class starts a nested class in Java: it must be escaped.
      expect(pattern, name).not.toMatch(/(?<!\\)\[(?:[^\]\\]|\\.)*(?<!\\)\[/);
    }
  });

  it('is the event format’s data', () => {
    const text = kotlin();
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
