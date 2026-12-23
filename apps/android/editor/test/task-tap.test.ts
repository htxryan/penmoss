/** Ticking a checklist's box in a note no one is typing in (PEN-431). */
import { pmnodeToDelta } from '@y/prosemirror';
import { setBody } from '@penmoss/model/history';
import { initNote } from '@penmoss/model/note';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { parseMarkdown } from '@penmoss/core';
import { toBase64 } from 'lib0/buffer';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorHost } from '../src/host';

const NOTE = '01JD2Z7Q8R4T6Y8W0E2R4T6YB1';
let host: EditorHost | null = null;

afterEach(() => {
  host?.close();
  host = null;
  document.body.replaceChildren();
});

function openChecklist() {
  const root = document.createElement('main');
  const title = document.createElement('textarea');
  const body = document.createElement('div');
  const unsupported = document.createElement('pre');
  root.append(title, body, unsupported);
  document.body.append(root);
  host = new EditorHost({ root, title, body, unsupported }, () => undefined);
  const replica = createYjs14Replica();
  initNote(
    replica.doc,
    { id: NOTE, created: '2026-12-23T10:00:00-06:00', kind: 'note' },
    'Errands',
  );
  setBody(replica.doc, pmnodeToDelta(parseMarkdown('- [ ] Buy coffee\n- [ ] Post it').doc));
  host.start();
  host.handle({
    v: 1,
    type: 'open',
    noteId: NOTE,
    synced: [{ id: 's0', update: toBase64(replica.encodeStateAsUpdate()) }],
    pending: [],
    editable: true,
  });
  const text = body.querySelector<HTMLElement>('.ProseMirror')!;
  const boxes = () => [...body.querySelectorAll<HTMLInputElement>("input[type='checkbox']")];
  const tap = (at: number) => {
    const label = boxes()[at]!.closest('label')!;
    label.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    label.click();
  };
  const ticked = () =>
    [...body.querySelectorAll<HTMLElement>('li[data-checked]')].map((li) => li.dataset['checked']);
  return { text, tap, ticked };
}

describe('a tap on a checklist box', () => {
  it('ticks it without putting the cursor in the note', () => {
    const { text, tap, ticked } = openChecklist();
    tap(1);
    expect(ticked()).toEqual(['false', 'true']);
    expect(document.activeElement).not.toBe(text);
    tap(1);
    expect(ticked()).toEqual(['false', 'false']);
  });

  it('keeps the cursor in a note being typed in', () => {
    const { text, tap, ticked } = openChecklist();
    text.focus();
    tap(0);
    expect(ticked()).toEqual(['true', 'false']);
    expect(document.activeElement).toBe(text);
  });
});
