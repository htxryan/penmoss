/**
 * How folders and notes sort by name on Android (T40): `apps/android/contract/tree-sort-v1.json`
 * holds pairs of names and the sign of core's `compareNames` for each. Android's
 * `FolderTree.natural` replays every pair (`FolderTreeTest`), so the phone's Name sort is the
 * Mac's.
 *
 * After changing the rule or the names, write the contract again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/tree-sort-contract`,
 * then `pnpm exec prettier --write apps/android/contract/tree-sort-v1.json`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compareNames } from '../src/workspace';

const FILE = fileURLToPath(
  new URL('../../../apps/android/contract/tree-sort-v1.json', import.meta.url),
);

/** Names that sort apart only by case, accents, digit runs, leading zeros or punctuation. */
const NAMES = [
  'apple',
  'Apple',
  'Äpple',
  'banana',
  'Week 2',
  'Week 10',
  'Week 02',
  'week 3',
  '2026',
  '10 things',
  '9 things',
  'a-b',
  'a_b',
  'a b',
  'ab',
  'Zebra',
  'éclair',
  'eclair',
  'Untitled',
  'x1y2',
  'x1y10',
  'x01y2',
  'a.b',
  'a,b',
  'a(b)',
  'a&b',
  'a+b',
  'a#b',
  'a’b',
  "a'b",
  'a—b',
  'a – b',
  'Notes…',
  'a\u00a0b',
];

const sign = (value: number) => Math.sign(value);

function contract() {
  const pairs: Array<[string, string, number]> = [];
  for (const [i, a] of NAMES.entries()) {
    for (const b of NAMES.slice(i + 1)) pairs.push([a, b, sign(compareNames(a, b))]);
  }
  return {
    $comment:
      'Pairs of names and the sign of packages/core/src/workspace/tree.ts compareNames(a, b), how folders and notes sort by name. Written and checked by packages/core/test/tree-sort-contract.test.ts; Android’s FolderTree.natural replays every pair (FolderTreeTest).',
    version: 1,
    pairs,
  };
}

const text = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

if (process.env['PENMOSS_WRITE_CONTRACTS'] === '1') writeFileSync(FILE, text(contract()));

describe('tree-sort-v1.json', () => {
  it('holds the sign of compareNames() for each pair', () => {
    const stored = JSON.parse(readFileSync(FILE, 'utf8')) as unknown;
    expect(stored).toEqual(contract());
  });
});
