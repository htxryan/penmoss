/**
 * Threads on a plugin item's files (PEN-297 T8): on lines of a file, or on an element of the
 * page it renders. Their anchors follow edits around and inside them; a rewrite of the whole file
 * finds them again by their quote; a deleted passage orphans them, keeping the quote; an element
 * found only by its selector stays placed. The panel lists them after the item's whole threads,
 * by file and line, and names each place.
 */
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  createNoteThread,
  isNoteThread,
  createThread,
  itemAnchor,
  itemPlaceLabel,
  orderThreads,
  readThread,
  readThreads,
  resolveItemPlace,
  wholeLines,
} from '../src/comments';
import { deliveryPayload, viewThread, viewThreads } from '../src/comments/delivery';
import { initNote } from '../src/note';
import { itemFileNode, renameItemFile, setItemExt, writeItemText } from '../src/item';

const AUTHOR = { id: 'device:this-device', kind: 'device', label: 'You' } as const;
const APP = 'const days = 5;\nconst city = "Austin";\nfetchForecast(city, days);\ndraw();\n';
const HTML = '<main>\n  <h1>Rain This Week</h1>\n  <ul id="days"></ul>\n</main>\n';

function page(): Y.Doc {
  const doc = new Y.Doc();
  initNote(
    doc,
    { id: '01PAGE', created: '2026-12-09T09:00:00+00:00', kind: 'app.penmoss.pages/page' },
    'Rain Board',
  );
  setItemExt(doc, 'page');
  writeItemText(doc, 'app.js', APP);
  writeItemText(doc, 'index.html', HTML);
  return doc;
}

/** A thread on lines 2–3 of app.js, as the viewer's Comment makes it. */
function onLines(doc: Y.Doc, id = 't-lines') {
  const lines = wholeLines(APP, APP.indexOf('const city'), APP.indexOf('days);') + 3);
  createThread(doc, {
    id,
    anchor: itemAnchor(doc, 'app.js', lines.from, lines.to),
    quote: APP.slice(lines.from, lines.to),
    scope: 'item',
    place: { file: 'app.js' },
    author: AUTHOR,
    at: 2,
    comment: { id: `${id}-c`, body: 'Ask for seven days?' },
  });
  return lines;
}

const now = (doc: Y.Doc, id: string) => resolveItemPlace(doc, readThread(doc, id)!);

