/**
 * Word search through the local notes API (`LocalSearch`, what `penmoss search`, the MCP's
 * search_notes and Android's engine page answer from) over 5,000 notes of about 120 words each.
 * The first search builds the word index (under 1.5 s; CI's runner took 0.57 s); a search after
 * that, with one note changed since, refreshes that note alone and answers in under 10 ms at the
 * median (CI: 3 ms). A wall-clock budget
 * (A1244): `task budgets` runs it, never `task check`; local-search.test.ts covers what it finds.
 */
import { describe, expect, it } from 'vitest';
import { budget, median } from '../../../scripts/budget.mjs';
import { LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

const WORDS = [
  'garden',
  'river',
  'lantern',
  'harvest',
  'meadow',
  'copper',
  'thistle',
  'orchard',
  'granite',
  'willow',
  'ember',
  'saffron',
  'harbour',
  'quarry',
  'bramble',
  'falcon',
  'juniper',
  'marble',
  'nettle',
  'pebble',
  'cobalt',
  'heather',
  'kestrel',
  'linden',
  'mossy',
  'oaken',
  'pine',
  'quince',
  'rowan',
  'sorrel',
  'tansy',
  'umber',
  'violet',
  'wren',
  'yarrow',
  'zephyr',
];
// One rare word per hundred notes, so a search has a short list to rank as well as a long one.
const text = (i: number) => {
  const words: string[] = [];
  for (let w = 0; w < 120; w += 1) words.push(WORDS[(i * 7 + w * 13) % WORDS.length]!);
  if (i % 100 === 0) words.push(`rare${i / 100}`);
  return words.join(' ');
};

describe('word search over 5,000 notes', () => {
  it('builds its index once, then answers each search quickly', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Mac', { create: true });
    const notebook = new LocalNotebook(clone.ops, nb.clock);
    const ids: string[] = [];
    for (let i = 0; i < 5000; i += 1) {
      ids.push(clone.ops.createNote({ title: `Note ${i}`, markdown: text(i), folderId: null }));
    }

    let started = performance.now();
    const first = await notebook.search({ q: 'garden river', mode: 'full-text', limit: 20 });
    const build = performance.now() - started;
    expect(first.results.length).toBeGreaterThan(0);

    const samples: number[] = [];
    for (let run = 0; run < 9; run += 1) {
      notebook.edit(ids[run]!, { op: 'append', markdown: `fresh${run} kestrel` }, null);
      started = performance.now();
      const answer = await notebook.search({
        q: run % 2 ? `kestrel fresh${run}` : `fresh${run}`,
        mode: 'full-text',
        limit: 20,
      });
      samples.push(performance.now() - started);
      expect(answer.results.map((hit) => hit.id)).toContain(ids[run]);
    }

    budget('git-notebook: word search over 5,000 notes, index build', build, 1500);
    budget('git-notebook: word search over 5,000 notes, median', median(samples), 10);
  }, 300_000);
});
