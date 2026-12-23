/**
 * Auto-incrementing note keys in a git notebook: folder counters with subfolder inheritance,
 * rendered filenames (`PEN-1 Title.md`) with `id:` on line 1, key permanence on move, monotonic
 * floors across Trash, offline conflict detection (Always Manual Resolution), dynamic bare-key
 * backlinks, opt-in title-prefix migration, and Bases `file.key`.
 */
import { emptyBase } from '@penmoss/core/bases';
import { KEY_MIGRATION_CASES } from '@penmoss/core/testing/key-migration-cases';
import { readKey } from '@penmoss/model/note';
import { describe, expect, it } from 'vitest';
import { RENDER_VERSION } from '../src';
import { LocalError, LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

describe('auto-incrementing note keys in a git notebook', () => {
  it('assigns sequential keys in a keyed folder and subfolders, renders PEN-N Title.md with id on line 1', async () => {
    expect(RENDER_VERSION).toBe(8);
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const issues = a.ops.createFolder({ name: 'Issues', parentId: null });
    const sub = a.ops.createFolder({ name: 'Backend', parentId: issues });
    a.ops.setFolderKeys(issues, { prefix: 'PEN' });

    const n1 = a.ops.createNote({ title: 'First bug', markdown: 'body', folderId: issues });
    const n2 = a.ops.createNote({ title: 'API timeout', markdown: 'body', folderId: sub });
    const n3 = a.ops.createNote({ title: '', markdown: 'untitled', folderId: issues });

    expect(readKey(a.engine.replica.note(n1)!)).toBe('PEN-1');
    expect(readKey(a.engine.replica.note(n2)!)).toBe('PEN-2');
    expect(readKey(a.engine.replica.note(n3)!)).toBe('PEN-3');

    await a.engine.sync();
    const files = nb.rendered();
    expect([...files.keys()].sort()).toEqual([
      'Issues/Backend/PEN-2 API timeout.md',
      'Issues/PEN-1 First bug.md',
      'Issues/PEN-3.md',
    ]);
    const md = files.get('Issues/PEN-1 First bug.md')!;
    expect(md.startsWith(`---\nid: ${n1}\nkey: PEN-1\n`)).toBe(true);
  });

  it('respects inherit: false, keeps keys on move, omits keys on copy, and never lowers floor after Trash', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const issues = a.ops.createFolder({ name: 'Issues', parentId: null });
    const sub = a.ops.createFolder({ name: 'Private', parentId: issues });
    const done = a.ops.createFolder({ name: 'Done', parentId: null });
    a.ops.setFolderKeys(issues, { prefix: 'PEN', inherit: false });

    const n1 = a.ops.createNote({ title: 'Keep me', folderId: issues });
    const subNote = a.ops.createNote({ title: 'No key here', folderId: sub });
    expect(readKey(a.engine.replica.note(n1)!)).toBe('PEN-1');
    expect(readKey(a.engine.replica.note(subNote)!)).toBeNull();

    // Moving keeps the key permanently
    a.ops.move(n1, done);
    expect(readKey(a.engine.replica.note(n1)!)).toBe('PEN-1');

    // Trashing PEN-2 does not lower the counter floor
    const n2 = a.ops.createNote({ title: 'Trashed', folderId: issues });
    expect(readKey(a.engine.replica.note(n2)!)).toBe('PEN-2');
    a.ops.trash(n2);
    const n3 = a.ops.createNote({ title: 'After trash', folderId: issues });
    expect(readKey(a.engine.replica.note(n3)!)).toBe('PEN-3');

    // Copying never duplicates the original key into Done (unkeyed folder)
    const notebook = new LocalNotebook(a.ops, nb.clock);
    const copied = await notebook.copyItems({ notes: [n1], folders: [] }, done);
    expect(readKey(a.engine.replica.note(copied.notes[n1]!)!)).toBeNull();
  });

  it('detects offline duplicate keys without silent renumbering, refuses ambiguous lookup, and resolves via reassign', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const issues = a.ops.createFolder({ name: 'Issues', parentId: null });
    a.ops.setFolderKeys(issues, { prefix: 'PEN' });
    await a.engine.sync();

    const b = await nb.open('B');
    await b.engine.sync();
    // Both devices create offline before syncing: both allocate PEN-1.
    const fromA = a.ops.createNote({ title: 'From A', folderId: issues });
    const fromB = b.ops.createNote({ title: 'From B', folderId: issues });
    expect(readKey(a.engine.replica.note(fromA)!)).toBe('PEN-1');
    expect(readKey(b.engine.replica.note(fromB)!)).toBe('PEN-1');

    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();

    // Always Manual Resolution: both keep PEN-1 until explicitly resolved.
    expect(readKey(a.engine.replica.note(fromA)!)).toBe('PEN-1');
    expect(readKey(a.engine.replica.note(fromB)!)).toBe('PEN-1');

    const notebook = new LocalNotebook(a.ops, nb.clock);
    const conflicts = notebook.keyConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.key).toBe('PEN-1');
    expect(conflicts[0]!.notes.map((n) => n.id).sort()).toEqual([fromA, fromB].sort());

    // Looking up by ambiguous key fails with 409 ambiguous_key
    expect(() => notebook.noteIdOf('PEN-1')).toThrowError(LocalError);
    try {
      notebook.noteIdOf('PEN-1');
    } catch (err) {
      expect((err as LocalError).code).toBe('ambiguous_key');
      expect((err as LocalError).status).toBe(409);
    }

    // Reassigning B moves it to PEN-2 and resolves the conflict
    const reassigned = notebook.setNoteKey(fromB, { reassign: true });
    expect(reassigned.key).toBe('PEN-2');
    expect(notebook.keyConflicts()).toEqual([]);
    expect(notebook.noteIdOf('PEN-1')).toBe(fromA);
    expect(notebook.noteIdOf('PEN-2')).toBe(fromB);
  });

  it('resolves bare key mentions as dynamic backlinks and queries file.key in Bases', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const issues = a.ops.createFolder({ name: 'Issues', parentId: null });
    a.ops.setFolderKeys(issues, { prefix: 'PEN' });

    const target = a.ops.createNote({ title: 'Login bug', folderId: issues });
    const n2 = a.ops.createNote({
      title: 'Follow-up',
      markdown: 'Depends on PEN-1 and ignores `PEN-1` in code.',
      folderId: issues,
    });
    const codeOnly = a.ops.createNote({
      title: 'Docs',
      markdown: 'Example: `PEN-1`',
      folderId: issues,
    });

    const notebook = new LocalNotebook(a.ops, nb.clock);
    const links = notebook.backlinks(target);
    expect(links.linked.map((l) => l.id)).toEqual([n2]);
    expect(links.linked.map((l) => l.id)).not.toContain(codeOnly);

    // Base query with file.key column and natural numeric sorting
    const n10 = a.ops.createNote({ title: 'Tenth', folderId: issues, key: 'PEN-10' });
    const baseId = a.ops.createNote({
      title: 'Tracker',
      kind: 'base',
      folderId: issues,
      base: {
        ...emptyBase('v1', { and: ['file.inFolder("Issues")'] }),
        views: [
          {
            id: 'v1',
            type: 'table',
            name: 'All',
            order: ['file.key', 'file.name'],
            sort: [{ property: 'file.key', direction: 'ASC' }],
          },
        ],
      },
    });
    const queried = notebook.queryBase({ id: baseId });
    expect(queried.rows.map((r) => [r.id, r.values['file.key']])).toEqual([
      [target, 'PEN-1'],
      [n2, 'PEN-2'],
      [codeOnly, 'PEN-3'],
      [n10, 'PEN-10'],
    ]);
  });

  it('lists a link written before its note among the note’s backlinks (A2007)', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const plan = a.ops.createNote({ title: 'Plan', markdown: 'Pack for [[Trip to Rome]].' });
    const notebook = new LocalNotebook(a.ops, nb.clock);
    const linked = (id: string) => notebook.backlinks(id).linked.map((each) => each.id);
    const trip = a.ops.createNote({ title: 'trip to rome', markdown: 'Fly on Friday.' });
    expect(linked(trip)).toEqual([plan]);
    expect(notebook.backlinks(trip).unlinked).toEqual([]);
  });

  it('previews and applies opt-in legacy title-prefix key migration', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const plan = a.ops.createFolder({ name: 'Plan', parentId: null });
    const done = a.ops.createFolder({ name: 'Done', parentId: plan });
    const i1 = a.ops.createNote({ title: 'PEN-12: Ship key field', folderId: plan });
    const i2 = a.ops.createNote({ title: 'PEN-4 Old task', folderId: done });
    const plain = a.ops.createNote({ title: 'Roadmap overview', folderId: plan });

    const notebook = new LocalNotebook(a.ops, nb.clock);
    // Dry run does not modify notes or folder config
    const preview = notebook.migrateFolderKeys(plan, { apply: false });
    expect(preview.applied).toBe(false);
    expect(preview.prefix).toBe('PEN');
    expect(preview.floor).toBe(12);
    expect(preview.items).toHaveLength(2);
    expect(readKey(a.engine.replica.note(i1)!)).toBeNull();

    // Apply extracts keys, trims titles, and configures folder counter
    const applied = notebook.migrateFolderKeys(plan, { apply: true });
    expect(applied.applied).toBe(true);
    expect(readKey(a.engine.replica.note(i1)!)).toBe('PEN-12');
    expect(readKey(a.engine.replica.note(i2)!)).toBe('PEN-4');
    expect(readKey(a.engine.replica.note(plain)!)).toBeNull();
    expect(notebook.describe(i1)!.title).toBe('Ship key field');
    expect(notebook.describe(i2)!.title).toBe('Old task');

    // Subsequent new note allocates PEN-13
    const next = notebook.create({ title: 'Brand new', markdown: '', folderId: plan });
    expect(next.reply.key).toBe('PEN-13');
  });

  it.each(KEY_MIGRATION_CASES)(
    'Migrate Folder Keys: $name (A1979)',
    async ({ folders, notes, migrate, expected }) => {
      const nb = testNotebook();
      const a = await nb.open('A', { create: true });
      const ids = new Map<string, string>();
      for (const { name, parent } of folders) {
        ids.set(name, a.ops.createFolder({ name, parentId: parent ? ids.get(parent)! : null }));
      }
      // The notes are older than the counter, as a folder's legacy titles are.
      for (const note of notes) {
        const id = a.ops.createNote({
          title: note.title,
          folderId: ids.get(note.folder)!,
          ...(note.base ? { kind: 'base' as const } : {}),
          ...(note.key ? { key: note.key } : {}),
        });
        if (note.trashed) a.ops.trash(id);
      }
      for (const { name, keys } of folders) if (keys) a.ops.setFolderKeys(ids.get(name)!, keys);

      const notebook = new LocalNotebook(a.ops, nb.clock);
      const folderId = ids.get(migrate.folder)!;
      const said = (reply: ReturnType<typeof notebook.migrateFolderKeys>) => ({
        prefix: reply.prefix,
        floor: reply.floor,
        nextNumber: reply.nextNumber,
        items: reply.items.map((item) => [item.oldTitle, item.key, item.newTitle]),
      });
      const prefix = migrate.prefix ?? null;
      expect(said(notebook.migrateFolderKeys(folderId, { prefix }))).toEqual(expected);
      const applied = notebook.migrateFolderKeys(folderId, { prefix, apply: true });
      expect(said(applied)).toEqual(expected);
      for (const item of applied.items) {
        expect(readKey(a.engine.replica.note(item.id)!)).toBe(item.key);
      }

      // The counter goes on from there, wherever it is kept.
      const next = notebook.create({ title: 'After migration', markdown: '', folderId });
      expect(next.reply.key).toBe(`${expected.prefix}-${expected.nextNumber}`);
    },
  );
});
