/**
 * Release notes' one schema (PEN-227): the kinds and platforms in order with their words, and
 * Android's copy of them, generated as `ReleaseNotesCore.kt` (A1736). The file parser is tested
 * where the Mac app reads it (`apps/desktop/test/unit/release-notes.test.ts`).
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generated, kotlinFile, kotlinLiteral, kotlinString } from '../src/node/kotlin-source';
import {
  NOTE_KIND_LABELS,
  NOTE_KINDS,
  NOTE_PLATFORM_LABELS,
  NOTE_PLATFORMS,
  NOTES_SCHEMA,
  parseReleaseNoteEntry,
} from '../src/release-notes';

const KOTLIN = fileURLToPath(
  new URL(
    '../../../apps/android/app/src/main/java/app/penmoss/updates/ReleaseNotesCore.kt',
    import.meta.url,
  ),
);

const INDENT = '    ';

function kotlin(): string {
  const kinds = NOTE_KINDS.map(
    (kind) =>
      `${INDENT}${INDENT}${kotlinString(kind)} to ${kotlinString(NOTE_KIND_LABELS[kind])},\n`,
  ).join('');
  return kotlinFile({
    pkg: 'app.penmoss.updates',
    writer: { package: '@penmoss/core', test: 'test/release-notes.test.ts' },
    about: ['Release notes as core keeps them (PEN-227): `packages/core/src/release-notes.ts`.'],
    declarations: [
      [
        'internal object ReleaseNotesCore {',
        `${INDENT}/** The \`release-notes.json\` schema this app reads; a newer file shows a link instead. */`,
        `${INDENT}const val SCHEMA = ${NOTES_SCHEMA}`,
        '',
        `${INDENT}/** The kinds of note, in the order the notes list them, with their words. */`,
        `${INDENT}val KINDS: List<Pair<String, String>> = listOf(\n${kinds}${INDENT})`,
        '',
        `${INDENT}/** The platforms a note can be about alone. */`,
        `${INDENT}val PLATFORMS: List<String> = ${kotlinLiteral([...NOTE_PLATFORMS], INDENT)}`,
        '}',
      ].join('\n'),
    ],
  });
}

describe('release notes’ schema', () => {
  it('lists the kinds and platforms with their words', () => {
    expect(NOTE_KINDS.map((kind) => NOTE_KIND_LABELS[kind])).toEqual(['New', 'Improved', 'Fixed']);
    expect(NOTE_PLATFORMS.map((p) => NOTE_PLATFORM_LABELS[p])).toEqual([
      'Mac',
      'Android',
      'Extension',
    ]);
  });

  it('reads a stored note, and refuses another kind or platform', () => {
    const note = { build: 12, pr: 3, kind: 'fixed', platform: 'android', text: 'X.' };
    expect(parseReleaseNoteEntry(note)).toEqual(note);
    const extNote = { build: 12, pr: 4, kind: 'new', platform: 'extension', text: 'Clip.' };
    expect(parseReleaseNoteEntry(extNote)).toEqual(extNote);
    expect(parseReleaseNoteEntry({ ...note, platform: undefined })).toEqual({
      ...note,
      platform: null,
    });
    expect(parseReleaseNoteEntry({ ...note, kind: 'changed' })).toBeNull();
    expect(parseReleaseNoteEntry({ ...note, platform: 'ios' })).toBeNull();
    expect(parseReleaseNoteEntry({ ...note, build: -1 })).toBeNull();
  });

  it('is ReleaseNotesCore.kt on Android, written again after a change', () => {
    expect(generated(KOTLIN, kotlin())).toBe(kotlin());
  });
});
