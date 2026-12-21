/**
 * Bulk property rules on Android (PEN-409, A1985; amends A1907): the operation labels and copy
 * generated as `BulkPropertyCore.kt`, and `apps/android/contract/bulk-property-v1.json`, replayed
 * by Android's `BulkPropertyContractTest` so Mac and Android agree on every bulk update including
 * clearing emptied lists.
 *
 * After changing them, write both again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/bulk-property-kotlin.test.ts`,
 * then `pnpm exec prettier --write apps/android/contract/bulk-property-v1.json`.
 */
import { readFileSync } from 'node:fs';
import { writeContract } from '@penmoss/test-kit/contracts';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BULK_PROPERTY_COPY,
  BULK_PROPERTY_LIST_OPS,
  BULK_PROPERTY_SCALAR_OPS,
  bulkPropertySummary,
  computeBulkPropertyValue,
  type BulkPropertyOp,
} from '../src/bases/bulk';
import { generated, kotlinFile, kotlinString } from '../src/node/kotlin-source';
import type { PropertyType, PropertyValue } from '../src/properties';

const FILE = fileURLToPath(
  new URL('../../../apps/android/contract/bulk-property-v1.json', import.meta.url),
);
const KOTLIN = fileURLToPath(
  new URL(
    '../../../apps/android/app/src/main/java/app/penmoss/ui/bases/BulkPropertyCore.kt',
    import.meta.url,
  ),
);

interface CaseInput {
  readonly name: string;
  readonly current: PropertyValue | null;
  readonly op: BulkPropertyOp;
  readonly value: PropertyValue | null;
  readonly type: PropertyType;
}

const CASES: readonly CaseInput[] = [
  { name: 'clear text', current: 'Reading', op: 'clear', value: 'Ignored', type: 'text' },
  { name: 'clear multiselect', current: ['a', 'b'], op: 'clear', value: null, type: 'multiselect' },
  { name: 'set text', current: 'Old', op: 'set', value: 'New', type: 'text' },
  { name: 'set number', current: 1, op: 'set', value: 42, type: 'number' },
  { name: 'set checkbox', current: false, op: 'set', value: true, type: 'checkbox' },
  { name: 'set select', current: 'To Do', op: 'set', value: 'Done', type: 'select' },
  { name: 'set date', current: null, op: 'set', value: '2026-12-20', type: 'date' },
  {
    name: 'set datetime',
    current: null,
    op: 'set',
    value: '2026-12-20T10:30',
    type: 'datetime',
  },
  {
    name: 'set multiselect replaces and dedupes',
    current: ['a'],
    op: 'set',
    value: ['b', 'c', 'b'],
    type: 'multiselect',
  },
  {
    name: 'set multiselect to empty clears property',
    current: ['a'],
    op: 'set',
    value: [],
    type: 'multiselect',
  },
  {
    name: 'set list replaces preserving order',
    current: ['a'],
    op: 'set',
    value: ['x', 'y'],
    type: 'list',
  },
  { name: 'set list to empty clears property', current: ['a'], op: 'set', value: [], type: 'list' },
  {
    name: 'add multiselect appends unique items',
    current: ['a', 'b'],
    op: 'add',
    value: ['b', 'c'],
    type: 'multiselect',
  },
  {
    name: 'add multiselect on unset starts list',
    current: null,
    op: 'add',
    value: ['a', 'b'],
    type: 'multiselect',
  },
  {
    name: 'add empty to unset list stays cleared',
    current: null,
    op: 'add',
    value: [],
    type: 'list',
  },
  {
    name: 'remove multiselect drops matching items',
    current: ['a', 'b', 'c'],
    op: 'remove',
    value: ['b'],
    type: 'multiselect',
  },
  {
    name: 'remove last multiselect item clears property (A1985)',
    current: ['a'],
    op: 'remove',
    value: ['a'],
    type: 'multiselect',
  },
  {
    name: 'remove all list items clears property (A1985)',
    current: ['x', 'y'],
    op: 'remove',
    value: ['y', 'x'],
    type: 'list',
  },
  {
    name: 'remove from unset multiselect stays cleared',
    current: null,
    op: 'remove',
    value: ['a'],
    type: 'multiselect',
  },
  {
    name: 'scalar add falls back to set',
    current: 'Old',
    op: 'add',
    value: 'New',
    type: 'text',
  },
  {
    name: 'scalar remove falls back to set',
    current: 'Old',
    op: 'remove',
    value: 'New',
    type: 'text',
  },
];

