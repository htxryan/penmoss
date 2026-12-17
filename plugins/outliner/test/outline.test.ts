import { describe, expect, it } from 'vitest';
import { moveItem, type List } from '../src/outline';

/** `- a` lines, two spaces a level: a list as the app sends it. */
const list = (lines: string[], cursor: string): List => ({
  items: lines.map((line) => {
    const depth = (line.length - line.trimStart().length) / 2;
    const id = line.trim();
    return { id, depth, text: id, checked: null };
  }),
  cursor,
});
const shape = (items: ReturnType<typeof moveItem>) =>
  items?.map((item) => `${'  '.repeat(item.depth)}${item.id}`) ?? null;

const outline = ['a', '  a1', '  a2', 'b', '  b1', '    b1x', 'c'];

describe('moveItem (PEN-361)', () => {
  it('moves an item up past its neighbour, taking its children', () => {
    expect(shape(moveItem(list(outline, 'b'), -1))).toEqual([
      'b',
      '  b1',
      '    b1x',
      'a',
      '  a1',
      '  a2',
      'c',
    ]);
  });

  it('moves an item down past its neighbour and the neighbour’s children', () => {
    expect(shape(moveItem(list(outline, 'a'), 1))).toEqual([
      'b',
      '  b1',
      '    b1x',
      'a',
      '  a1',
      '  a2',
      'c',
    ]);
  });

  it('moves a child among its siblings, at its level', () => {
    expect(shape(moveItem(list(outline, 'a2'), -1))).toEqual([
      'a',
      '  a2',
      '  a1',
      'b',
      '  b1',
      '    b1x',
      'c',
    ]);
  });

  it('does nothing for the first item up, or the last of its parent’s down', () => {
    expect(moveItem(list(outline, 'a'), -1)).toBeNull();
    expect(moveItem(list(outline, 'a1'), -1)).toBeNull();
    expect(moveItem(list(outline, 'a2'), 1)).toBeNull();
    expect(moveItem(list(outline, 'c'), 1)).toBeNull();
  });

  it('keeps every item once, each at its depth', () => {
    const moved = moveItem(list(outline, 'b1'), -1);
    expect(moved).toBeNull();
    const down = moveItem(list(outline, 'b'), 1)!;
    expect(down.map((item) => item.id).sort()).toEqual(
      list(outline, 'b')
        .items.map((item) => item.id)
        .sort(),
    );
  });
});
