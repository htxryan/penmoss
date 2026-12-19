// A wall-clock budget (A1244): `task budgets` runs it, never `task check`. What `queryBase` gives
// is bases.test.ts's; this holds B15's budget for Android, whose engine page runs this same call:
// a base over 5,000 notes within 1 s on the Pixel at the median. The Pixel's WebView runs the
// engine about four times slower than a CI core (A1772), so here the median keeps under 250 ms.
import { emptyBase } from '@penmoss/core/bases';
import { setView, readBase } from '@penmoss/model/base';
import { setProperty } from '@penmoss/model/properties';
import { describe, expect, it } from 'vitest';
import { budget } from '../../../scripts/budget.mjs';
import { LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

const STATUSES = ['To Read', 'Reading', 'Finished', 'Abandoned'];
const GENRES = ['Fiction', 'Climate', 'Nature', 'History', 'Poetry'];
const median = (samples: number[]) =>
  [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;

describe('a base over 5,000 notes on the engine page (B15)', () => {
  it('answers queryBase within a quarter of the Pixel’s second at the median', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Pixel', { create: true });
    const notebook = new LocalNotebook(clone.ops, nb.clock);
    const reading = clone.ops.createFolder({ name: 'Reading', parentId: null });
    const archive = clone.ops.createFolder({ name: 'Archive', parentId: null });
    for (let i = 0; i < 5000; i += 1) {
      const id = clone.ops.createNote({
        title: `Book ${i}`,
        markdown: `About book ${i} #books`,
        folderId: i % 2 ? reading : archive,
      });
      const doc = clone.engine.replica.note(id)!;
      setProperty(doc, 'status', STATUSES[i % 4]!);
      setProperty(doc, 'rating', i % 6);
      setProperty(doc, 'pages', 100 + (i % 500));
      setProperty(doc, 'genres', [GENRES[i % 5]!, GENRES[(i + 2) % 5]!]);
      setProperty(doc, 'finished', `2026-${String((i % 12) + 1).padStart(2, '0')}-15`);
      setProperty(doc, 'owned', i % 2 === 0);
    }
    const id = clone.ops.createNote({
      title: 'Books',
      kind: 'base',
      folderId: reading,
      base: {
        ...emptyBase('v1', {
          and: ['file.inFolder("Reading")', { not: ['status == "Abandoned"'] }],
        }),
        formulas: {
          recommend: 'if(rating >= 4, "Recommend", "")',
          ppp: '(pages / max(rating, 1)).round(1)',
          age: 'file.ctime.relative()',
        },
      },
    });
    const doc = clone.engine.replica.note(id)!;
    setView(doc, {
      ...readBase(doc).views[0]!,
      filters: { or: ['rating >= 2', 'genres.contains("Poetry")'] },
      order: ['file.name', 'status', 'rating', 'formula.recommend', 'formula.ppp', 'formula.age'],
      sort: [
        { property: 'rating', direction: 'DESC' },
        { property: 'formula.ppp', direction: 'ASC' },
      ],
      groupBy: { property: 'status', direction: 'ASC' },
      summaries: { rating: 'Average', pages: 'Sum' },
    });
    const samples: number[] = [];
    for (let run = 0; run < 9; run += 1) {
      const started = performance.now();
      const result = notebook.queryBase({ id, limit: 100 });
      samples.push(performance.now() - started);
      expect(result.total).toBeGreaterThan(500);
    }
    budget('git-notebook: queryBase over 5,000 notes, median', median(samples), 250);
  }, 300_000);
});
