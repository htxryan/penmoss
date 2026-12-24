/**
 * Find and Replace on the phone's editor page (PEN-360, ED18): the find bar's messages search the
 * note with the editor's find, as the Mac and the web do, or its read-only Markdown source, and
 * each change is answered with `found`. Fold All and Unfold All come through `format` (PEN-361).
 */
import { NOTE_ROOT } from '@penmoss/model/replica';
import { initNote } from '@penmoss/model/note';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import type { JSONContent } from '@tiptap/core';
import * as Y from '@y/y';
import { toBase64 } from 'lib0/buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorHost } from '../src/host';
import type { FromEditor, ToEditor } from '../src/protocol';

const NOTE = '01JD2Z7Q8R4T6Y8W0E2R4T6YB1';

const hosts: EditorHost[] = [];
afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
  document.body.replaceChildren();
});

const text = (value: string): JSONContent => ({ type: 'text', text: value });
const paragraph = (value: string): JSONContent => ({ type: 'paragraph', content: [text(value)] });
const message = (body: Record<string, unknown>): ToEditor =>
  ({ v: 1, noteId: NOTE, ...body }) as unknown as ToEditor;
const find = (
  query: string,
  options: Partial<Record<'matchCase' | 'wholeWord' | 'regex', boolean>> = {},
) => message({ type: 'find', query, matchCase: false, wholeWord: false, regex: false, ...options });

/** A note open on the page with `content` as its body. */
function opened(content: JSONContent[], editable = true) {
  const root = document.createElement('main');
  const title = document.createElement('textarea');
  const body = document.createElement('div');
  const unsupported = document.createElement('pre');
  root.append(title, body, unsupported);
  document.body.append(root);
  const sent: FromEditor[] = [];
  const host = new EditorHost({ root, title, body, unsupported }, (each) => sent.push(each));
  hosts.push(host);
  const server = createYjs14Replica();
  initNote(server.doc, { id: NOTE, created: '2026-12-17T10:00:00-06:00', kind: 'note' }, 'Find');
  server.doc.transact(() => {
    server.doc.get(NOTE_ROOT).push([new Y.Node('paragraph')]);
  });
  host.handle({
    v: 1,
    type: 'open',
    noteId: NOTE,
    synced: [{ id: '1', update: toBase64(server.encodeStateAsUpdate()) }],
    pending: [],
    editable,
  });
  const { editor } = host.editor!;
  editor.commands.setContent({ type: 'doc', content });
  return { host, sent, root, editor };
}

/** What the page last said find has. */
function found(sent: FromEditor[]) {
  const all = sent.filter((each) => each.type === 'found');
  return all.at(-1);
}

describe('Find and Replace on the phone (PEN-360, ED18)', () => {
  it('finds with the options, steps through the matches and says so each time', () => {
    const { host, sent, root } = opened([
      paragraph('Plant the tomato in May.'),
      paragraph('Tomato likes sun; tomatoes later.'),
    ]);
    host.handle(find('tomato'));
    expect(found(sent)).toEqual({
      v: 1,
      type: 'found',
      noteId: NOTE,
      pattern: 'pattern',
      count: 3,
      replaceable: 3,
      current: 0,
      editable: true,
    });
    expect(root.querySelectorAll('.pm-find-match')).toHaveLength(3);
    host.handle(message({ type: 'findStep', forward: false }));
    expect(found(sent)).toMatchObject({ count: 3, current: 2 });
    host.handle(message({ type: 'findStep', forward: true }));
    expect(found(sent)).toMatchObject({ current: 0 });
    host.handle(find('tomato', { matchCase: true, wholeWord: true }));
    expect(found(sent)).toMatchObject({ count: 1 });
    host.handle(find('(', { regex: true }));
    expect(found(sent)).toMatchObject({ pattern: 'invalid', count: 0, current: -1 });
    host.handle(find(''));
    expect(found(sent)).toMatchObject({ pattern: 'empty', count: 0 });
  });

  it('replaces the current match, then every one in one undo step', () => {
    const { host, sent, editor } = opened([paragraph('one fish, two fish, red fish')]);
    host.handle(find('fish'));
    host.handle(message({ type: 'findReplace', replacement: 'cat', all: false }));
    expect(editor.getText()).toBe('one cat, two fish, red fish');
    expect(found(sent)).toMatchObject({ count: 2 });
    host.handle(find('(\\w+) fish', { regex: true }));
    host.handle(message({ type: 'findReplace', replacement: '$1 cod', all: true }));
    expect(editor.getText()).toBe('one cat, two cod, red cod');
    expect(found(sent)).toMatchObject({ count: 0, current: -1 });
    host.handle(message({ type: 'format', command: 'undo' }));
    expect(editor.getText()).toBe('one cat, two fish, red fish');
  });

  it('says how many matches Replace can change, those in a link left out (A2044)', () => {
    const { host, sent, editor } = opened([
      {
        type: 'paragraph',
        content: [
          text('See '),
          { type: 'wikilink', attrs: { target: 'Garden Plan', alias: null } },
          text(' for the garden.'),
        ],
      },
    ]);
    host.handle(find('garden'));
    expect(found(sent)).toMatchObject({ count: 2, replaceable: 1 });
    host.handle(message({ type: 'findReplace', replacement: 'plot', all: true }));
    expect(editor.getText()).toContain('for the plot.');
    expect(found(sent)).toMatchObject({ count: 1, replaceable: 0 });
  });

  it('follows edits while it searches, and clears the matches when the bar closes', () => {
    const { host, sent, root, editor } = opened([paragraph('a cat')]);
    host.handle(find('cat'));
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' and a cat');
    expect(found(sent)).toMatchObject({ count: 2 });
    host.handle(message({ type: 'findClose' }));
    expect(root.querySelectorAll('.pm-find-match')).toHaveLength(0);
  });

  it('cannot replace in a note that cannot be edited', () => {
    const { host, sent, editor } = opened([paragraph('a cat')], false);
    host.handle(find('cat'));
    expect(found(sent)).toMatchObject({ count: 1, editable: false });
    host.handle(message({ type: 'findReplace', replacement: 'dog', all: true }));
    expect(editor.getText()).toBe('a cat');
  });

  it('searches the Markdown source while it shows, without replacing in it', async () => {
    const { host, sent, root, editor } = opened([paragraph('one fish, two fish')]);
    host.handle(message({ type: 'source', on: true }));
    await vi.waitFor(() =>
      expect(root.querySelector('.note-source pre')!.textContent).toContain('two fish'),
    );
    host.handle(find('fish'));
    expect(found(sent)).toMatchObject({ count: 2, current: 0, editable: false });
    host.handle(message({ type: 'findReplace', replacement: 'cat', all: true }));
    expect(editor.getText()).toBe('one fish, two fish');
    // Back to the note: the next search is the note's.
    host.handle(message({ type: 'source', on: false }));
    host.handle(find('fish'));
    expect(found(sent)).toMatchObject({ count: 2, editable: true });
  });

  it('folds and unfolds every heading from the ⋮ menu (PEN-361)', () => {
    const { host, root } = opened([
      { type: 'heading', attrs: { level: 2 }, content: [text('Plan')] },
      paragraph('water the beds'),
    ]);
    host.handle(message({ type: 'format', command: 'foldAll' }));
    expect(root.querySelectorAll('.pm-fold-hidden')).toHaveLength(1);
    host.handle(message({ type: 'format', command: 'unfoldAll' }));
    expect(root.querySelectorAll('.pm-fold-hidden')).toHaveLength(0);
  });
});
