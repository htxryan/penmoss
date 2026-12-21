/**
 * Names in Add Notebook on Android: `apps/android/contract/repo-names-v1.json` holds inputs and
 * what core's `nameFromRepo`, `repoNameOf`, `defaultRepoName` and `folderNameProblem` give for
 * each. Android's `FirstRunFlow.kt` replays every case (`RepoNamesContractTest`).
 *
 * After changing the rules or the cases, write the contract again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/repo-names-contract`,
 * then `pnpm exec prettier --write apps/android/contract/repo-names-v1.json`.
 */
import { readFileSync } from 'node:fs';
import { writeContract } from '@penmoss/test-kit/contracts';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  defaultRepoName,
  folderNameProblem,
  nameFromRepo,
  repoNameOf,
} from '../src/github/repo-names';

const FILE = fileURLToPath(
  new URL('../../../apps/android/contract/repo-names-v1.json', import.meta.url),
);

const REPOS = [
  'field-notes',
  'work_log.git',
  'my.notes',
  'notes',
  '  spaced  name ',
  'a'.repeat(90),
];
const ADDRESSES = [
  'git@github.com:me/field-notes.git',
  'https://github.com/me/notes.git',
  'https://example.com/a/b/notes/',
  '  https://example.com/x/y  ',
  'notes',
];
const NOTEBOOKS = ['Work Log', '  Ryan’s  Notes!! ', '', '---', 'Ünïcode Name', 'x'.repeat(120)];
const FOLDERS = [
  'journal',
  '',
  '   ',
  'a/b',
  'a\\b',
  '.',
  '..',
  '.git',
  '.hidden',
  'tab\there',
  'x'.repeat(101),
  ' notes ',
];

function contract() {
  return {
    $comment:
      'Names in Add Notebook, as packages/core/src/repo-names.ts gives them. Written and checked by packages/core/test/repo-names-contract.test.ts; Android’s FirstRunFlow.kt replays every case (RepoNamesContractTest). A null problem is a name that will do.',
    version: 1,
    nameFromRepo: REPOS.map((name) => [name, nameFromRepo(name)]),
    repoNameOf: ADDRESSES.map((address) => [address, repoNameOf(address)]),
    defaultRepoName: NOTEBOOKS.map((name) => [name, defaultRepoName(name)]),
    folderNameProblem: FOLDERS.map((name) => [name, folderNameProblem(name)]),
  };
}

const text = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

writeContract(FILE, text(contract()));

describe('repo-names-v1.json', () => {
  it('holds what each rule gives for each case', () => {
    const stored = JSON.parse(readFileSync(FILE, 'utf8')) as unknown;
    expect(stored).toEqual(contract());
  });
});
