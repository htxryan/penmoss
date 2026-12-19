// A wall-clock budget (A1244): `task budgets` runs it, never `task check`. What `describe` gives is
// notebook.test.ts's; this holds what Android's first sync spends on it (PEN-299): the engine page
// describes every note once for the phone's search index, and it wrote each note's Markdown that
// nobody read, half its time (381 ms for these 2,000 on a Mac, 198 ms without). Held against
// writing the same notes' Markdown in the same run, so a slower runner moves both: describing
// costs under 85% of that (about 67% now), which it could not while it wrote the Markdown as well
// (about 107%).
import { readNoteState, renderNote } from '@penmoss/model/markdown';
import { describe, expect, it } from 'vitest';
import { budget } from '../../../scripts/budget.mjs';
import { LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

const median = (samples: number[]) =>
  [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;

const body = (i: number) =>
  [
    `## Section ${i}`,
    `Some *text* for note ${i}, with a [[Note ${i + 1}]] link and \`code\`.`,
    `- [ ] A task ${i}`,
    `- An item with **bold** and a #tag-${i % 20}`,
    `> A quote about ${i}`,
    `More text: the quick brown fox jumps over the lazy dog ${i} times.`,
  ].join('\n\n');

describe('describing every note of a notebook for search (PEN-299)', () => {
  it('describes 2,000 notes in well under the time writing their Markdown takes, at the median', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Pixel', { create: true });
    const folder = clone.ops.createFolder({ name: 'Notes', parentId: null });
    const ids: string[] = [];
    for (let i = 0; i < 2000; i += 1) {
      ids.push(clone.ops.createNote({ title: `Note ${i}`, markdown: body(i), folderId: folder }));
    }
    const described: number[] = [];
    const written: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      // A notebook of its own each run: nothing described before.
      const notebook = new LocalNotebook(clone.ops, nb.clock);
      let started = performance.now();
      for (const id of ids) expect(notebook.describe(id)?.text).toContain('quick brown fox');
      described.push(performance.now() - started);
      started = performance.now();
      for (const id of ids) {
        const doc = clone.engine.replica.note(id)!;
        expect(renderNote(readNoteState(doc), id, 0).markdown).toContain('quick brown fox');
      }
      written.push(performance.now() - started);
    }
    const writing = budget(
      'git-notebook: write 2,000 notes’ Markdown, median',
      median(written),
      null,
    );
    budget('git-notebook: describe 2,000 notes, median', median(described), writing * 0.85);
  }, 300_000);
});