describe('threads on an item’s files', () => {
  it('keep their file and lines, and read back as made', () => {
    const doc = page();
    const lines = onLines(doc);
    expect(lines).toEqual({ from: APP.indexOf('const city'), to: APP.indexOf('\ndraw') });
    const thread = readThread(doc, 't-lines')!;
    expect(thread).toMatchObject({ scope: 'item', place: { file: 'app.js' } });
    expect(thread.quote).toBe('const city = "Austin";\nfetchForecast(city, days);');
    // Its offsets are the quote's, exactly.
    const at = now(doc, 't-lines') as { from: number; to: number };
    expect(APP.slice(at.from, at.to)).toBe(thread.quote);
    expect(now(doc, 't-lines')).toMatchObject({
      lost: false,
      fromLine: 2,
      toLine: 3,
      refound: false,
    });
    expect(itemPlaceLabel(thread.place!, now(doc, 't-lines'))).toBe('app.js, lines 2–3');
  });

  it('follow edits before and inside them', () => {
    const doc = page();
    onLines(doc);
    const node = itemFileNode(doc, 'app.js')!;
    node.insert(0, '// Weather\n// for Austin\n');
    expect(now(doc, 't-lines')).toMatchObject({ fromLine: 4, toLine: 5 });
    // Typed inside: still the same lines, now longer.
    const at = node.toString().indexOf('"Austin"');
    node.insert(at, 'TX ');
    expect(now(doc, 't-lines')).toMatchObject({ lost: false, fromLine: 4, toLine: 5 });
    // A one-line thread says "line".
    createThread(doc, {
      id: 't-one',
      anchor: itemAnchor(doc, 'app.js', 0, 10),
      quote: '// Weather',
      scope: 'item',
      place: { file: 'app.js' },
      author: AUTHOR,
      at: 3,
      comment: { id: 'c', body: 'Drop this.' },
    });
    expect(itemPlaceLabel({ file: 'app.js' }, now(doc, 't-one'))).toBe('app.js, line 1');
    // Its lines deleted where they are: its ends meet, so it is lost.
    const text = node.toString();
    const start = text.indexOf('const city');
    node.delete(start, text.indexOf('\ndraw') - start);
    expect(now(doc, 't-lines')).toEqual({ lost: true, file: 'app.js' });
  });

  it('are found again by their quote after a rename, and orphaned once it is gone', () => {
    const doc = page();
    onLines(doc);
    // A rename copies the text: the positions are gone, the quote isn't.
    renameItemFile(doc, 'app.js', 'main.js');
    expect(now(doc, 't-lines')).toEqual({ lost: true, file: 'app.js' });
    renameItemFile(doc, 'main.js', 'app.js');
    expect(now(doc, 't-lines')).toMatchObject({
      lost: false,
      fromLine: 2,
      toLine: 3,
      refound: true,
    });
    // Deleted: orphaned, its quote kept for the panel.
    // Every line of it deleted where it is (as the editor does), the rest kept.
    const node = itemFileNode(doc, 'app.js')!;
    node.delete(0, node.length);
    node.insert(0, 'draw();\n');
    expect(now(doc, 't-lines')).toEqual({ lost: true, file: 'app.js' });
    const [placed] = orderThreads(doc, readThreads(doc));
    expect(placed!.anchor.orphaned).toBe(true);
    expect(placed!.thread.quote).toContain('Austin');
  });

  it('on an element keep its selector and text, placed even where its source isn’t', () => {
    const doc = page();
    const tag = '<h1>';
    const at = HTML.indexOf(tag);
    createThread(doc, {
      id: 't-el',
      anchor: itemAnchor(doc, 'index.html', at, at + tag.length),
      quote: tag,
      scope: 'item',
      place: { file: 'index.html', element: { selector: 'main > h1', text: 'Rain This Week' } },
      author: AUTHOR,
      at: 4,
      comment: { id: 'c1', body: 'Make it bigger.' },
    });
    // Made by the page's script: no source, only its selector and text.
    createThread(doc, {
      id: 't-made',
      anchor: null,
      quote: '',
      scope: 'item',
      place: {
        file: 'index.html',
        element: { selector: '#days > li:nth-of-type(1)', text: 'Mon' },
      },
      author: AUTHOR,
      at: 5,
      comment: { id: 'c2', body: 'Show the date too.' },
    });
    const el = readThread(doc, 't-el')!;
    expect(itemPlaceLabel(el.place!, now(doc, 't-el'))).toBe('Element: “Rain This Week”');
    expect(now(doc, 't-el')).toMatchObject({ lost: false, fromLine: 2 });
    const placed = orderThreads(doc, readThreads(doc));
    expect(placed.find((each) => each.thread.id === 't-made')!.anchor.orphaned).toBe(false);
    // On its element, never on the page as a whole.
    expect(isNoteThread(readThread(doc, 't-made')!)).toBe(false);
  });

  it('list after the item’s whole threads, by file and line', () => {
    const doc = page();
    onLines(doc, 't-b');
    createThread(doc, {
      id: 't-a',
      anchor: itemAnchor(doc, 'app.js', 0, 15),
      quote: 'const days = 5;',
      scope: 'item',
      place: { file: 'app.js' },
      author: AUTHOR,
      at: 9,
      comment: { id: 'c', body: 'Seven?' },
    });
    createNoteThread(doc, {
      id: 't-whole',
      author: AUTHOR,
      at: 10,
      comment: { id: 'w', body: 'Nice.' },
    });
    expect(orderThreads(doc, readThreads(doc)).map((each) => each.thread.id)).toEqual([
      't-whole',
      't-a',
      't-b',
    ]);
  });

  it('refuse an anchor outside the file', () => {
    const doc = page();
    expect(itemAnchor(doc, 'app.js', 5, 5)).toBeNull();
    expect(itemAnchor(doc, 'app.js', 0, APP.length + 1)).toBeNull();
    expect(itemAnchor(doc, 'nope.js', 0, 1)).toBeNull();
  });

  it('tell an agent the file, its lines now and the element, and say so when sent', () => {
    const doc = page();
    onLines(doc);
    const at = HTML.indexOf('<h1>');
    createThread(doc, {
      id: 't-el',
      anchor: itemAnchor(doc, 'index.html', at, at + 4),
      quote: '<h1>',
      scope: 'item',
      place: { file: 'index.html', element: { selector: 'main > h1', text: 'Rain This Week' } },
      author: AUTHOR,
      at: 4,
      comment: { id: 'c1', body: 'Make it bigger.' },
    });
    itemFileNode(doc, 'app.js')!.insert(0, '// Weather\n');
    expect(viewThread(doc, 't-lines')).toMatchObject({
      item: {
        file: 'app.js',
        label: 'app.js, lines 3–4',
        lines: { from: 3, to: 4 },
        element: null,
      },
      place: {
        found: 'anchor',
        text: 'const city = "Austin";\nfetchForecast(city, days);',
        matches: true,
      },
    });
    expect(viewThreads(doc).map((each) => each.item?.label)).toEqual([
      'app.js, lines 3–4',
      'Element: “Rain This Week”',
    ]);
    const lines = readThread(doc, 't-lines')!;
    expect(deliveryPayload('01PAGE', 'Rain Board', lines, lines.comments[0]!, doc).content).toBe(
      'You commented on “Rain Board”.\n\nOn app.js, lines 3–4:\n> const city = "Austin";\n> fetchForecast(city, days);\n\nComment:\nAsk for seven days?',
    );
    const el = readThread(doc, 't-el')!;
    expect(deliveryPayload('01PAGE', 'Rain Board', el, el.comments[0]!, doc).content).toBe(
      'You commented on “Rain Board”.\n\nOn the element “Rain This Week” (main > h1) in index.html.\n\nComment:\nMake it bigger.',
    );
  });
});
