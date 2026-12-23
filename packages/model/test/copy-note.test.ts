/** What a note's copy takes, and what one that moved to another notebook keeps. */
import { parseMarkdown } from '@penmoss/core';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { setBody } from '../src/history';
import { bodyDelta, bodyMarkdown } from '../src/markdown';
import { initNote, readIdentity, readKey } from '../src/note';
import {
  addComment,
  anchorForQuote,
  createNoteThread,
  createThread,
  locateThreads,
  readThreads,
  setThreadStatus,
  setThreadTarget,
} from '../src/comments';
import { descriptionAuthor, readDescription, setHandDescription } from '../src/description';
import { copyNote, noteAttachmentPaths } from '../src/records';

const sha = (c: string) => c.repeat(64);
const CREATED = '2026-12-01T10:00:00Z';

function noteOf(markdown: string, key?: string) {
  const doc = new Y.Doc();
  initNote(
    doc,
    { id: '01JBNOTE000000000000000001', created: CREATED, kind: 'note', ...(key ? { key } : {}) },
    'T',
  );
  setBody(doc, bodyDelta(parseMarkdown(markdown).doc));
  return doc;
}
const docOf = (state: Uint8Array) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return doc;
};

describe("a note's files", () => {
  it('are every one it shows or links, a picture that is a link too', () => {
    const doc = noteOf(
      [
        `[![Drawing](attachments/${sha('a')}.svg)](attachments/${sha('b')}.excalidraw)`,
        `[**bold** x](attachments/${sha('c')}.pdf)`,
        `[plain](attachments/${sha('d')}.pdf)`,
      ].join('\n\n'),
    );
    const state = Y.encodeStateAsUpdate(doc);
    expect(noteAttachmentPaths(state).sort()).toEqual([
      `attachments/${sha('a')}.svg`,
      `attachments/${sha('b')}.excalidraw`,
      `attachments/${sha('c')}.pdf`,
      `attachments/${sha('d')}.pdf`,
    ]);
    expect(bodyMarkdown(docOf(copyNote(state, { title: 'C' }).update))).toBe(bodyMarkdown(doc));
  });
});

describe('a copy', () => {
  const source = () => {
    const doc = noteOf('Words', 'PEN-7');
    setHandDescription(doc, 'What it is about');
    return doc;
  };

  it('is made now, without the key, and keeps the description', () => {
    const doc = source();
    const copy = docOf(copyNote(Y.encodeStateAsUpdate(doc), { title: 'T' }).update);
    expect(readKey(copy)).toBeNull();
    expect(readIdentity(copy).created).not.toBe(CREATED);
    expect(readDescription(copy)).toBe('What it is about');
    expect(descriptionAuthor(copy)).toBe('hand');
  });

  it('that moved keeps when it was made, and its key unless one there has it', () => {
    const state = Y.encodeStateAsUpdate(source());
    const moved = (keepKey: boolean) =>
      docOf(copyNote(state, { title: 'T', moved: { keepKey: () => keepKey } }).update);
    expect(readKey(moved(true))).toBe('PEN-7');
    expect(readIdentity(moved(true)).created).toBe(CREATED);
    expect(readKey(moved(false))).toBeNull();
    expect(readIdentity(moved(false)).created).toBe(CREATED);
  });
});

describe("a note's comments", () => {
  const me = { id: 'mac', kind: 'device', label: 'Mac' } as const;
  const source = () => {
    const doc = noteOf('First words here\n\n- one [[Plan]]\n- two\n\nGone');
    const on = (id: string, quote: string) => {
      const match = anchorForQuote(doc, quote);
      if ('error' in match) throw new Error(quote);
      const comment = { id: `${id}-1`, body: `About ${quote}` };
      createThread(doc, { id, anchor: match.anchor, quote, author: me, at: 5, comment });
    };
    on('words', 'words');
    on('two', 'two');
    on('gone', 'Gone');
    createNoteThread(doc, { id: 'all', author: me, at: 6, comment: { id: 'all-1', body: 'Hm' } });
    addComment(doc, 'words', { id: 'words-2', author: me, body: 'And', at: 7 });
    setThreadTarget(doc, 'words', { writer: 'agent', session: 's', label: 'Claude' });
    setThreadStatus(doc, 'two', 'resolved', me, 8);
    setBody(doc, bodyDelta(parseMarkdown('First words here\n\n- one [[Plan]]\n- two\n').doc));
    return doc;
  };
  const places = (doc: Y.Doc) => {
    const threads = readThreads(doc);
    const at = locateThreads(doc, threads);
    return Object.fromEntries(threads.map(({ id }, i) => [id, [at[i]!.found, at[i]!.text]]));
  };

  it('go with a note that moved, each on its passage, and are sent to nobody there', () => {
    const doc = source();
    const state = Y.encodeStateAsUpdate(doc);
    const copy = docOf(copyNote(state, { title: 'T', moved: { keepKey: () => true } }).update);
    const kept = (from: Y.Doc) =>
      readThreads(from)
        .map((thread) => ({ ...thread, anchor: null, target: null }))
        .sort((a, b) => a.id.localeCompare(b.id));
    expect(kept(copy)).toEqual(kept(doc));
    expect(places(copy)).toEqual(places(doc));
    expect(places(copy)).toMatchObject({ words: ['anchor', 'words'], two: ['anchor', 'two'] });
    expect(readThreads(copy).every((thread) => !thread.target)).toBe(true);
  });

  it('stay with the original of a copy', () => {
    const copy = docOf(copyNote(Y.encodeStateAsUpdate(source()), { title: 'T' }).update);
    expect(readThreads(copy)).toEqual([]);
  });
});