function contract() {
  return {
    $comment:
      'Bulk property value cases (PEN-409, A1985); written by packages/core/test/bulk-property-kotlin.test.ts.',
    cases: CASES.map((c) => ({
      ...c,
      expected:
        computeBulkPropertyValue(c.current ?? undefined, c.op, c.value ?? undefined, c.type) ??
        null,
    })),
    summaries: [
      { op: 'clear', name: 'status', count: 1, text: bulkPropertySummary('clear', 'status', 1) },
      { op: 'clear', name: 'status', count: 3, text: bulkPropertySummary('clear', 'status', 3) },
      { op: 'set', name: 'tags', count: 1, text: bulkPropertySummary('set', 'tags', 1) },
      { op: 'remove', name: 'tags', count: 2, text: bulkPropertySummary('remove', 'tags', 2) },
    ],
  };
}

const INDENT = '    ';

function kotlin(): string {
  const pairList = (
    name: string,
    items: ReadonlyArray<{ readonly value: string; readonly label: string }>,
  ) => [
    `${INDENT}val ${name}: List<Pair<String, String>> = listOf(`,
    ...items.map(
      (item) => `${INDENT}${INDENT}${kotlinString(item.value)} to ${kotlinString(item.label)},`,
    ),
    `${INDENT})`,
  ];
  return kotlinFile({
    pkg: 'app.penmoss.ui.bases',
    writer: { package: '@penmoss/core', test: 'test/bulk-property-kotlin.test.ts' },
    about: [
      'Bulk property actions and copy from `packages/core/src/bases/bulk.ts` (PEN-409, A1985).',
    ],
    declarations: [
      [
        'internal object BulkPropertyCore {',
        ...pairList('LIST_OPS', BULK_PROPERTY_LIST_OPS),
        '',
        ...pairList('SCALAR_OPS', BULK_PROPERTY_SCALAR_OPS),
        '',
        `${INDENT}const val CLEARED = ${kotlinString(BULK_PROPERTY_COPY.cleared)}`,
        `${INDENT}const val UPDATED = ${kotlinString(BULK_PROPERTY_COPY.updated)}`,
        `${INDENT}const val RESTORED = ${kotlinString(BULK_PROPERTY_COPY.restored)}`,
        '}',
      ].join('\n'),
    ],
  });
}

describe('computeBulkPropertyValue (A1985)', () => {
  it('clears list and multiselect properties when emptied', () => {
    expect(computeBulkPropertyValue(['a'], 'remove', ['a'], 'multiselect')).toBeUndefined();
    expect(computeBulkPropertyValue(['a'], 'remove', ['a'], 'list')).toBeUndefined();
    expect(computeBulkPropertyValue(['a'], 'set', [], 'multiselect')).toBeUndefined();
    expect(computeBulkPropertyValue(undefined, 'add', [], 'list')).toBeUndefined();
    expect(computeBulkPropertyValue(undefined, 'remove', ['a'], 'multiselect')).toBeUndefined();
  });

  it('matches bulk-property-v1.json', () => {
    writeContract(FILE, contract());
    expect(JSON.parse(readFileSync(FILE, 'utf8')) as unknown).toEqual(contract());
  });

  it('matches generated BulkPropertyCore.kt', () => {
    const expected = kotlin();
    expect(generated(KOTLIN, expected)).toBe(expected);
  });
});
