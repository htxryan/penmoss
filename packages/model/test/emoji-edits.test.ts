/** One emoji for another shares half its code: an edit never keeps or cuts that half alone. */
import { parseMarkdown } from '@penmoss/core';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { setBody } from '../src/history';
import { readItemText, writeItemText } from '../src/item';
import { bodyDelta, bodyMarkdown } from '../src/markdown';
import { initNote, readTitle, setTitle } from '../src/note';

const noteOf = (markdown: string, title = 'T') => {
  const doc = new Y.Doc();
  initNote(
    doc,
    { id: '01JBNOTE000000000000000001', created: '2026-12-01T10:00:00Z', kind: 'note' },
    title,
  );
  setBody(doc, bodyDelta(parseMarkdown(markdown).doc));
  return doc;
};

/** The document as another device reads it, where half an emoji became U+FFFD. */
const elsewhere = (doc: Y.Doc) => {
  const next = new Y.Doc();
  Y.applyUpdate(next, Y.encodeStateAsUpdate(doc));
  return next;
};

describe('replacing an emoji', () => {
  it('in a title', () => {
    const doc = noteOf('x', '😀 Plan');
    // The same first half, then the same second half.
    for (const title of ['😁 Plan', '🀁 Plan']) {
      setTitle(doc, title);
      expect(readTitle(elsewhere(doc))).toBe(title);
    }
  });

  it("in a page's file", () => {
    const doc = new Y.Doc();
    writeItemText(doc, 'a.txt', 'one 😀 two');
    writeItemText(doc, 'a.txt', 'one 😁 two');
    expect(readItemText(elsewhere(doc), 'a.txt')).toBe('one 😁 two');
  });

  it.each([
    ['hi 😀 there', 'hi 😁 there'],
    ['😀', '😁'],
    ['a😀', 'a😁b'],
    ['👨‍👩‍👧 x', '👨‍👩‍👦 x'],
    ['𝐀𝐁', '𝐁𝐁'],
  ])('in a body: %s to %s', (before, after) => {
    const doc = noteOf(before);
    setBody(doc, bodyDelta(parseMarkdown(after).doc));
    expect(bodyMarkdown(elsewhere(doc)).trim()).toBe(after);
  });
});
