import * as Y from '@y/y';
import { describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '@penmoss/core';
import { docToDelta } from '@y/prosemirror';
import { writeBase } from '@penmoss/model/base';
import { setItemExt, writeItemAttachment, writeItemText } from '@penmoss/model/item';
import { initNote, NOTE_META, setTitle } from '@penmoss/model/note';
import { PAGE_DATA_FILE, setPageKv } from '@penmoss/model/page-data';
import { NOTE_ROOT } from '@penmoss/model/replica';
import {
  attachmentNameOf,
  CHANGED_AT_PREFIX,
  changedAtOf,
  renderDocEntry,
  renderSet,
  UNSUPPORTED_RENDER,
} from '../src/render';
import type { Named } from '../src/names';

const HASH = 'a'.repeat(64);
const ATTACH = `attachments/${HASH}.png`;

function emptyNamed(entries: ReadonlyArray<readonly [string, string, string]>): Named {
  const names = new Map(entries.map(([id, name, title]) => [id, { base: name, name, title }]));
  const paths = new Map(entries.map(([id, name]) => [id, name]));
  return { folders: new Map(), dirs: new Map(), names, paths };
}

describe('render helpers (changedAtOf, renderDocEntry, attachmentNameOf, renderSet)', () => {
  it('changedAtOf returns max numeric changedAt/* timestamp and ignores unrelated or non-numeric keys', () => {
    const doc = new Y.Doc();
    initNote(doc, { id: 'n1', created: '2026-12-21T12:00:00Z', kind: 'note' }, 'One');
    doc.transact(() => {
      const meta = doc.get(NOTE_META);
      meta.setAttr('other/key', 999999);
      meta.setAttr(`${CHANGED_AT_PREFIX}w1`, 'not-a-number');
      meta.setAttr(`${CHANGED_AT_PREFIX}w2`, 200);
      meta.setAttr(`${CHANGED_AT_PREFIX}w3`, 500);
      meta.setAttr(`${CHANGED_AT_PREFIX}w4`, 300);
    });
    expect(changedAtOf(doc)).toBe(500);
    expect(UNSUPPORTED_RENDER).toContain('newer Penmoss');
  });

  it('attachmentNameOf returns the basename after the last slash', () => {
    expect(attachmentNameOf(ATTACH)).toBe(`${HASH}.png`);
    expect(attachmentNameOf('plain.png')).toBe('plain.png');
  });

  it('renderDocEntry strips notebook root for assetPrefix, renders bases, items, and unsupported notes', () => {
    const named: Named = {
      folders: new Map(),
      dirs: new Map(),
      names: new Map([
        ['n1', { base: 'One', name: 'One', title: 'One' }],
        ['n2', { base: 'Two', name: 'Two', title: 'Two' }],
      ]),
      paths: new Map([['n1', 'sub/folder/One.md']]),
    };

    const noteDoc = new Y.Doc();
    initNote(noteDoc, { id: 'n1', created: '2026-12-21T12:00:00Z', kind: 'note' }, 'One');
    setTitle(noteDoc, 'One');
    noteDoc.transact(() => {
      noteDoc.get(NOTE_META).setAttr(`${CHANGED_AT_PREFIX}w1`, 250);
      noteDoc
        .get(NOTE_ROOT)
        .applyDelta(docToDelta(parseMarkdown(`![pic](${ATTACH})\n\n[[Two]]`).doc));
    });
    const renderedNote = renderDocEntry(noteDoc, 'n1', 'sub/folder/One.md', named, 'sub/');
    expect(renderedNote.kind).toBe('note');
    if (renderedNote.kind === 'note') {
      // With root 'sub/', path relative to notebook is 'folder/One.md' -> one '../' prefix, not '../../'.
      expect(renderedNote.markdown).toContain(`(../${ATTACH})`);
      expect(renderedNote.markdown).not.toContain(`(../../${ATTACH})`);
    }

    // Base document
    const baseDoc = new Y.Doc();
    initNote(baseDoc, { id: 'b1', created: '2026-12-21T12:00:00Z', kind: 'base' }, 'All');
    writeBase(baseDoc, {
      formulas: {},
      properties: {},
      summaries: {},
      views: [{ id: 'v1', type: 'table', name: 'All' }],
    });
    const renderedBase = renderDocEntry(baseDoc, 'b1', 'All.base', named, '');
    expect(renderedBase.kind).toBe('note');
    if (renderedBase.kind === 'note') expect(renderedBase.markdown).toContain('views:');

    // Unsupported note (unknown future node kind)
    const futureDoc = new Y.Doc();
    initNote(futureDoc, { id: 'u1', created: '2026-12-21T12:00:00Z', kind: 'note' }, 'Future');
    futureDoc.transact(() => {
      const node = new Y.Node('futureBlock');
      futureDoc.get(NOTE_ROOT).insert(0, [node]);
    });
    expect(renderDocEntry(futureDoc, 'u1', 'Future.md', named, '')).toEqual({
      kind: 'unsupported',
    });

    // Plugin item with text, attachment, and page-data (serialized data replaces raw file and sorts)
    const itemDoc = new Y.Doc();
    initNote(
      itemDoc,
      { id: 'p1', created: '2026-12-21T12:00:00Z', kind: 'app.penmoss.pages/page' },
      'My',
    );
    setItemExt(itemDoc, 'page');
    writeItemText(itemDoc, 'z.txt', 'hello');
    writeItemText(itemDoc, PAGE_DATA_FILE, 'stale-raw');
    writeItemAttachment(itemDoc, 'assets/logo.png', ATTACH);
    setPageKv(itemDoc, 'count', 1);
    const renderedItem = renderDocEntry(itemDoc, 'p1', 'My.page', named, '');
    expect(renderedItem.kind).toBe('item');
    if (renderedItem.kind === 'item') {
      expect(renderedItem.files.map((f) => f.rel)).toEqual([
        'assets/logo.png',
        PAGE_DATA_FILE,
        'z.txt',
      ]);
      const dataFile = renderedItem.files.find((f) => f.rel === PAGE_DATA_FILE);
      expect(dataFile && 'text' in dataFile && dataFile.text).toContain('"count"');
      expect(dataFile && 'text' in dataFile && dataFile.text).not.toBe('stale-raw');
      expect(renderedItem.files[0]).toEqual({ rel: 'assets/logo.png', attachment: ATTACH });
    }
  });

  it('renderSet includes moved, touched, gone-target linkers, and changed-target linkers without extra lookups', () => {
    // 1. No changes and matching headPath -> empty set, linksOf never called.
    const stableNamed = emptyNamed([
      ['a', 'A.md', 'A'],
      ['b', 'B.md', 'B'],
    ]);
    const headStable = new Map([
      ['a', 'A.md'],
      ['b', 'B.md'],
    ]);
    const spyStable = vi.fn(() => ['b']);
    expect(
      renderSet({
        named: stableNamed,
        linksOf: spyStable,
        changed: [],
        headPath: headStable,
      }),
    ).toEqual(new Set());
    expect(spyStable).not.toHaveBeenCalled();

    // 2. Moved note + gone note + changed note trigger linkers, while already-in-set notes skip linksOf.
    const named = emptyNamed([
      ['moved', 'Sub/Moved.md', 'Moved'],
      ['edited', 'Edited.md', 'Edited'],
      ['linksMoved', 'LinksMoved.md', 'LinksMoved'],
      ['linksGone', 'LinksGone.md', 'LinksGone'],
      ['linksEdited', 'LinksEdited.md', 'LinksEdited'],
      ['untouched', 'Untouched.md', 'Untouched'],
    ]);
    const headPath = new Map([
      ['moved', 'Moved.md'],
      ['edited', 'Edited.md'],
      ['gone', 'Gone.md'],
      ['linksMoved', 'LinksMoved.md'],
      ['linksGone', 'LinksGone.md'],
      ['linksEdited', 'LinksEdited.md'],
      ['untouched', 'Untouched.md'],
    ]);
    const links: Record<string, string[]> = {
      moved: ['untouched'],
      edited: ['untouched'],
      linksMoved: ['moved'],
      linksGone: ['gone'],
      linksEdited: ['edited'],
      untouched: [],
    };
    const seenLookups: string[] = [];
    const result = renderSet({
      named,
      linksOf: (id) => {
        seenLookups.push(id);
        return links[id];
      },
      changed: ['edited', 'trashedChanged'],
      headPath,
      touched: new Set(['untouched']),
    });
    expect(result).toEqual(
      new Set([
        'edited',
        'trashedChanged',
        'untouched',
        'moved',
        'linksMoved',
        'linksGone',
        'linksEdited',
      ]),
    );
    // Notes already in `set` ('moved', 'edited', 'untouched') must not be queried for outgoing links.
    expect(seenLookups).not.toContain('moved');
    expect(seenLookups).not.toContain('edited');
    expect(seenLookups).not.toContain('untouched');
  });
});
