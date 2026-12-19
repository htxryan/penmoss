// A wall-clock budget (A1244): `task budgets` runs it, never `task check`. What the engine works
// out is query.test.ts's; this holds B15's budget: a base over 5,000 notes shows its first view
// within 300 ms on the Mac at the median, filters and formulas included.
import { describe, expect, it } from 'vitest';
import { budget } from '../../../../scripts/budget.mjs';
import type { BaseDefinition } from '../../src/bases/definition';
import { type BaseNote, baseFilesOf, queryBase } from '../../src/bases';

const STATUSES = ['To Read', 'Reading', 'Finished', 'Abandoned'];
const GENRES = ['Fiction', 'Climate', 'Nature', 'History', 'Poetry'];
const day = 86_400_000;

/** 5,000 notes, ten properties each, half of them in the base's folder. */
function notebook(count = 5000): BaseNote[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `n${i}`,
    title: `Book ${i}`,
    folderPath: i % 2 ? 'Reading' : `Archive/${i % 7}`,
    createdAt: Date.UTC(2025, 0, 1) + i * day,
    updatedAt: Date.UTC(2026, 0, 1) + i * 3_600_000,
    size: 1000 + i,
    tags: i % 3 ? ['books'] : ['books', 'books/favourite'],
    links: [],
    properties: {
      status: STATUSES[i % 4]!,
      rating: i % 6,
      pages: 100 + (i % 500),
      author: `[[Author ${i % 50}]]`,
      genres: [GENRES[i % 5]!, GENRES[(i + 2) % 5]!],
      finished: `2026-${String((i % 12) + 1).padStart(2, '0')}-15`,
      owned: i % 2 === 0,
      series: `Series ${i % 40}`,
      year: 1900 + (i % 120),
      note: `A note about book ${i}`,
    },
    propertyTypes: { finished: 'date' },
  }));
}

const BUDGET_BASE: BaseDefinition = {
  filters: {
    and: ['file.inFolder("Reading")', 'file.hasTag("books")', { not: ['status == "Abandoned"'] }],
  },
  formulas: {
    recommend: 'if(rating >= 4, "Recommend", "")',
    ppp: '(pages / max(rating, 1)).round(1)',
    age: 'file.ctime.relative()',
    genre_list: 'genres.join(", ")',
  },
  properties: {},
  summaries: {},
  views: [
    {
      id: 'v1',
      type: 'table',
      name: 'All Books',
      filters: { or: ['rating >= 2', 'genres.contains("Poetry")'] },
      order: [
        'file.name',
        'status',
        'rating',
        'author',
        'formula.recommend',
        'formula.ppp',
        'formula.age',
        'formula.genre_list',
      ],
      sort: [
        { property: 'rating', direction: 'DESC' },
        { property: 'formula.ppp', direction: 'ASC' },
      ],
      groupBy: { property: 'status', direction: 'ASC' },
      summaries: { rating: 'Average', pages: 'Sum', finished: 'Latest' },
    },
  ],
};

const median = (samples: number[]) =>
  [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;

describe('a base over 5,000 notes (B15)', () => {
  it('shows its first view within 300 ms at the median, filters and formulas included', () => {
    const notes = notebook();
    const samples: number[] = [];
    for (let run = 0; run < 11; run += 1) {
      const started = performance.now();
      const result = queryBase({
        base: BUDGET_BASE,
        files: baseFilesOf(notes),
        now: Date.UTC(2026, 11, 3),
      })!;
      samples.push(performance.now() - started);
      expect(result.total).toBeGreaterThan(500);
    }
    budget('core: a base’s first view, median', median(samples), 300);
  });
});
