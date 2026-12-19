/**
 * Page data writes (PEN-342): what a page's `penmoss.data` calls and the MCP's write_page_data
 * land on, on a page already holding 5,000 records of six fields. Each write checks the page's
 * quota over everything it holds, so a write's cost grows with the page. At the median, one
 * record added stays under 150 ms and one updated under 200 ms (CI's runner: 56 and 74 ms, about
 * three reads of the whole page each), a batch of 100 records under 200 ms (64), a filtered,
 * sorted page of 50 under 60 ms (19), and serialising the page's data under 75 ms (23). A
 * wall-clock budget (A1244): `task budgets` runs it, never `task check`; page-data.test.ts
 * covers what the writes do.
 */
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { budget, median } from '../../../scripts/budget.mjs';
import { setItemExt, writeItemText } from '../src/item';
import { initNote } from '../src/note';
import {
  addPageRecord,
  applyPageDataBatch,
  listPageRecords,
  serializePageData,
  updatePageRecord,
} from '../src/page-data';

const fields = (i: number) => ({
  title: `Task ${i}`,
  done: i % 3 === 0,
  points: i % 13,
  owner: ['Ryan', 'Claude', 'Sam'][i % 3],
  due: `2027-${String((i % 12) + 1).padStart(2, '0')}-15`,
  tags: ['home', 'work', 'garden'].slice(0, (i % 3) + 1),
});

function pageWith(records: number): Y.Doc {
  const doc = new Y.Doc();
  initNote(doc, {
    id: '01M9TESTPAGE00000000000001',
    kind: 'app.penmoss.pages/page',
    created: '2026-12-14T00:00:00.000Z',
  });
  setItemExt(doc, 'page');
  writeItemText(doc, 'index.html', '<h1>Tasks</h1>');
  for (let start = 0; start < records; start += 500) {
    applyPageDataBatch(doc, {
      collection: {
        name: 'tasks',
        add: Array.from({ length: 500 }, (_, i) => ({ id: `t${start + i}`, ...fields(start + i) })),
      },
    });
  }
  return doc;
}

describe('page data writes on a page of 5,000 records', () => {
  it('adds, updates, batches and serialises within budget', () => {
    const doc = pageWith(5000);
    expect(listPageRecords(doc, 'tasks')).toHaveLength(5000);

    const add: number[] = [];
    const update: number[] = [];
    for (let run = 0; run < 15; run += 1) {
      let started = performance.now();
      addPageRecord(doc, 'tasks', fields(9000 + run), { id: `n${run}` });
      add.push(performance.now() - started);
      started = performance.now();
      updatePageRecord(doc, 'tasks', `t${run * 300}`, { done: true, points: run });
      update.push(performance.now() - started);
    }

    const batch: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const started = performance.now();
      applyPageDataBatch(doc, {
        collection: {
          name: 'tasks',
          add: Array.from({ length: 100 }, (_, i) => ({
            id: `b${run}-${i}`,
            ...fields(run * 100 + i),
          })),
        },
      });
      batch.push(performance.now() - started);
    }

    const list: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const started = performance.now();
      const rows = listPageRecords(doc, 'tasks', {
        where: { done: false },
        sortBy: 'points',
        order: 'desc',
        limit: 50,
      });
      list.push(performance.now() - started);
      expect(rows).toHaveLength(50);
    }

    const serialise: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const started = performance.now();
      const json = serializePageData(doc);
      serialise.push(performance.now() - started);
      expect(json).toContain('"b4-99"');
    }

    budget('model: page data, add a record to 5,000, median', median(add), 150);
    budget('model: page data, update a record of 5,000, median', median(update), 200);
    budget('model: page data, batch of 100 records, median', median(batch), 200);
    budget('model: page data, list 50 of 5,500 filtered and sorted, median', median(list), 60);
    budget('model: page data, serialise 5,500 records, median', median(serialise), 75);
  }, 300_000);
});
