/** Edge cases that lost, hid or stuck something: refused saves, looped folders, tied places. */
import { readKey, readTitle, setTitle } from '@penmoss/model/note';
import { setProperty } from '@penmoss/model/properties';
import { bodyMarkdown } from '@penmoss/model/markdown';
import {
  createFolder,
  moveFolder,
  moveNote,
  readPropertySchema,
  readWorkspace,
  setFolderAiDescription,
  setPropertySchemaEntry,
  setTogether,
} from '@penmoss/model/workspace';
import { compareOrder } from '@penmoss/core/workspace';
import { describe, expect, it } from 'vitest';
import { bundleFromJson, bundleToJson, LocalNotebook } from '../src/local';
import { MemoryStorage, type NotebookChange } from '../src';
import { testNotebook, titles } from './support/notebooks';

/** A disk that refuses the next saves, as a full one does. */
class FailingStorage extends MemoryStorage {
  failures = 0;
  override save(change: NotebookChange): Promise<void> {
    if (this.failures > 0) {
      this.failures--;
      return Promise.reject(new Error('ENOSPC: no space left on device'));
    }
    return super.save(change);
  }
}

describe('a save the disk refused', () => {
  it('is written by the next one, edits and the tree alike', async () => {
    const nb = testNotebook();
    const storage = new FailingStorage();
    const a = await nb.open('A', { create: true, storage });
    await a.engine.sync();
    const folder = a.ops.createFolder({ name: 'Work', parentId: null });
    const id = a.ops.createNote({ title: 'Kept', markdown: 'words', folderId: folder });
    storage.failures = 1;
    await expect(a.engine.save()).rejects.toThrow('ENOSPC');
    await a.engine.save();
    const again = await nb.open('A', { storage, secrets: a.secrets });
    expect(again.engine.replica.has(id)).toBe(true);
    expect(titles(again)).toEqual(['Kept']);
    expect(readWorkspace(again.engine.replica.workspace).folders.map((f) => f.name)).toEqual([
      'Work',
    ]);
  });

  it('keeps what a sync fetched', async () => {
    const nb = testNotebook();
    const storage = new FailingStorage();
    const a = await nb.open('A', { create: true });
    const id = a.ops.createNote({ title: 'Shared', markdown: 'first' });
    await a.engine.sync();
    const b = await nb.open('B', { storage });
    await b.engine.sync();
    nb.tick();
    setTitle(a.engine.replica.note(id)!, 'Shared again');
    await a.engine.sync();
    storage.failures = 1;
    await b.engine.sync().catch(() => undefined);
    await b.engine.save().catch(() => undefined);
    await b.engine.sync();
    const again = await nb.open('B', { storage, secrets: b.secrets });
    await again.engine.sync();
    expect(readTitle(again.engine.replica.note(id)!)).toBe('Shared again');
    expect(bodyMarkdown(again.engine.replica.note(id)!)).toContain('first');
  });
});

describe('two folders moved into each other offline', () => {
  async function looped() {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const one = a.ops.createFolder({ name: 'One', parentId: null });
    const two = a.ops.createFolder({ name: 'Two', parentId: null });
    const id = a.ops.createNote({ title: 'Inside', folderId: two });
    await a.engine.sync();
    const b = await nb.open('B');
    await b.engine.sync();
    a.ops.moveFolder(one, two);
    b.ops.moveFolder(two, one);
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    const book = new LocalNotebook(a.ops, nb.clock);
    return { nb, a, book, one, two, id };
  }

  it('lists both, one at the top level as the apps show them', async () => {
    const { book, one, two } = await looped();
    const top = book.listFolder({});
    expect(top.folders.map((f) => f.id)).toEqual([one]);
    expect(book.listFolder({ folderId: one }).folders.map((f) => f.id)).toEqual([two]);
  });

  it('copies a folder of the loop, and a note in it, to another notebook', async () => {
    const { book, one, id } = await looped();
    const whole = await book.transferBundle({ folders: [one] });
    expect(whole.folders.map((f) => f.name)).toEqual(['One', 'Two']);
    const note = await book.transferBundle({ notes: [id] });
    expect(note.notes.map((n) => n.title)).toEqual(['Inside']);
  });
});

