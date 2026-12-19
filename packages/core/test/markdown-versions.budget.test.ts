import { describe, it } from 'vitest';
import { budget } from '../../../scripts/budget.mjs';
import { parseMarkdown } from '../src/markdown/parse';
import { serializeMarkdown } from '../src/markdown/serialize';
import { forgetEscapedText } from '../src/markdown/text-escaping';
import { fixtureLinks, fixtures } from './support/fixtures';

// A wall-clock budget (A1244): `task budgets` runs it, never `task check`. History writes every
// version of a note as Markdown to say what each changed (A1786): versions a line apart, so most
// of their text was escaped before. Written with what was escaped kept, a version takes
// less than it takes from cold, on any machine; and 40 versions of a 50 KB note stay
// within a loose bound.
const context = { links: fixtureLinks };
const VERSIONS = 40;

function largeNote(minChars: number): string {
  const bodies = fixtures
    .map(({ expected }) => expected.replace(/^---\n[\s\S]*?\n---\n\n?/, ''))
    .filter((body) => body.trim());
  const parts: string[] = [];
  for (let index = 0, chars = 0; chars < minChars; index++) {
    const body = bodies[index % bodies.length]!;
    parts.push(body);
    chars += body.length;
  }
  return parts.join('\n');
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

describe('a long note written version after version', () => {
  it('writes each version from what the one before escaped', () => {
    const base = largeNote(50_000);
    const versions = Array.from({ length: VERSIONS }, (_, i) =>
      parseMarkdown(
        `${base}\n\nVersion ${i} adds a line with *some* [text](https://example.com).\n`,
        context,
      ),
    );
    serializeMarkdown(versions[0]!, context); // warm up the code, not the cache

    const cold = versions.map((tree) => {
      forgetEscapedText();
      const start = performance.now();
      serializeMarkdown(tree, context);
      return performance.now() - start;
    });
    forgetEscapedText();
    const warm = versions.map((tree) => {
      const start = performance.now();
      serializeMarkdown(tree, context);
      return performance.now() - start;
    });

    const coldMedian = budget(
      `core: Markdown of ${VERSIONS} versions, cold, a version`,
      median(cold),
      null,
    );
    // Kept is the point: at least 15% under cold.
    budget(
      `core: Markdown of ${VERSIONS} versions, kept, a version`,
      median(warm),
      coldMedian * 0.85,
    );
    budget(
      `core: Markdown of ${VERSIONS} versions, kept, all`,
      warm.reduce((sum, ms) => sum + ms, 0),
      1500,
    );
  }, 120_000);
});

// A notebook's first sync writes thousands of notes whose text was never escaped, so the cache
// fills and turns over all the time. A note then costs what it costs from an empty cache: dropping
// one entry at a time from a full Map made every miss skip the holes at its front (PEN-298).
describe('many notes of new text written one after another', () => {
  it('cost what each costs from an empty cache', () => {
    const NOTES = 400;
    const notes = Array.from({ length: NOTES }, (_, n) =>
      parseMarkdown(
        Array.from(
          { length: 100 },
          (_, p) =>
            `Note ${n} paragraph ${p} has *some* words, a [link](https://example.com/${p}).`,
        ).join('\n\n'),
        context,
      ),
    );
    serializeMarkdown(notes[0]!, context); // warm up the code, not the cache

    const empty = notes.map((tree) => {
      forgetEscapedText();
      const start = performance.now();
      serializeMarkdown(tree, context);
      return performance.now() - start;
    });
    forgetEscapedText();
    const turning = notes.map((tree) => {
      const start = performance.now();
      serializeMarkdown(tree, context);
      return performance.now() - start;
    });
    // Only the notes written once the cache was full.
    const full = turning.slice(NOTES / 2);

    const emptyCache = budget(
      'core: Markdown of new text, empty cache, median',
      median(empty),
      null,
    );
    // A full cache costs under half as much again as an empty one.
    budget('core: Markdown of new text, full cache, median', median(full), emptyCache * 1.5);
  }, 120_000);
});
