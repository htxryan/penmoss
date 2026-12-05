import { describe, expect, it } from 'vitest';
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

    console.log(
      `Markdown of ${VERSIONS} versions: cold ${median(cold).toFixed(1)} ms, kept ${median(warm).toFixed(1)} ms a version`,
    );
    expect(median(warm)).toBeLessThan(median(cold) * 0.85);
    expect(warm.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(1500);
  }, 120_000);
});