describe('what the tree shows at the top level', () => {
  it('is listed there: a note and a folder whose folder is gone', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const gone = a.ops.createFolder({ name: 'Gone', parentId: null });
    await a.engine.sync();
    const b = await nb.open('B');
    await b.engine.sync();
    a.ops.deleteFolder(gone);
    const inner = b.ops.createFolder({ name: 'Inner', parentId: gone });
    const id = b.ops.createNote({ title: 'Orphan', folderId: gone });
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    const book = new LocalNotebook(a.ops, nb.clock);
    const top = book.listFolder({});
    expect(top.folders.map((f) => f.id)).toEqual([inner]);
    expect(top.notes.map((n) => n.id)).toEqual([id]);
  });
});

describe('placing beside items with one order key', () => {
  it('puts a folder before or after a sibling that shares its place', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const doc = a.engine.replica.workspace;
    const ids = [nb.newId(), nb.newId(), nb.newId(), nb.newId()];
    // Four devices each made the first folder: all at `a0`.
    for (const [i, id] of ids.entries()) {
      createFolder(doc, { id, name: `F${i}`, parentId: null });
      moveFolder(doc, id, null, 'a0');
    }
    const book = new LocalNotebook(a.ops, nb.clock);
    const names = () => book.listFolder({}).folders.map((f) => f.name);
    expect(names()).toEqual(['F0', 'F1', 'F2', 'F3']);
    book.patchFolder(ids[3]!, { place: { before: ids[1]! } });
    expect(names()).toEqual(['F0', 'F3', 'F1', 'F2']);
    book.patchFolder(ids[0]!, { place: { after: ids[1]! } });
    expect(names()).toEqual(['F3', 'F1', 'F0', 'F2']);
  });
});

describe('a folder named as a file', () => {
  it('never shares a path with the base beside it', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const folder = a.ops.createFolder({ name: 'Reading.base', parentId: null });
    a.ops.createNote({ title: 'Reading', kind: 'base' });
    a.ops.createNote({ title: 'Inside', folderId: folder });
    await a.engine.sync();
    const files = nb.files();
    for (const path of files) {
      expect(files.filter((other) => other.startsWith(`${path}/`))).toEqual([]);
    }
    expect(files.filter((f) => f.endsWith('.base'))).toHaveLength(1);
  });
});

