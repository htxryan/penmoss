import { parseMarkdown } from '@penmoss/core';
import { taskDue } from '@penmoss/core/task-due';
import { extractTasks } from '@penmoss/core/tasks';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { childNodes } from '../src/delta';
import { bodyDelta, bodyMarkdown } from '../src/markdown';
import { initNote } from '../src/note';
import { recordFromDoc, toMeta } from '../src/records';
import { NOTE_ROOT } from '../src/replica';
import { setTaskDueInDoc, toggleTaskInDoc } from '../src/tasks';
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

  it('ticks a task with a link in it, whose words the list gives', () => {
    const doc = makeNote(
      '- [ ] First\n- [ ] Call [[Harbour Museum|the museum]] today\n\n☐ See [[Plan]]',
    );
    for (const task of extractTasks(bodyJson(doc)).slice(1)) {
      expect(
        toggleTaskInDoc(doc, { index: task.index, checked: true, expectedText: task.text }).toggled,
      ).toBe(true);
    }
    expect(extractTasks(bodyJson(doc)).map((t) => t.checked)).toEqual([false, true, true]);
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

describe('setTaskDueInDoc (PEN-434)', () => {
  const texts = (doc: Y.Doc) => extractTasks(bodyJson(doc)).map((task) => task.text);
  const fork = (doc: Y.Doc) => {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    return copy;
  };
  const merge = (a: Y.Doc, b: Y.Doc) => {
    const [fromA, fromB] = [Y.encodeStateAsUpdate(a), Y.encodeStateAsUpdate(b)];
    Y.applyUpdate(a, fromB);
    Y.applyUpdate(b, fromA);
  };

  it('sets, changes and removes the date of a checklist item and a checkbox symbol', () => {
    const doc = makeNote('- [ ] Ship tasks\n- [ ] Rest\n\n1. ☐ ★ Call **the** [[Bank]]');
    expect(setTaskDueInDoc(doc, { index: 0, due: '2026-12-24' })).toEqual({
      changed: true,
      index: 0,
      kind: 'taskItem',
      checked: false,
      text: 'Ship tasks 📅 2026-12-24',
      due: '2026-12-24',
      previous: null,
    });
    setTaskDueInDoc(doc, { index: 2, due: '2026-12-25' });
    expect(texts(doc)).toEqual([
      'Ship tasks 📅 2026-12-24',
      'Rest',
      '★ Call the Bank 📅 2026-12-25',
    ]);
    expect(setTaskDueInDoc(doc, { index: 2, due: '2026-12-31' })).toMatchObject({
      previous: '2026-12-25',
      text: '★ Call the Bank 📅 2026-12-31',
    });
    expect(setTaskDueInDoc(doc, { index: 2, due: '2026-12-31' }).changed).toBe(false);
    setTaskDueInDoc(doc, { index: 0, due: null });
    setTaskDueInDoc(doc, { index: 2, due: null });
    expect(texts(doc)).toEqual(['Ship tasks', 'Rest', '★ Call the Bank']);
  });

  it('leaves marks as they are: a new date has none, a changed one keeps its own', () => {
    const doc = makeNote(
      '- [ ] **Ship**\n- [ ] **Rest 📅 2026-12-01**\n- [ ] Read `📅 2026-12-01`',
    );
    for (const index of [0, 1, 2]) setTaskDueInDoc(doc, { index, due: '2026-12-24' });
    expect(bodyMarkdown(doc)).toBe(
      '- [ ] **Ship** 📅 2026-12-24\n- [ ] **Rest 📅 2026-12-24**\n- [ ] Read `📅 2026-12-01` 📅 2026-12-24\n',
    );
  });

  it('finds a task that moved by its text, and changes nothing when none matches', () => {
    const doc = makeNote('- [ ] First\n- [ ] Target');
    expect(
      setTaskDueInDoc(doc, { index: 0, due: '2026-12-24', expectedText: 'Target' }).index,
    ).toBe(1);
    const missed = setTaskDueInDoc(doc, { index: 5, due: '2026-12-24' });
    expect(missed).toMatchObject({ changed: false, previous: null });
    expect(missed.kind).toBeUndefined();
    expect(texts(doc)).toEqual(['First', 'Target 📅 2026-12-24']);
  });

  it('keeps words typed in the same line on another device', () => {
    const a = makeNote('- [ ] Order seeds 📅 2026-12-01');
    const b = fork(a);
    setTaskDueInDoc(a, { index: 0, due: '2026-12-24' });
    const line = childNodes(childNodes(childNodes(b.get(NOTE_ROOT))[0]!)[0]!)[0]!;
    line.insert('Order '.length, 'potato ');
    merge(a, b);
    expect(texts(a)).toEqual(['Order potato seeds 📅 2026-12-24']);
    expect(texts(b)).toEqual(texts(a));
  });

  it('has one date after two devices set it at once, and one again after the next change', () => {
    for (const start of ['- [ ] Order seeds', '- [ ] Order seeds 📅 2026-12-01']) {
      const a = makeNote(start);
      const b = fork(a);
      setTaskDueInDoc(a, { index: 0, due: '2026-12-24' });
      setTaskDueInDoc(b, { index: 0, due: '2026-12-25' });
      merge(a, b);
      expect(texts(a)).toEqual(texts(b));
      expect(['2026-12-24', '2026-12-25']).toContain(taskDue({ text: texts(a)[0]! }));
      setTaskDueInDoc(a, { index: 0, due: null });
      expect(texts(a)).toEqual(['Order seeds']);
    }
  });
});
