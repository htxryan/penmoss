/**
 * Add Tag… and Remove Tag… wording on Android (PEN-409, A1985): string templates generated as
 * `TagNotesCore.kt`, and `apps/android/contract/tag-notes-v1.json`, replayed by Android's
 * `TagNotesContractTest`.
 *
 * After changing them, write both again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/tag-notes-kotlin.test.ts`,
 * then `pnpm exec prettier --write apps/android/contract/tag-notes-v1.json`.
 */
import { readFileSync } from 'node:fs';
import { writeContract } from '@penmoss/test-kit/contracts';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generated, kotlinFile, kotlinString } from '../src/node/kotlin-source';
import {
  TAG_INVALID_MESSAGE,
  TAG_NOTES_COPY,
  tagNotesChanges,
  tagNotesLead,
  tagNotesOutcomeText,
  tagNotesPreview,
  tagNotesSaid,
  tagNotesTitle,
  type TagNotesTargetInfo,
} from '../src/tag-notes';

const FILE = fileURLToPath(
  new URL('../../../apps/android/contract/tag-notes-v1.json', import.meta.url),
);
const KOTLIN = fileURLToPath(
  new URL(
    '../../../apps/android/app/src/main/java/app/penmoss/ui/tags/TagNotesCore.kt',
    import.meta.url,
  ),
);

const TARGETS: readonly TagNotesTargetInfo[] = [
  { mode: 'add', count: 1, name: 'Garden', folder: false },
  { mode: 'remove', count: 1, name: 'Garden', folder: false },
  { mode: 'add', count: 3, name: null, folder: false },
  { mode: 'remove', count: 3, name: null, folder: false },
  { mode: 'add', count: 2, name: 'Projects', folder: true },
  { mode: 'remove', count: 1, name: 'Projects', folder: true },
];

function contract() {
  return {
    $comment:
      'Add/Remove Tag wording cases (PEN-409, A1985); written by packages/core/test/tag-notes-kotlin.test.ts.',
    invalid: TAG_INVALID_MESSAGE,
    targets: TARGETS.map((target) => ({
      ...target,
      title: tagNotesTitle(target),
      leadWithTags: tagNotesLead(target, true),
      leadEmpty: tagNotesLead(target, false),
    })),
    previews: [
      { mode: 'add', tag: 'garden', total: 1, carried: 1 },
      { mode: 'add', tag: 'garden', total: 3, carried: 3 },
      { mode: 'add', tag: 'garden', total: 3, carried: 1 },
      { mode: 'remove', tag: 'garden', total: 3, carried: 0 },
      { mode: 'remove', tag: 'garden', total: 3, carried: 2 },
      { mode: 'remove', tag: 'garden', total: 1, carried: 1 },
    ].map((c) => ({
      ...c,
      changes: tagNotesChanges(c.mode as 'add' | 'remove', c.total, c.carried),
      preview: tagNotesPreview(c.mode as 'add' | 'remove', c.tag, c.total, c.carried),
    })),
    said: [
      { mode: 'add', tag: 'garden', count: 1, text: tagNotesSaid('add', 'garden', 1) },
      { mode: 'add', tag: 'garden', count: 4, text: tagNotesSaid('add', 'garden', 4) },
      { mode: 'remove', tag: 'garden', count: 1, text: tagNotesSaid('remove', 'garden', 1) },
      { mode: 'remove', tag: 'garden', count: 2, text: tagNotesSaid('remove', 'garden', 2) },
    ],
  };
}

const INDENT = '    ';

function kotlin(): string {
  const entries = Object.entries(TAG_NOTES_COPY).map(([key, value]) => {
    const constName = key.replace(/[A-Z]/g, (ch) => `_${ch}`).toUpperCase();
    return `${INDENT}const val ${constName} = ${kotlinString(value)}`;
  });
  return kotlinFile({
    pkg: 'app.penmoss.ui.tags',
    writer: { package: '@penmoss/core', test: 'test/tag-notes-kotlin.test.ts' },
    about: ['Add/Remove Tag wording from `packages/core/src/tag-notes.ts` (PEN-409, A1985).'],
    declarations: [
      [
        'internal object TagNotesCore {',
        `${INDENT}const val INVALID = ${kotlinString(TAG_INVALID_MESSAGE)}`,
        ...entries,
        '}',
      ].join('\n'),
    ],
  });
}

describe('tag-notes wording (A1985)', () => {
  it('formats full, failed, and partial outcome messages', () => {
    expect(tagNotesOutcomeText('add', 'garden', 2, 2, 0)).toBe('Added #garden to 2 notes.');
    expect(tagNotesOutcomeText('remove', 'garden', 1, 1, 0)).toBe('Removed #garden from 1 note.');
    expect(tagNotesOutcomeText('add', 'garden', 2, 0, 2)).toBe('Could not add #garden to 2 notes.');
    expect(tagNotesOutcomeText('remove', 'garden', 3, 2, 1)).toBe(
      'Removed #garden from 2 of 3 notes; 1 failed.',
    );
  });

  it('matches tag-notes-v1.json', () => {
    writeContract(FILE, contract());
    expect(JSON.parse(readFileSync(FILE, 'utf8')) as unknown).toEqual(contract());
  });

  it('matches generated TagNotesCore.kt', () => {
    const expected = kotlin();
    expect(generated(KOTLIN, expected)).toBe(expected);
  });
});
