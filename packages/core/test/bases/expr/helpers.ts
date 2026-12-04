/** Shared notes and helpers for the expression tests (PEN-265). */
import { expect } from 'vitest';
import {
  type BaseFile,
  type EvalContext,
  type Evaluated,
  type Value,
  evaluateText,
} from '../../../src/bases/expr';

/** 3 December 2026, 09:30 local time: what `now()` says in these tests. */
export const NOW = new Date(2026, 11, 3, 9, 30, 0).getTime();

export const local = (y: number, m: number, d: number, h = 0, mi = 0, s = 0) =>
  new Date(y, m - 1, d, h, mi, s).getTime();

export function note(over: Partial<BaseFile> = {}): BaseFile {
  return {
    id: 'n1',
    name: 'Dune.md',
    path: 'Reading/Sci-Fi/Dune.md',
    folder: 'Reading/Sci-Fi',
    ext: 'md',
    size: 1234,
    ctime: local(2026, 1, 15, 8, 0),
    mtime: local(2026, 11, 30, 18, 45),
    tags: ['books', 'books/sci-fi', 'favourite'],
    links: ['People/Frank Herbert.md', 'Reading/Children of Dune.md', 'Unwritten'],
    embeds: ['covers/dune.jpg'],
    backlinks: ['Journal/2026-11-30.md'],
    properties: {
      status: 'Reading',
      rating: 4.5,
      pages: 412,
      finished: false,
      started: '2026-11-01',
      author: '[[Frank Herbert]]',
      site: 'https://example.com/dune',
      genres: ['Fiction', 'Climate'],
      series: { name: 'Dune Chronicles', book: 1 },
      empty: null,
      'image-property': 'covers/dune.jpg',
    },
    propertyTypes: { started: 'date' },
    ...over,
  };
}

export const herbert = note({
  id: 'n2',
  name: 'Frank Herbert.md',
  path: 'People/Frank Herbert.md',
  folder: 'People',
  tags: ['people'],
  links: ['Reading/Sci-Fi/Dune.md'],
  properties: { born: 1920 },
  propertyTypes: {},
});

const FILES = [note(), herbert];

function resolve(target: string): BaseFile | null {
  const key = target.replace(/\.md$/i, '').toLowerCase();
  return (
    FILES.find(
      (f) =>
        f.path.replace(/\.md$/i, '').toLowerCase() === key ||
        f.name.replace(/\.md$/i, '').toLowerCase() === key,
    ) ?? null
  );
}

export function context(over: Partial<EvalContext> = {}): EvalContext {
  return { file: note(), this: herbert, now: NOW, resolve, ...over };
}

export function run(text: string, over: Partial<EvalContext> = {}): Evaluated {
  return evaluateText(text, context(over));
}

/** The value an expression gives, failing the test on a problem. */
export function ev(text: string, over: Partial<EvalContext> = {}): Value {
  const result = run(text, over);
  if (!result.ok) throw new Error(`${text}: ${result.error.message}`);
  return result.value;
}

/** The problem an expression gives, and the text it points at. */
export function problem(text: string, over: Partial<EvalContext> = {}) {
  const result = run(text, over);
  expect(result.ok, `${text} should fail`).toBe(false);
  if (result.ok) throw new Error('unreachable');
  return { message: result.error.message, at: text.slice(result.error.start, result.error.end) };
}
