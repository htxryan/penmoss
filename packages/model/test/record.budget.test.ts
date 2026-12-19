/**
 * Building a note's stored record on save (`recordFromDoc`): what every save on this device runs,
 * the Yjs update and state vector, the plain text, the links, tags, headings and properties, for a
 * 10,000-word note of 200 sections with a link, a tag and a task in each. Under 40 ms at the median
 * (CI's runner: 13 ms). A wall-clock budget (A1244): `task budgets` runs it, never `task check`;
 * record-values.test.ts covers what the record holds.
 */
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { budget, median } from '../../../scripts/budget.mjs';
import { appendMarkdown } from '../src/capture';
import { initNote } from '../src/note';
import { setProperty } from '../src/properties';
import { recordFromDoc } from '../src/records';

const section = (i: number) =>
  [
    `## Section ${i}`,
    `${'garden river morning window lantern harvest meadow copper '.repeat(5).trim()} [[Note ${i}]] #topic/${i % 12}`,
    `- [ ] Task ${i} for the week`,
  ].join('\n\n');

describe('the record a save builds', () => {
  it('builds a 10,000-word note’s record within budget', () => {
    const doc = new Y.Doc();
    initNote(
      doc,
      { id: '01MA0LONGNOTE0000000000001', created: '2026-12-19T00:00:00Z', kind: 'note' },
      'Long',
    );
    appendMarkdown(doc, Array.from({ length: 200 }, (_, i) => section(i)).join('\n\n'), true);
    setProperty(doc, 'status', 'Draft');
    setProperty(doc, 'rating', 4);

    const samples: number[] = [];
    let words = 0;
    for (let run = 0; run < 9; run += 1) {
      const started = performance.now();
      const record = recordFromDoc('01MA0LONGNOTE0000000000001', doc, {
        unsynced: true,
        updatedAt: run,
      });
      samples.push(performance.now() - started);
      words = record.text.split(/\s+/).filter(Boolean).length;
      expect(record.headings?.split('\n')).toHaveLength(200);
    }
    expect(words).toBeGreaterThan(9000);

    budget('model: record built on save, 10,000-word note, median', median(samples), 40);
  });
});