describe('a folder moved to another notebook', () => {
  const book = async (id: string, firstId: number) => {
    const nb = testNotebook({ id, name: id, firstId });
    const clone = await nb.open('A', { create: true });
    return { nb, ops: clone.ops, book: new LocalNotebook(clone.ops, nb.clock) };
  };
  const keyOf = (each: Awaited<ReturnType<typeof book>>, id: string) =>
    readKey(each.ops.engine.replica.note(id)!);
  const both = async () => ({
    from: await book('01JBNOTEBOOK00000000000001', 0),
    to: await book('01JBNOTEBOOK00000000000002', 5000),
  });

  it('keeps its counter, its notes their keys, and the order of what is in it', async () => {
    const { from, to } = await both();
    const plan = from.ops.createFolder({ name: 'Plan', parentId: null });
    from.ops.setFolderKeys(plan, { prefix: 'PEN' });
    setFolderAiDescription(from.ops.workspace, plan, 'off');
    const sub = from.ops.createFolder({ name: 'Sub', parentId: plan });
    const first = from.ops.createNote({ title: 'First', folderId: plan });
    const second = from.ops.createNote({ title: 'Second', folderId: plan });
    // Above the subfolder: one order for both kinds.
    setTogether(from.ops.workspace, plan);
    moveFolder(from.ops.workspace, sub, plan, 'a1');
    moveNote(from.ops.workspace, first, plan, 'a0');
    moveNote(from.ops.workspace, second, plan, 'a2');
    /** What the tree shows in a folder, both kinds in their one order. */
    const order = (each: typeof from, folder: string) => {
      const { folders, notes } = readWorkspace(each.ops.workspace);
      return {
        together: folders.find((one) => one.id === folder)!.together,
        names: [
          ...folders
            .filter((one) => one.parentId === folder)
            .map((one) => ({ id: one.id, position: one.position, name: one.name })),
          ...notes
            .filter((one) => one.folderId === folder)
            .map((one) => ({
              id: one.id,
              position: one.position,
              name: readTitle(each.ops.engine.replica.note(one.id)!),
            })),
        ]
          .sort(compareOrder)
          .map((one) => one.name),
      };
    };
    expect(order(from, plan)).toEqual({ together: true, names: ['First', 'Sub', 'Second'] });
    const bundle = bundleFromJson(
      JSON.parse(JSON.stringify(bundleToJson(await from.book.transferBundle({ folders: [plan] })))),
    );
    const taken = await to.book.takeBundle(bundle, null, { moved: true });
    const there = taken.folders[plan]!;
    const listed = to.book.listFolder({ folderId: there });
    expect(listed.notes.map((note) => [note.key, note.title])).toEqual([
      ['PEN-1', 'First'],
      ['PEN-2', 'Second'],
    ]);
    expect(order(to, there)).toEqual(order(from, plan));
    const folder = readWorkspace(to.ops.workspace).folders.find((each) => each.id === there)!;
    expect(folder).toMatchObject({ keyPrefix: 'PEN', keyFloor: 2, aiDescription: 'off' });
    const next = to.ops.createNote({ title: 'Third', folderId: there });
    expect(keyOf(to, next)).toBe('PEN-3');
  });

  it('brings the types of its notes’ properties, with their options and colours', async () => {
    const { from, to } = await both();
    const status = {
      type: 'select',
      options: [
        { value: 'Doing', colour: 'ochre' },
        { value: 'Done', colour: 'rose' },
      ],
    } as const;
    setPropertySchemaEntry(from.ops.workspace, 'status', status);
    setPropertySchemaEntry(from.ops.workspace, 'unused', { type: 'number' });
    const id = from.ops.createNote({ title: 'Task' });
    setProperty(from.ops.engine.replica.note(id)!, 'status', 'Done');
    // As Android passes it on: through JSON.
    const crossing = JSON.stringify(bundleToJson(await from.book.transferBundle({ notes: [id] })));
    await to.book.takeBundle(bundleFromJson(JSON.parse(crossing)), null, { moved: true });
    expect(readPropertySchema(to.ops.workspace)).toEqual({ status });
  });

  it('leaves a key there already to the note that has it, and a copy takes none', async () => {
    const { from, to } = await both();
    const here = from.ops.createNote({ title: 'Mine', key: 'PEN-1' });
    to.ops.createNote({ title: 'Theirs', key: 'PEN-1' });
    const bundle = await from.book.transferBundle({ notes: [here] });
    const moved = await to.book.takeBundle(bundle, null, { moved: true });
    expect(keyOf(to, moved.notes[here]!)).toBeNull();
    const free = from.ops.createNote({ title: 'Free', key: 'PEN-9' });
    const copied = await to.book.takeBundle(
      await from.book.transferBundle({ notes: [free] }),
      null,
    );
    expect(keyOf(to, copied.notes[free]!)).toBeNull();
  });
});

describe('a key counter', () => {
  it('never gives out a number another folder with its prefix has given', async () => {
    const nb = testNotebook();
    const { ops } = await nb.open('A', { create: true });
    const one = ops.createFolder({ name: 'One', parentId: null });
    const two = ops.createFolder({ name: 'Two', parentId: null });
    ops.setFolderKeys(one, { prefix: 'PEN', floor: 12 });
    ops.setFolderKeys(two, { prefix: 'PEN' });
    const id = ops.createNote({ title: 'New', folderId: two });
    expect(readKey(ops.engine.replica.note(id)!)).toBe('PEN-13');
  });
});

