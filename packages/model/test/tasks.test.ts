import { parseMarkdown } from '@penmoss/core';
import { extractTasks } from '@penmoss/core/tasks';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { bodyDelta } from '../src/markdown';
import { initNote } from '../src/note';
import { recordFromDoc, toMeta } from '../src/records';
import { NOTE_ROOT } from '../src/replica';
import { toggleTaskInDoc } from '../src/tasks';
import { bodyJson } from '../src/yjs14';

function makeNote(markdown: string): Y.Doc {
  const doc = new Y.Doc();
  initNote(doc, { id: 'NOTE1', created: '2026-12-14T00:00:00Z', kind: 'note' }, 'Sprint');
  doc.transact(() => {
    doc.get(NOTE_ROOT).applyDelta(bodyDelta(parseMarkdown(markdown).doc));
  });
  return doc;
}

describe('toggleTaskInDoc', () => {
  it('toggles GFM taskItem and stacked checkbox line symbols in place', () => {
    const doc = makeNote(
      ['# Sprint', '', '- [ ] Ship tasks', '1. ☐ ★ Call bank', '- [x] Done'].join('\n'),
    );
    expect(extractTasks(bodyJson(doc))).toEqual([
      { index: 0, kind: 'taskItem', checked: false, text: 'Ship tasks', heading: 'Sprint' },
      { index: 1, kind: 'symbol', checked: false, text: '★ Call bank', heading: 'Sprint' },
      { index: 2, kind: 'taskItem', checked: true, text: 'Done', heading: 'Sprint' },
    ]);

    const first = toggleTaskInDoc(doc, { index: 0 });
    expect(first).toEqual({
      toggled: true,
      index: 0,
      checked: true,
      kind: 'taskItem',
      text: 'Ship tasks',
    });

    const second = toggleTaskInDoc(doc, { index: 1 });
    expect(second).toEqual({
      toggled: true,
      index: 1,
      checked: true,
      kind: 'symbol',
      text: '★ Call bank',
    });

    const third = toggleTaskInDoc(doc, { index: 2, checked: false });
    expect(third.toggled).toBe(true);
    expect(third.checked).toBe(false);

    expect(extractTasks(bodyJson(doc)).map((t) => [t.kind, t.checked, t.text])).toEqual([
      ['taskItem', true, 'Ship tasks'],
      ['symbol', true, '★ Call bank'],
      ['taskItem', false, 'Done'],
    ]);
  });

  it('recovers via expectedText if another task shifts the index', () => {
    const doc = makeNote('- [ ] First\n- [ ] Target task');
    const result = toggleTaskInDoc(doc, { index: 0, expectedText: 'Target task' });
    expect(result.toggled).toBe(true);
    expect(result.index).toBe(1);
    expect(extractTasks(bodyJson(doc)).map((t) => [t.text, t.checked])).toEqual([
      ['First', false],
      ['Target task', true],
    ]);
  });

  it('merges concurrently with edits elsewhere in the note without losing either', () => {
    const docA = makeNote('- [ ] Buy milk\n- [ ] Walk dog');
    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    // Replica A checks item 0; replica B checks item 1 concurrently.
    toggleTaskInDoc(docA, { index: 0, checked: true });
    toggleTaskInDoc(docB, { index: 1, checked: true });

    const upA = Y.encodeStateAsUpdate(docA);
    const upB = Y.encodeStateAsUpdate(docB);
    Y.applyUpdate(docA, upB);
    Y.applyUpdate(docB, upA);

    expect(extractTasks(bodyJson(docA)).map((t) => t.checked)).toEqual([true, true]);
    expect(extractTasks(bodyJson(docB)).map((t) => t.checked)).toEqual([true, true]);
  });

  it('caches extracted tasks on NoteRecord and NoteMeta', () => {
    const doc = makeNote('- [ ] Write docs\n- [x] Ship PR');
    const record = recordFromDoc('NOTE1', doc, { unsynced: false });
    expect(record.tasks).toEqual([
      { index: 0, kind: 'taskItem', checked: false, text: 'Write docs' },
      { index: 1, kind: 'taskItem', checked: true, text: 'Ship PR' },
    ]);
    expect(toMeta(record).tasks).toEqual(record.tasks);
  });
});
