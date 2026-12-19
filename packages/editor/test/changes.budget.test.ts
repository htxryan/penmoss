// A wall-clock budget (A1244): `task budgets` runs it, never
// `task check`. What changedRanges covers is a unit test (changes.test.ts).
import { schema } from '@penmoss/core/schema';
import { EditorState } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { budget } from '../../../scripts/budget.mjs';
import { changedRanges } from '../src/extensions/changes';

describe('changedRanges', () => {
  it('stays linear in the number of steps', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('start')]),
      schema.node('paragraph', null, [schema.text('end')]),
    ]);
    const tr = EditorState.create({ doc }).tr;
    for (let i = 0; i < 20_000; i += 1) tr.insertText('x', 3 + i);
    const started = performance.now();
    const ranges = changedRanges([tr]);
    budget('editor: changed ranges over many steps', performance.now() - started, 250);
    expect(ranges.some(([a, b]) => a <= 3 && 20_003 <= b)).toBe(true);
  });
});
