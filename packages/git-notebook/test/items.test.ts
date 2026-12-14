/**
 * Plugin items in a git notebook (PEN-296 T1, P2): an item renders as the directory
 * `Name.<ext>/` holding its files, moves, renames, goes to Trash and comes back like a note, and
 * its binary files are copies of their attachments.
 */
import { deleteItemFile, readItemFiles, renameItemFile, writeItemText } from '@penmoss/model/item';
import { readTitle, setTitle } from '@penmoss/model/note';
import { copyNote, noteAttachmentPaths } from '@penmoss/model/records';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { RENDER_VERSION } from '../src';
import { testNotebook } from './support/notebooks';

const PAGE = 'app.penmoss.pages/page' as const;
const HTML = '<!doctype html>\n<h1>Harvest</h1>\n<script src="app.js"></script>\n';

describe('a plugin item in a git notebook (P2)', () => {
  it('renders as Name.page/ with its files, beside the notes, and a second device renders the same', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const garden = a.ops.createFolder({ name: 'Garden', parentId: null });
    a.ops.createNote({ title: 'Plan', markdown: 'beds', folderId: garden });
    const id = a.ops.createNote({
      title: 'Garden Dashboard',
      kind: PAGE,
      folderId: garden,
      item: { ext: 'page', files: { 'index.html': HTML, 'app.js': 'console.log(1);\n' } },
    });
    await a.engine.sync();
    const files = nb.rendered();
    expect([...files.keys()].sort()).toEqual([
      'Garden/Garden Dashboard.page/app.js',
      'Garden/Garden Dashboard.page/index.html',
      'Garden/Plan.md',
    ]);
    expect(files.get('Garden/Garden Dashboard.page/index.html')).toBe(HTML);

    const b = await nb.open('B');
    await b.engine.sync();
    expect(readItemFiles(b.engine.replica.note(id)!).map((file) => file.path)).toEqual([
      'app.js',
      'index.html',
    ]);
    expect((await b.engine.renderAll(nb.head()!)).wanted).toEqual(
      (await a.engine.renderAll(nb.head()!)).wanted,
    );
  });

  it('an edit, a new file, a deleted file, a renamed file, a rename and a move rewrite its directory', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const id = a.ops.createNote({
      title: 'Dashboard',
      kind: PAGE,
      item: { ext: 'page', files: { 'index.html': HTML, 'old.css': 'a{}' } },
    });
    await a.engine.sync();
    const doc = () => a.engine.replica.note(id)!;
    writeItemText(doc(), 'index.html', HTML.replace('Harvest', 'Harvest 2027'));
    writeItemText(doc(), 'assets/style.css', 'body{margin:0}');
    deleteItemFile(doc(), 'old.css');
    await a.engine.sync();
    expect([...nb.rendered().keys()].sort()).toEqual([
      'Dashboard.page/assets/style.css',
      'Dashboard.page/index.html',
    ]);
    expect(nb.rendered().get('Dashboard.page/index.html')).toContain('Harvest 2027');

    renameItemFile(doc(), 'assets/style.css', 'style.css');
    setTitle(doc(), 'Garden Dashboard');
    const archive = a.ops.createFolder({ name: 'Archive', parentId: null });
    a.ops.move(id, archive);
    await a.engine.sync();
    expect([...nb.rendered().keys()].sort()).toEqual([
      'Archive/Garden Dashboard.page/index.html',
      'Archive/Garden Dashboard.page/style.css',
    ]);

    a.ops.trash(id);
    await a.engine.sync();
    expect([...nb.rendered().keys()]).toEqual([]);
    a.ops.restore(id);
    await a.engine.sync();
    expect([...nb.rendered().keys()].sort()).toEqual([
      'Archive/Garden Dashboard.page/index.html',
      'Archive/Garden Dashboard.page/style.css',
    ]);
    expect(readTitle(doc())).toBe('Garden Dashboard');
  });

  it('a binary file is a copy of its attachment, committed with it', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const stored = await a.ops.keepAttachment(bytes, 'png');
    const id = a.ops.createNote({
      title: 'Logo',
      kind: PAGE,
      item: {
        ext: 'page',
        files: { 'index.html': '<img src="logo.png">', 'logo.png': { attachment: stored.path } },
      },
    });
    await a.engine.sync();
    const head = nb.head()!;
    expect(nb.remote.read(head, 'Logo.page/logo.png')).toEqual(bytes);
    expect(nb.remote.read(head, stored.path)).toEqual(bytes);
    // A copy of the item keeps pointing at the same attachment.
    const state = Y.encodeStateAsUpdate(a.engine.replica.note(id)!);
    expect(noteAttachmentPaths(state)).toEqual([stored.path]);
    // Synced again with nothing changed, the copy isn't written again.
    const report = await a.engine.sync();
    expect(report.commit).toBeNull();
  });

  it('a directory someone else wrote is theirs: an item never takes its name or writes into it', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    await a.engine.sync();
    await nb.remote.commitAs(nb.branch, { 'Site.page/index.html': '<p>mine</p>' });
    a.ops.createNote({
      title: 'Site',
      kind: PAGE,
      item: { ext: 'page', files: { 'index.html': '<p>Penmoss</p>' } },
    });
    await a.engine.sync();
    const files = nb.rendered();
    expect(files.get('Site.page/index.html')).toBe('<p>mine</p>');
    const mine = [...files.keys()].filter((path) => !path.startsWith('Site.page/'));
    expect(mine).toEqual([expect.stringMatching(/^Site \(\w+\)\.page\/index\.html$/)]);
  });

  it('an item and a note share one namespace: a note named like an item gets the suffix', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    a.ops.createNote({
      title: 'Reading',
      kind: PAGE,
      item: { ext: 'page', files: { 'index.html': 'x' } },
    });
    await a.engine.sync();
    a.ops.createNote({ title: 'Reading', markdown: 'y' });
    await a.engine.sync();
    const keys = [...nb.rendered().keys()].sort();
    expect(keys).toContain('Reading.page/index.html');
    expect(keys).toEqual(expect.arrayContaining([expect.stringMatching(/^Reading \(\w+\)\.md$/)]));
  });

  it('an item deleted for good takes its whole directory', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const id = a.ops.createNote({
      title: 'Tracker',
      kind: PAGE,
      item: { ext: 'page', files: { 'index.html': 'x', 'a/b/c.js': 'y' } },
    });
    await a.engine.sync();
    expect(nb.rendered().size).toBe(2);
    a.ops.purge(id);
    await a.engine.sync();
    expect([...nb.rendered().keys()]).toEqual([]);
  });

  it('a copy of an item is an item with its files; a plugin kind with no extension renders nothing', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const id = a.ops.createNote({
      title: 'Calc',
      kind: PAGE,
      item: { ext: 'page', files: { 'index.html': '<p>1+1</p>' } },
    });
    const record = copyNote(Y.encodeStateAsUpdate(a.engine.replica.note(id)!), {
      title: 'Calc copy',
    });
    const copy = new Y.Doc();
    Y.applyUpdate(copy, record.update);
    expect(readItemFiles(copy)).toEqual([{ path: 'index.html', kind: 'text', text: '<p>1+1</p>' }]);
    expect(() => a.ops.createNote({ title: 'Odd', kind: PAGE })).toThrow(/extension/);
    expect(() => a.ops.createNote({ title: 'Odd', kind: PAGE, item: { ext: 'md' } })).toThrow(
      /can't name/,
    );
  });

  it('raises the render version, so a client from before items renders nothing', () => {
    expect(RENDER_VERSION).toBeGreaterThanOrEqual(6);
  });
});
