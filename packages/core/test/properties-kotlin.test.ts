/**
 * Properties on Android (PEN-208 T3): the limits, type names, reserved names and the words for a
 * name's problems, generated as `PropertiesCore.kt`; and `apps/android/contract/property-names-v1.json`,
 * names and what core's `propertyNameProblem()` says of each, which Android's
 * `propertyNameProblem` replays (`PropertiesTest`), so the phone refuses the names the Mac does.
 *
 * After changing them, write both again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/properties-kotlin`,
 * then `pnpm exec prettier --write apps/android/contract/property-names-v1.json`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generated, kotlinFile, kotlinLiteral, kotlinString } from '../src/node/kotlin-source';
import {
  PROPERTY_LIMITS,
  PROPERTY_NAME_PROBLEMS,
  PROPERTY_OPTION_COLOURS,
  PROPERTY_OPTION_LIMITS,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  propertyNameProblem,
  RESERVED_PROPERTY_NAMES,
} from '../src/properties';

const FILE = fileURLToPath(
  new URL('../../../apps/android/contract/property-names-v1.json', import.meta.url),
);
const KOTLIN = fileURLToPath(
  new URL(
    '../../../apps/android/engine-bridge/src/main/kotlin/app/penmoss/engine/bridge/PropertiesCore.kt',
    import.meta.url,
  ),
);

/** The names replayed: good ones, every problem, and the edges. */
const NAMES = [
  'status',
  'date created',
  'aliases',
  'Rating',
  'ünïcødé',
  '',
  ' ',
  ' status',
  'status ',
  'a/b',
  'a\nb',
  'a\rb',
  'id',
  'ID',
  'Title',
  'ai-description',
  'x'.repeat(64),
  'x'.repeat(65),
  '😀'.repeat(64),
  '😀'.repeat(65),
];

function contract() {
  return {
    $comment:
      'Names and what core’s propertyNameProblem() says of each (PEN-208 T3); written by packages/core/test/properties-kotlin.test.ts.',
    cases: NAMES.map((name) => ({ name, problem: propertyNameProblem(name) })),
  };
}

describe('property-names-v1.json', () => {
  it('holds what propertyNameProblem() says of each name', () => {
    if (process.env.PENMOSS_WRITE_CONTRACTS) {
      writeFileSync(FILE, `${JSON.stringify(contract(), null, 2)}\n`);
    }
    expect(JSON.parse(readFileSync(FILE, 'utf8')) as unknown).toEqual(contract());
  });
});

const INDENT = '    ';

function kotlin(): string {
  const problems = Object.entries(PROPERTY_NAME_PROBLEMS).map(
    ([key, words]) => `${INDENT}const val ${key.toUpperCase()} = ${kotlinString(words)}`,
  );
  return kotlinFile({
    pkg: 'app.penmoss.engine.bridge',
    writer: { package: '@penmoss/core', test: 'test/properties-kotlin.test.ts' },
    about: [
      'Properties’ limits, types and words as core keeps them: `packages/core/src/properties.ts`.',
    ],
    declarations: [
      [
        'object PropertiesCore {',
        `${INDENT}/** The longest name, in characters. */`,
        `${INDENT}const val NAME_MAX = ${PROPERTY_LIMITS.name}`,
        '',
        `${INDENT}/** The most JSON one value may take, in bytes (and the longest field the app sends). */`,
        `${INDENT}const val VALUE_MAX = ${PROPERTY_LIMITS.value}`,
        '',
        `${INDENT}/** The most properties a note can have. */`,
        `${INDENT}const val COUNT_MAX = ${PROPERTY_LIMITS.count}`,
        '',
        `${INDENT}/** Penmoss’s own frontmatter keys, never properties (compared lower case). */`,
        `${INDENT}val RESERVED: List<String> = ${kotlinLiteral([...RESERVED_PROPERTY_NAMES], INDENT)}`,
        '',
        `${INDENT}/** The types the apps set, in their Type menus’ order (Other is never set). */`,
        `${INDENT}val TYPES: List<String> = ${kotlinLiteral([...PROPERTY_TYPES], INDENT)}`,
        '',
        `${INDENT}/** Each type’s name, as the apps show it. */`,
        `${INDENT}val TYPE_NAMES: Map<String, String> = ${kotlinLiteral({ ...PROPERTY_TYPE_NAMES }, INDENT)}`,
        '',
        `${INDENT}/** Select's and Multi-select's option colours, the badge palette's names, in order (PEN-267). */`,
        `${INDENT}val OPTION_COLOURS: List<String> = ${kotlinLiteral([...PROPERTY_OPTION_COLOURS], INDENT)}`,
        '',
        `${INDENT}/** The longest option, in characters. */`,
        `${INDENT}const val OPTION_MAX = ${PROPERTY_OPTION_LIMITS.value}`,
        '',
        `${INDENT}/** The most options a property can have. */`,
        `${INDENT}const val OPTION_COUNT_MAX = ${PROPERTY_OPTION_LIMITS.count}`,
        '}',
      ].join('\n'),
      [
        '/** Why a name can’t be a property’s; `{name}` is the name. */',
        'object PropertyNameProblems {',
        ...problems,
        '}',
      ].join('\n'),
    ],
  });
}

describe('PropertiesCore.kt', () => {
  it('is core’s limits, types and words', () => {
    const text = kotlin();
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
