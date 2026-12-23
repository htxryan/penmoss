/**
 * `[[` completion as the editor asks for it (`NoteDirectory.search`, T16): over 5,000 notes, a
 * fifth of them keyed (`PEN-n`), each keystroke of `[[meeting r` answers its eight suggestions in
 * under 8 ms at the median, half a frame; the first, which folds every title once, in under 20 ms
 * at the median of nine directories (a single one, on code not yet compiled, took from 9 to 21 ms on
 * CI's runners).
 * core's fuzzy budget holds the matcher alone; this holds what the app adds around it (keys first,
 * bases left out, the note itself left out). A wall-clock budget (A1244): `task budgets` runs it,
 * never `task check`; links.test.ts covers what it suggests.
 */
import { describe, expect, it } from 'vitest';
import { budget, median } from '../../../../scripts/budget.mjs';
import { NoteDirectory } from '../../src/notes/directory';
import type { NoteListEntry } from '../../src/notes/list';
import type { Notes } from '../../src/notes/service';

const WORDS = ['Meeting', 'Garden', 'Plan', 'Weekly', 'Review', 'Café', 'Notes', 'Budget', 'Trip'];
const entries: NoteListEntry[] = Array.from({ length: 5000 }, (_, i) => ({
  id: `n${i}`,
  title: `${WORDS[i % 9]} ${WORDS[(i * 7 + 4) % 9]} ${i} ${WORDS[(i * 5 + 2) % 9]}`,
  excerpt: '',
  updatedAt: i,
  unsynced: false,
  tags: [],
  ...(i % 5 === 0 ? { key: `PEN-${i / 5}` } : {}),
  ...(i % 97 === 0 ? { kind: 'base' as const } : {}),
}));

describe('[[ completion over 5,000 notes', () => {
  it('answers each keystroke within half a frame', () => {
    const open = () =>
      new NoteDirectory(
        {
          notes: { list: () => entries } as unknown as Notes,
          folderOf: (id) => (Number(id.slice(1)) % 3 ? 'f1' : null),
          folderName: () => 'Projects',
          register: () => {},
          navigate: () => {},
        },
        'n1',
      );

    let started = 0;
    const firsts = Array.from({ length: 9 }, () => {
      const fresh = open();
      started = performance.now();
      fresh.search('m', 8);
      return performance.now() - started;
    });
    const directory = open();
    directory.search('m', 8);

    const keystrokes: number[] = [];
    for (const query of [
      'me',
      'mee',
      'meet',
      'meeti',
      'meetin',
      'meeting',
      'meeting ',
      'meeting r',
    ]) {
      started = performance.now();
      const found = directory.search(query, 8);
      keystrokes.push(performance.now() - started);
      expect(found.length).toBeGreaterThan(0);
    }
    expect(directory.search('PEN-1', 8)[0]?.key).toBe('PEN-1');

    budget('web: [[ completion over 5,000 notes, first keystroke, median', median(firsts), 20);
    budget('web: [[ completion over 5,000 notes, per keystroke, median', median(keystrokes), 8);
  });
});
