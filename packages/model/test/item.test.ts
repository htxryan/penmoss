import { describe, expect, it } from 'vitest';
import * as Y from '@y/y';
import {
  copyItemFiles,
  deleteItemFile,
  isItem,
  isPluginKind,
  ItemFileError,
  itemExt,
  itemSearchText,
  MAX_ITEM_FILES,
  pluginOfKind,
  readItemFiles,
  readItemText,
  renameItemFile,
  setItemExt,
  validItemExt,
  validItemPath,
  writeItemAttachment,
  writeItemText,
} from '../src/item';
import { initNote, readIdentity } from '../src/note';
import { fillRecord, recordFromDoc } from '../src/records';
import { versionMarkdown } from '../src/markdown';
import { restoreContent } from '../src/history';
import { revertChange } from '../src/revert';

const PIC = `attachments/${'a'.repeat(64)}.png`;

function page(title = 'Dashboard'): Y.Doc {
  const doc = new Y.Doc();
  initNote(
    doc,
    { id: '01JB7Q3V6M8K2T9RZ4XN5C1HPD', created: '2026-12-08', kind: 'app.penmoss.pages/page' },
    title,
  );
  setItemExt(doc, 'page');
  return doc;
}

describe('plug-in kinds', () => {
  it('reads `<plugin>/<kind>` and nothing looser', () => {
    expect(isPluginKind('app.penmoss.pages/page')).toBe(true);
    expect(isPluginKind('excalidraw/drawing')).toBe(true);
    for (const bad of [
      'note',
      'base',
      'a/b/c',
      '/page',
      'Pages/page',
      'a/Page',
      'a..b/c',
      `a/${'x'.repeat(130)}`,
    ]) {
      expect(isPluginKind(bad), bad).toBe(false);
    }
    expect(pluginOfKind('app.penmoss.pages/page')).toBe('app.penmoss.pages');
  });

  it('keeps an item’s kind on its identity, and its extension', () => {
    const doc = page();
    expect(readIdentity(doc).kind).toBe('app.penmoss.pages/page');
    expect(isItem(doc)).toBe(true);
    expect(itemExt(doc)).toBe('page');
    expect(validItemExt('md')).toBe(false);
    expect(validItemExt('Page')).toBe(false);
    expect(() => setItemExt(doc, 'base')).toThrow();
  });
});

describe('an item’s files', () => {
  it('refuses paths that hide, climb or break a file system', () => {
    for (const good of ['index.html', 'assets/app.js', 'a b/c-d_e.f'])
      expect(validItemPath(good), good).toBe(true);
    for (const bad of [
      '',
      '.git/config',
      'a/../b',
      'a//b',
      '/abs',
      'a\\b',
      'x:y',
      'a/.env',
      'q?',
    ]) {
      expect(validItemPath(bad), bad).toBe(false);
    }
    expect(() => writeItemText(page(), '../x', 'no')).toThrow(ItemFileError);
  });

  it('edits text with the smallest change, so a concurrent edit elsewhere survives', () => {
    const a = page();
    writeItemText(a, 'index.html', '<h1>Hello</h1>\n<p>World</p>');
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    writeItemText(a, 'index.html', '<h1>Hello there</h1>\n<p>World</p>');
    writeItemText(b, 'index.html', '<h1>Hello</h1>\n<p>Wide World</p>');
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(readItemText(a, 'index.html')).toBe('<h1>Hello there</h1>\n<p>Wide World</p>');
    expect(readItemText(b, 'index.html')).toBe(readItemText(a, 'index.html'));
  });

  it('lists, renames and deletes text and attachment files', () => {
    const doc = page();
    writeItemText(doc, 'index.html', 'x');
    writeItemText(doc, 'app.js', 'y');
    writeItemAttachment(doc, 'logo.png', PIC);
    expect(() => writeItemAttachment(doc, 'bad.png', 'attachments/nope.png')).toThrow(
      ItemFileError,
    );
    renameItemFile(doc, 'app.js', 'js/app.js');
    expect(() => renameItemFile(doc, 'index.html', 'logo.png')).toThrow(/already/);
    expect(() => renameItemFile(doc, 'gone.js', 'x.js')).toThrow(/no file/);
    expect(readItemFiles(doc)).toEqual([
      { path: 'index.html', kind: 'text', text: 'x' },
      { path: 'js/app.js', kind: 'text', text: 'y' },
      { path: 'logo.png', kind: 'attachment', attachment: PIC },
    ]);
    expect(deleteItemFile(doc, 'logo.png')).toBe(true);
    expect(deleteItemFile(doc, 'logo.png')).toBe(false);
    expect(readItemFiles(doc).map((f) => f.path)).toEqual(['index.html', 'js/app.js']);
  });

  it('drops a file whose path is also another file’s directory', () => {
    const doc = page();
    writeItemText(doc, 'a', '1');
    writeItemText(doc, 'a/b.js', '2');
    expect(readItemFiles(doc).map((f) => f.path)).toEqual(['a/b.js']);
  });

  it('caps the number of files', () => {
    const doc = page();
    doc.transact(() => {
      for (let i = 0; i < MAX_ITEM_FILES; i++) writeItemText(doc, `f${i}.txt`, '');
    });
    expect(() => writeItemText(doc, 'one-more.txt', '')).toThrow(/at most 500/);
    writeItemText(doc, 'f1.txt', 'still editable');
  });

  it('searches an item by its pages’ words, without markup or scripts', () => {
    const doc = page();
    writeItemText(
      doc,
      'index.html',
      '<style>.x{}</style><h1>Garden &amp; Plot</h1><script>let secret=1</script>',
    );
    writeItemText(doc, 'notes.md', 'Tomatoes in June');
    writeItemText(doc, 'app.js', 'const hidden = true');
    expect(itemSearchText(doc)).toBe('Garden & Plot\nTomatoes in June');
  });

  it('copies files and extension to another document', () => {
    const from = page();
    writeItemText(from, 'index.html', 'hi');
    writeItemAttachment(from, 'logo.png', PIC);
    const to = new Y.Doc();
    initNote(to, {
      id: '01JB7Q3V6M8K2T9RZ4XN5C1HPE',
      created: '2026-12-08',
      kind: 'app.penmoss.pages/page',
    });
    copyItemFiles(from, to);
    expect(itemExt(to)).toBe('page');
    expect(readItemFiles(to)).toEqual(readItemFiles(from));
  });
});