describe('a file that comes after its note', () => {
  const PDF = new TextEncoder().encode('%PDF-1.7 a large one');
  const shaOf = async (bytes: Uint8Array) =>
    [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');

  it('is sent once it is here, though nothing in the note changed', async () => {
    const nb = testNotebook();
    const { engine, ops } = await nb.open('A', { create: true });
    const book = new LocalNotebook(ops, nb.clock);
    const sha = await shaOf(PDF);
    const id = ops.createNote({ title: 'Report', markdown: `[a](attachments/${sha}.pdf)` });
    await engine.sync();
    expect(nb.files()).not.toContain(`attachments/${sha}.pdf`);
    // A phone's upload that waited for Wi-Fi.
    await book.keepAttachment(sha, PDF, 'pdf', id);
    await engine.sync();
    expect(nb.files()).toContain(`attachments/${sha}.pdf`);
    expect(Object.keys(engine.replica.state.dirty)).toEqual([]);
  });

  it('is sent when it is attached again', async () => {
    const nb = testNotebook();
    const { engine, ops } = await nb.open('A', { create: true });
    const book = new LocalNotebook(ops, nb.clock);
    const sha = await shaOf(PDF);
    const id = ops.createNote({ title: 'Report', markdown: `[a](attachments/${sha}.pdf)` });
    await engine.sync();
    const data = btoa(String.fromCharCode(...PDF));
    expect(await book.attach({ id, name: 'a.pdf', data })).toMatchObject({ added: false });
    await engine.sync();
    expect(nb.files()).toContain(`attachments/${sha}.pdf`);
  });
});

describe('a folder moved without a place', () => {
  it('goes to the end of the folder it moves into', async () => {
    const nb = testNotebook();
    const { ops } = await nb.open('A', { create: true });
    const into = ops.createFolder({ name: 'Into', parentId: null });
    const moved = ops.createFolder({ name: 'Moved', parentId: null });
    for (const name of ['One', 'Two']) ops.createFolder({ name, parentId: into });
    ops.moveFolder(moved, into);
    const names = readWorkspace(ops.workspace)
      .folders.filter((folder) => folder.parentId === into)
      .sort(compareOrder)
      .map((folder) => folder.name);
    expect(names).toEqual(['One', 'Two', 'Moved']);
  });
});

describe("an item's files", () => {
  const PAGE = 'app.penmoss.pages/page';
  const DATA = 'penmoss-data.json';
  async function page(files: Record<string, string>) {
    const nb = testNotebook();
    const mac = await nb.open('Mac', { create: true });
    const notebook = new LocalNotebook(mac.ops, nb.clock);
    const id = notebook.createItem({ folderId: null, kind: PAGE, ext: 'page', files });
    const paths = () => notebook.readItem(id, PAGE).files.map((file) => file.path);
    return { notebook, id, paths };
  }

  it('written together are all written, or none when one is refused', async () => {
    const { notebook, id, paths } = await page({ 'index.html': 'one' });
    const huge = 'x'.repeat(10 * 1024 * 1024);
    expect(() =>
      notebook.writeItemFiles(id, PAGE, { 'index.html': 'two', 'a.js': 'a', 'big.txt': huge }),
    ).toThrow('10 MB');
    expect(paths()).toEqual(['index.html']);
    expect(notebook.readItemFile(id, PAGE, 'index.html')).toBe('one');
    expect(
      notebook.writeItemFiles(id, PAGE, { 'b.txt': 'b', 'index.html': null, 'a.js': 'a' }),
    ).toEqual({ created: ['b.txt', 'a.js'], changed: [], same: [], removed: ['index.html'] });
    expect(paths()).toEqual(['a.js', 'b.txt']);
  });

  it('are never hidden by a folder of the same name', async () => {
    const { notebook, id, paths } = await page({ data: 'words', 'js/app.js': 'code' });
    expect(() => notebook.writeItemFile(id, PAGE, 'data/x.json', '{}')).toThrow('is a file');
    expect(() => notebook.writeItemFile(id, PAGE, 'js', 'x')).toThrow('is a folder');
    expect(() => notebook.renameItemFile(id, PAGE, 'data', 'js')).toThrow('is a folder');
    notebook.renameItemFile(id, PAGE, 'data', 'data/words.txt');
    expect(paths()).toEqual(['data/words.txt', 'js/app.js']);
  });

  it('a page’s data written as its file is its data, and is checked as read', async () => {
    const { notebook, id, paths } = await page({ 'index.html': '<p>' });
    notebook.writeItemData(id, PAGE, { set: { theme: 'dark' } });
    const version = notebook.itemVersion(id, PAGE);
    const text = notebook.readItemFile(id, PAGE, DATA);
    expect(notebook.writeItemFile(id, PAGE, DATA, text.replace('dark', 'light'))).toBe('changed');
    expect(notebook.readItemData(id, PAGE).snapshot.kv).toEqual({ theme: 'light' });
    expect(() => notebook.writeItemFile(id, PAGE, DATA, text, version)).toThrow('changed since');
    expect(() => notebook.writeItemFile(id, PAGE, DATA, 'not json')).toThrow('must be JSON');
    notebook.deleteItemFile(id, PAGE, DATA);
    expect(paths()).toEqual(['index.html']);
  });
});
