/**
 * Templates and Note Composer on the phone's editor page (PEN-363, PEN-373): a template put in
 * at the caret or into a new note, Extract to New Note…, and the Links tab's Outgoing Links with
 * Link and Create, as the Mac does them.
 */
import { NOTE_ROOT } from '@penmoss/model/replica';
import { initNote, readTitle } from '@penmoss/model/note';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import type { JSONContent } from '@tiptap/core';
import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorHost } from '../src/host';
import type { FromEditor, ToEditor } from '../src/protocol';

const NOTE = '01JD2Z7Q8R4T6Y8W0E2R4T6YB1';
const OTHER = '01JD2Z7Q8R4T6Y8W0E2R4T6YB2';

const hosts: EditorHost[] = [];
afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
  document.body.replaceChildren();
});

const text = (value: string): JSONContent => ({ type: 'text', text: value });
const paragraph = (value: string): JSONContent => ({ type: 'paragraph', content: [text(value)] });
const link = (target: string): JSONContent => ({
  type: 'wikilink',
  attrs: { noteId: null, target, heading: null, alias: null },
});
const message = (body: Record<string, unknown>): ToEditor =>
  ({ v: 1, noteId: NOTE, ...body }) as unknown as ToEditor;

/** A note open on the page with `content` as its body, titled `title`. */
function opened(content: JSONContent[], title = 'Plans') {
  const root = document.createElement('main');
  const field = document.createElement('textarea');
  const body = document.createElement('div');
  const unsupported = document.createElement('pre');
  root.append(field, body, unsupported);
  document.body.append(root);
  const sent: FromEditor[] = [];
  const host = new EditorHost({ root, title: field, body, unsupported }, (each) => sent.push(each));
  hosts.push(host);
  const server = createYjs14Replica();
  initNote(server.doc, { id: NOTE, created: '2026-12-17T10:00:00-06:00', kind: 'note' }, title);
  server.doc.transact(() => {
    server.doc.get(NOTE_ROOT).push([new Y.Node('paragraph')]);
  });
  host.handle({
    v: 1,
    type: 'open',
    noteId: NOTE,
    synced: [{ id: '1', update: toBase64(server.encodeStateAsUpdate()) }],
    pending: [],
    editable: true,
  });
  const { editor } = host.editor!;
  if (content.length > 0) editor.commands.setContent({ type: 'doc', content });
  return { host, sent, editor, field };
}

const ofType = <T extends FromEditor['type']>(sent: FromEditor[], type: T) =>
  sent.filter((each): each is Extract<FromEditor, { type: T }> => each.type === type);

const template = (markdown: string, title = 'Meeting') => ({
  title,
  markdown,
  tags: ['meeting'],
  properties: { status: 'draft' },
});

describe('templates on the phone (PEN-363)', () => {
  it('puts a template in at the caret, filled, with its tags and properties merged', async () => {
    const { host, editor } = opened([paragraph('Before')]);
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    host.handle(
      message({
        type: 'insertTemplate',
        template: template('## Agenda for {{title}}\n\n- one'),
        fresh: false,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.getText()).toContain('Agenda for Plans');
    expect(editor.getText()).toContain('one');
    expect(editor.getText()).toContain('Before');
  });

  it('fills a new note from the template, naming it from its title', async () => {
    const { host, editor, field } = opened([], '');
    host.handle(
      message({
        type: 'insertTemplate',
        template: template('## Notes\n\n{{title}}', 'Meeting {{date:YYYY}}'),
        fresh: true,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const year = String(new Date().getFullYear());
    expect(field.value).toContain(year);
    expect(editor.getText()).toContain('Notes');
  });
});

describe('Note Composer on the phone (PEN-373)', () => {
  it('says what Extract would take, then makes the note and leaves a link to it', () => {
    const { host, sent, editor } = opened([
      { type: 'heading', attrs: { level: 2 }, content: [text('Holiday ideas')] },
      paragraph('Go north.'),
      { type: 'heading', attrs: { level: 2 }, content: [text('Budget')] },
      paragraph('Small.'),
    ]);
    // The caret under a heading: its section.
    editor.commands.setTextSelection(3);
    host.handle(message({ type: 'extract' }));
    const asked = ofType(sent, 'extract').at(-1)!;
    expect(asked.title).toBe('Holiday ideas');
    host.handle(
      message({
        type: 'extractTo',
        request: asked.request,
        title: 'Holiday ideas',
        folderId: null,
        leave: 'link',
      }),
    );
    const extracted = ofType(sent, 'extracted')[0]!;
    expect(extracted.note.title).toBe('Holiday ideas');
    const copy = createYjs14Replica();
    Y.applyUpdate(copy.doc, fromBase64(extracted.note.update));
    expect(readTitle(copy.doc)).toBe('Holiday ideas');
    expect(editor.getText()).not.toContain('Go north.');
    expect(editor.getText()).toContain('Small.');
    expect(JSON.stringify(editor.getJSON())).toContain(extracted.note.id);
  });

  it('sends Outgoing Links and the notes named without a link, and links them on request', () => {
    const { host, sent, editor } = opened([
      {
        type: 'paragraph',
        content: [text('See '), link('Garden plan'), text(' and Budget later.')],
      },
    ]);
    host.handle({
      v: 1,
      type: 'directory',
      notes: [
        { id: OTHER, title: 'Budget' },
        { id: NOTE, title: 'Plans' },
      ],
    });
    host.handle(message({ type: 'outgoing' }));
    const outgoing = ofType(sent, 'outgoing').at(-1)!;
    expect(outgoing.links).toEqual([{ noteId: null, title: 'Garden plan' }]);
    expect(outgoing.mentions).toEqual([{ id: OTHER, title: 'Budget', count: 1 }]);
    host.handle(message({ type: 'linkMention', target: OTHER }));
    expect(JSON.stringify(editor.getJSON())).toContain(OTHER);
    expect(ofType(sent, 'notice').at(-1)?.message).toBe('Linked “Budget”');
  });

  it('makes the note a link names, points the links at it and opens it', () => {
    const { host, sent, editor } = opened([
      { type: 'paragraph', content: [text('See '), link('Garden plan'), text('.')] },
    ]);
    host.handle(message({ type: 'createLinked', title: 'Garden plan' }));
    const made = ofType(sent, 'newNote').at(-1)!;
    expect(made.note.title).toBe('Garden plan');
    expect(JSON.stringify(editor.getJSON())).toContain(made.note.id);
    expect(ofType(sent, 'openNote').at(-1)?.noteId).toBe(made.note.id);
  });
});