describe('an item’s record', () => {
  it('carries its kind and its files’ words as text', () => {
    const doc = page();
    writeItemText(doc, 'index.html', '<p>Seed list</p>');
    const record = recordFromDoc('n1', doc, { unsynced: false });
    expect(record.kind).toBe('app.penmoss.pages/page');
    expect(record.text).toBe('Seed list');
  });

  it('is read again when an older build stored it as a note', () => {
    const doc = page();
    writeItemText(doc, 'index.html', '<p>Seed list</p>');
    const record = recordFromDoc('n1', doc, { unsynced: false });
    const old = { ...record, kind: 'note' as const, text: '', valuesVersion: 2 };
    const filled = fillRecord(old);
    expect(filled.kind).toBe('app.penmoss.pages/page');
    expect(filled.text).toBe('Seed list');
  });
});

describe('a page’s versions (PEN-297 T6)', () => {
  it('shows each file under its path, text in a fence longer than any backticks in it', () => {
    const doc = page('Garden');
    writeItemText(doc, 'index.html', '<h1>Hi</h1>');
    writeItemText(doc, 'notes.md', 'Use ``` fences');
    writeItemAttachment(doc, 'hero.png', PIC);
    expect(versionMarkdown(doc)).toBe(
      [
        '---\ntitle: "Garden"\n---\n',
        `## hero.png\n\nA file: ${PIC}\n`,
        '## index.html\n\n```html\n<h1>Hi</h1>\n```\n',
        '## notes.md\n\n````md\nUse ``` fences\n````\n',
      ].join('\n'),
    );
  });

  it('restores an old version’s files: changed back, added again, and later ones gone', () => {
    const doc = page();
    writeItemText(doc, 'index.html', '<h1>One</h1>');
    writeItemText(doc, 'app.js', 'let a;');
    const then = new Y.Doc();
    Y.applyUpdate(then, Y.encodeStateAsUpdate(doc));
    writeItemText(doc, 'index.html', '<h1>Two</h1>');
    deleteItemFile(doc, 'app.js');
    writeItemText(doc, 'extra.css', 'p {}');
    expect(restoreContent(doc, then)).toBe(true);
    expect(readItemFiles(doc).map((file) => [file.path, readItemText(doc, file.path)])).toEqual([
      ['app.js', 'let a;'],
      ['index.html', '<h1>One</h1>'],
    ]);
  });

  it('reverts one change to its files and keeps the edits made since', () => {
    const doc = page();
    writeItemText(doc, 'app.js', 'one\ntwo\nthree\n');
    const before = new Y.Doc();
    Y.applyUpdate(before, Y.encodeStateAsUpdate(doc));
    writeItemText(doc, 'app.js', 'one\nTWO\nthree\n');
    writeItemText(doc, 'added.js', 'new');
    const after = new Y.Doc();
    Y.applyUpdate(after, Y.encodeStateAsUpdate(doc));
    // Edited again since, elsewhere in the file.
    writeItemText(doc, 'app.js', 'one\nTWO\nthree\nfour\n');
    let result!: ReturnType<typeof revertChange>;
    doc.transact(() => {
      result = revertChange(doc, before, after);
    });
    expect(result.conflicts).toEqual([]);
    expect(readItemText(doc, 'app.js')).toBe('one\ntwo\nthree\nfour\n');
    expect(readItemText(doc, 'added.js')).toBeNull();
  });
});
