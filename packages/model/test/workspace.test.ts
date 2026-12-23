import { buildTree, keyBetween } from '@penmoss/core/workspace';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  createFolder,
  deleteFolder,
  mergeFolder,
  moveFolder,
  moveNote,
  readSettings,
  readFolderTrash,
  readWorkspace,
  registerNote,
  restoreFolder,
  FOLDER_TRASH_DAYS,
  renameFolder,
  setSetting,
  setSortMode,
  setTogether,
  WorkspaceError,
} from '../src/workspace';

function sync(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

function tree(doc: Y.Doc) {
  const { folders, notes, rootSortMode } = readWorkspace(doc);
  return buildTree(
    folders,
    notes.map((n) => ({ ...n, title: n.id, updatedAt: 0 })),
    rootSortMode,
  );
}

describe('workspace document', () => {
  it('creates, renames, nests and appends folders in order', () => {
    const doc = new Y.Doc();
    createFolder(doc, { id: 'work', name: 'Work', parentId: null });
    createFolder(doc, { id: 'home', name: 'Home', parentId: null });
    createFolder(doc, { id: 'p', name: 'Projects', parentId: 'work' });
    createFolder(doc, { id: 'deep', name: 'Deep', parentId: 'p' });
    renameFolder(doc, 'work', 'Job');

    const t = tree(doc);
    expect(t.folders.map((f) => f.name)).toEqual(['Job', 'Home']);
    expect(t.byId.get('p')?.folders.map((f) => f.id)).toEqual(['deep']);
  });

  it('refuses to move a folder into its own subfolder', () => {
    const doc = new Y.Doc();
    createFolder(doc, { id: 'a', name: 'A', parentId: null });
    createFolder(doc, { id: 'b', name: 'B', parentId: 'a' });
    expect(() => moveFolder(doc, 'a', 'b', 'a0')).toThrow(WorkspaceError);
    expect(() => moveFolder(doc, 'a', 'a', 'a0')).toThrow(WorkspaceError);
    expect(() => createFolder(doc, { id: 'x', name: 'X', parentId: 'missing' })).toThrow(
      WorkspaceError,
    );
  });

  it('merges a rename and a move made on two devices', () => {
    const a = new Y.Doc();
    createFolder(a, { id: 'f', name: 'Folder', parentId: null });
    createFolder(a, { id: 'g', name: 'Other', parentId: null });
    const b = new Y.Doc();
    sync(a, b);

    renameFolder(a, 'f', 'Renamed');
    moveFolder(b, 'f', 'g', 'a0');
    sync(a, b);

    for (const doc of [a, b]) {
      expect(
        tree(doc)
          .byId.get('g')
          ?.folders.map((f) => f.name),
      ).toEqual(['Renamed']);
    }
  });

  it('resolves concurrent moves that form a cycle the same way on both devices, without writing', () => {
    const a = new Y.Doc();
    createFolder(a, { id: 'x', name: 'X', parentId: null });
    createFolder(a, { id: 'y', name: 'Y', parentId: null });
    const b = new Y.Doc();
    sync(a, b);

    moveFolder(a, 'x', 'y', 'a0'); // x into y
    moveFolder(b, 'y', 'x', 'a0'); // y into x
    let writes = 0;
    a.on('update', () => writes++);
    sync(a, b);
    writes = 0;

    const ta = tree(a);
    const tb = tree(b);
    expect(ta.folders.map((f) => f.id)).toEqual(['x']);
    expect(ta.byId.get('x')?.folders.map((f) => f.id)).toEqual(['y']);
    expect(tb.folders.map((f) => f.id)).toEqual(ta.folders.map((f) => f.id));
    expect(writes).toBe(0);
  });

  it('reorders notes with order keys and syncs the order', () => {
    const a = new Y.Doc();
    registerNote(a, { id: 'n1', folderId: null });
    registerNote(a, { id: 'n2', folderId: null });
    registerNote(a, { id: 'n3', folderId: null });
    registerNote(a, { id: 'n1', folderId: null }); // idempotent
    const b = new Y.Doc();
    sync(a, b);

    const [p1, p2] = [
      readWorkspace(a).notes.find((n) => n.id === 'n1')!.position,
      readWorkspace(a).notes.find((n) => n.id === 'n2')!.position,
    ];
    moveNote(a, 'n3', null, keyBetween(p1, p2)); // Alt+↑ twice
    sync(a, b);

    expect(tree(b).notes.map((n) => n.id)).toEqual(['n1', 'n3', 'n2']);
  });

  it("remembers each folder's sort mode, and the top level's, across devices", () => {
    const a = new Y.Doc();
    createFolder(a, { id: 'f', name: 'F', parentId: null });
    setSortMode(a, 'f', 'alpha');
    setSortMode(a, null, 'modified');
    const b = new Y.Doc();
    sync(a, b);
    expect(tree(b).byId.get('f')?.sortMode).toBe('alpha');
    expect(tree(b).rootSortMode).toBe('modified');
  });

  it('deleting a folder keeps its notes, moving them up', () => {
    const doc = new Y.Doc();
    createFolder(doc, { id: 'parent', name: 'Parent', parentId: null });
    createFolder(doc, { id: 'gone', name: 'Gone', parentId: 'parent' });
    createFolder(doc, { id: 'inner', name: 'Inner', parentId: 'gone' });
    registerNote(doc, { id: 'n1', folderId: 'gone' });
    registerNote(doc, { id: 'n2', folderId: 'inner' });

    deleteFolder(doc, 'gone');

    const t = tree(doc);
    expect(t.byId.has('gone')).toBe(false);
    expect(t.byId.has('inner')).toBe(false);
    expect(
      t.byId
        .get('parent')
        ?.notes.map((n) => n.id)
        .sort(),
    ).toEqual(['n1', 'n2']);
  });

  it('a folder moved to Trash with its notes counts them, and its restore names them (PEN-311)', () => {
    const doc = new Y.Doc();
    createFolder(doc, { id: 'gone', name: 'Gone', parentId: null });
    createFolder(doc, { id: 'inner', name: 'Inner', parentId: 'gone' });
    // The app trashed n1 and n2 first: they left the registry. n3 is still filed.
    registerNote(doc, { id: 'n3', folderId: 'inner' });
    deleteFolder(doc, 'gone', null, { trashedNotes: ['n1', 'n2'] });
    const [trashed] = readFolderTrash(doc);
    expect(trashed).toMatchObject({ id: 'gone', notes: 3, folders: 1 });
    const result = restoreFolder(doc, 'gone');
    expect(result.trashedNotes).toEqual(['n1', 'n2']);
    expect(result.notes).toBe(1);
    expect(
      tree(doc)
        .byId.get('inner')
        ?.notes.map((n) => n.id),
    ).toEqual(['n3']);
    // A plain delete names none.
    deleteFolder(doc, 'gone');
    expect(restoreFolder(doc, 'gone').trashedNotes).toEqual([]);
  });

  it('keeps the manual order of the notes it moves up', () => {
    const doc = new Y.Doc();
    createFolder(doc, { id: 'gone', name: 'Gone', parentId: null });
    createFolder(doc, { id: 'sub', name: 'Sub', parentId: 'gone' });
    registerNote(doc, { id: 'top', folderId: null });
    registerNote(doc, { id: 'c', folderId: 'gone', position: 'a1' });
    registerNote(doc, { id: 's', folderId: 'sub', position: 'a0' });
    registerNote(doc, { id: 'a', folderId: 'gone', position: 'a3' });
    registerNote(doc, { id: 'b', folderId: 'gone', position: 'a2' });
    deleteFolder(doc, 'gone');
    expect(tree(doc).notes.map((n) => n.id)).toEqual(['top', 'c', 'b', 'a', 's']);
  });

  it('shows a note moved into a folder deleted concurrently at the top level', () => {
    const a = new Y.Doc();
    createFolder(a, { id: 'f', name: 'F', parentId: null });
    registerNote(a, { id: 'n', folderId: null });
    const b = new Y.Doc();
    sync(a, b);
    deleteFolder(a, 'f');
    moveNote(b, 'n', 'f', 'a0');
    sync(a, b);
    expect(tree(a).notes.map((n) => n.id)).toEqual(['n']);
  });

  describe('folder Trash (T42, A560)', () => {
    const DAY = 24 * 60 * 60 * 1000;

    function garden() {
      const doc = new Y.Doc();
      createFolder(doc, { id: 'home', name: 'Home', parentId: null });
      createFolder(doc, { id: 'garden', name: 'Garden', parentId: 'home', position: 'a5' });
      createFolder(doc, { id: 'beds', name: 'Beds', parentId: 'garden' });
      createFolder(doc, { id: 'seeds', name: 'Seeds', parentId: 'garden' });
      setSortMode(doc, 'garden', 'alpha');
      setSortMode(doc, 'beds', 'modified');
      registerNote(doc, { id: 'plan', folderId: 'garden', position: 'a1' });
      registerNote(doc, { id: 'list', folderId: 'garden', position: 'a2' });
      registerNote(doc, { id: 'north', folderId: 'beds', position: 'a1' });
      registerNote(doc, { id: 'kept', folderId: 'home', position: 'a0' });
      return doc;
    }

    it('keeps a deleted folder in Trash with its subfolders and notes, and restores it all', () => {
      const doc = garden();
      const before = readWorkspace(doc);
      deleteFolder(doc, 'garden', null, {
        now: 1_000,
        by: { label: 'Claude Code', kind: 'agent' },
      });
      expect(
        readWorkspace(doc)
          .folders.map((folder) => folder.id)
          .sort(),
      ).toEqual(['home']);
      expect(readFolderTrash(doc, 2_000)).toEqual([
        {
          id: 'garden',
          name: 'Garden',
          parentId: 'home',
          deletedAt: 1_000,
          deletedBy: { label: 'Claude Code', kind: 'agent' },
          folders: 2,
          notes: 3,
        },
      ]);

      expect(restoreFolder(doc, 'garden')).toEqual({
        restored: true,
        parentGone: false,
        parentId: 'home',
        notes: 3,
        skipped: [],
        trashedNotes: [],
      });
      const after = readWorkspace(doc);
      const sorted = <T extends { id: string }>(items: readonly T[]) =>
        [...items].sort((a, b) => a.id.localeCompare(b.id));
      expect(sorted(after.folders)).toEqual(sorted(before.folders));
      expect(sorted(after.notes)).toEqual(sorted(before.notes));
      expect(readFolderTrash(doc, 2_000)).toEqual([]);
      // Again: it is not in Trash any more.
      expect(restoreFolder(doc, 'garden').restored).toBe(false);
    });

    it('restores the Manual order a folder and its subfolders share with their notes', () => {
      const doc = garden();
      setSortMode(doc, 'garden', 'manual');
      setSortMode(doc, 'beds', 'manual');
      setTogether(doc, 'garden');
      setTogether(doc, 'beds');
      createFolder(doc, { id: 'rows', name: 'Rows', parentId: 'beds' });
      const before = readWorkspace(doc).folders;
      expect(before.filter((folder) => folder.together).map((folder) => folder.id)).toEqual([
        'garden',
        'beds',
      ]);
      deleteFolder(doc, 'garden');
      restoreFolder(doc, 'garden');
      const sorted = <T extends { id: string }>(items: readonly T[]) =>
        [...items].sort((a, b) => a.id.localeCompare(b.id));
      expect(sorted(readWorkspace(doc).folders)).toEqual(sorted(before));
    });

    it('leaves notes moved or deleted since where they are, and says which', () => {
      const doc = garden();
      deleteFolder(doc, 'garden');
      moveNote(doc, 'plan', null, 'z0');
      doc.transact(() => doc.get('notes').deleteAttr('north'));
      const restored = restoreFolder(doc, 'garden');
      expect(restored).toMatchObject({ restored: true, notes: 1 });
      expect([...restored.skipped].sort()).toEqual(['north', 'plan']);
      const notes = new Map(readWorkspace(doc).notes.map((note) => [note.id, note.folderId]));
      expect(notes.get('plan')).toBeNull();
      expect(notes.get('list')).toBe('garden');
      expect(notes.has('north')).toBe(false);
    });

    it('restores at the top level when the folder it was in is gone', () => {
      const doc = garden();
      deleteFolder(doc, 'garden');
      deleteFolder(doc, 'home');
      expect(readFolderTrash(doc).map((entry) => entry.id)).toEqual(
        expect.arrayContaining(['garden', 'home']),
      );
      const restored = restoreFolder(doc, 'garden');
      expect(restored).toMatchObject({ restored: true, parentGone: true });
      expect(readWorkspace(doc).folders.find((folder) => folder.id === 'garden')?.parentId).toBe(
        null,
      );
      // The notes the first delete moved into Home moved again with Home's delete: they stay.
      expect(restored.notes).toBe(0);
      expect(restored.skipped).toHaveLength(3);
    });

    it('syncs: a folder one device deletes, another restores', () => {
      const a = garden();
      const b = new Y.Doc();
      sync(a, b);
      deleteFolder(a, 'garden');
      sync(a, b);
      expect(readFolderTrash(b).map((entry) => entry.id)).toEqual(['garden']);
      restoreFolder(b, 'garden');
      sync(a, b);
      expect(readWorkspace(a).folders.some((folder) => folder.id === 'garden')).toBe(true);
      expect(readFolderTrash(a)).toEqual([]);
    });

    it(`forgets a deleted folder after ${FOLDER_TRASH_DAYS} days`, () => {
      const doc = garden();
      deleteFolder(doc, 'beds', null, { now: 0 });
      expect(readFolderTrash(doc, FOLDER_TRASH_DAYS * DAY - 1)).toHaveLength(1);
      expect(readFolderTrash(doc, FOLDER_TRASH_DAYS * DAY + 1)).toEqual([]);
      // The next delete drops it from the document.
      deleteFolder(doc, 'seeds', null, { now: FOLDER_TRASH_DAYS * DAY + 1 });
      expect([...doc.get('folderTrash').attrEntries()].map(([id]) => id)).toEqual(['seeds']);
    });
  });

  it('keeps per-user settings', () => {
    const a = new Y.Doc();
    setSetting(a, 'u1', 'theme', { name: 'moss', mode: 'dark' });
    setSetting(a, 'u1', 'timeZone', 'America/Chicago');
    setSetting(a, 'u2', 'theme', { name: 'paper', mode: 'light' });
    const b = new Y.Doc();
    sync(a, b);
    setSetting(b, 'u1', 'timeZone', undefined);
    sync(a, b);
    expect(readSettings(a, 'u1')).toEqual({ theme: { name: 'moss', mode: 'dark' } });
    expect(readSettings(a, 'u2')).toEqual({ theme: { name: 'paper', mode: 'light' } });
  });

  it("keeps both devices' first settings when they are written concurrently", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    setSetting(a, 'u1', 'theme', 'moss');
    setSetting(b, 'u1', 'timeZone', 'America/Chicago');
    sync(a, b);
    const expected = { theme: 'moss', timeZone: 'America/Chicago' };
    expect(readSettings(a, 'u1')).toEqual(expected);
    expect(readSettings(b, 'u1')).toEqual(expected);
    expect(readSettings(a, 'u')).toEqual({});
  });

  describe('mergeFolder', () => {
    it('moves notes and subfolders in manual order, merges twin subfolders, and removes source atomically', () => {
      const doc = new Y.Doc();
      createFolder(doc, { id: 'src', name: 'Source', parentId: null, position: 'a0' });
      createFolder(doc, { id: 'dst', name: 'Target', parentId: null, position: 'a1' });
      createFolder(doc, { id: 'src-twin', name: ' Notes ', parentId: 'src', position: 'a0' });
      createFolder(doc, { id: 'src-unique', name: 'Archive', parentId: 'src', position: 'a1' });
      createFolder(doc, { id: 'dst-twin', name: 'notes', parentId: 'dst', position: 'a0' });
      registerNote(doc, { id: 'd1', folderId: 'dst', position: 'a0' });
      registerNote(doc, { id: 's2', folderId: 'src', position: 'a2' });
      registerNote(doc, { id: 's1', folderId: 'src', position: 'a1' });
      registerNote(doc, { id: 'st1', folderId: 'src-twin', position: 'a0' });
      registerNote(doc, { id: 'dt1', folderId: 'dst-twin', position: 'a0' });

      let updates = 0;
      doc.on('update', () => {
        updates += 1;
      });

      expect(mergeFolder(doc, 'src', 'dst')).toBe(true);
      expect(updates).toBe(1);

      const snap = readWorkspace(doc);
      expect(snap.folders.map((f) => f.id).sort()).toEqual(['dst', 'dst-twin', 'src-unique']);
      expect(snap.folders.find((f) => f.id === 'src-unique')?.parentId).toBe('dst');

      const dstNotes = snap.notes
        .filter((n) => n.folderId === 'dst')
        .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))
        .map((n) => n.id);
      expect(dstNotes).toEqual(['d1', 's1', 's2']);

      const twinNotes = snap.notes
        .filter((n) => n.folderId === 'dst-twin')
        .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))
        .map((n) => n.id);
      expect(twinNotes).toEqual(['dt1', 'st1']);
    });

    it('appends notes and subfolders after all children when target has together=true', () => {
      const doc = new Y.Doc();
      createFolder(doc, { id: 'src', name: 'Source', parentId: null, position: 'a0' });
      createFolder(doc, { id: 'dst', name: 'Target', parentId: null, position: 'a1' });
      setTogether(doc, 'dst', true);
      createFolder(doc, { id: 'dst-sub', name: 'Alpha', parentId: 'dst', position: 'a0' });
      registerNote(doc, { id: 'd1', folderId: 'dst', position: 'a5' });
      registerNote(doc, { id: 's1', folderId: 'src', position: 'a0' });
      createFolder(doc, { id: 'src-sub', name: 'Beta', parentId: 'src', position: 'a0' });

      expect(mergeFolder(doc, 'src', 'dst')).toBe(true);
      const snap = readWorkspace(doc);
      const d1Pos = snap.notes.find((n) => n.id === 'd1')!.position;
      const s1Pos = snap.notes.find((n) => n.id === 's1')!.position;
      const subPos = snap.folders.find((f) => f.id === 'src-sub')!.position;
      expect(s1Pos > d1Pos).toBe(true);
      expect(subPos > s1Pos).toBe(true);
    });

    it('refuses self-merge, missing folders, and merging into a descendant without mutating', () => {
      const doc = new Y.Doc();
      createFolder(doc, { id: 'parent', name: 'Parent', parentId: null, position: 'a0' });
      createFolder(doc, { id: 'child', name: 'Child', parentId: 'parent', position: 'a0' });
      registerNote(doc, { id: 'n1', folderId: 'parent', position: 'a0' });

      expect(mergeFolder(doc, 'parent', 'parent')).toBe(false);
      expect(mergeFolder(doc, 'missing', 'parent')).toBe(false);
      expect(mergeFolder(doc, 'parent', 'missing')).toBe(false);
      expect(mergeFolder(doc, 'parent', 'child')).toBe(false);

      const snap = readWorkspace(doc);
      expect(snap.folders.map((f) => f.id).sort()).toEqual(['child', 'parent']);
      expect(snap.notes.find((n) => n.id === 'n1')?.folderId).toBe('parent');
    });
  });
});

describe('deleting a folder whose own parent went on another device', () => {
  it('moves its notes up to the top level, where the tree showed the folder', () => {
    const a = new Y.Doc();
    createFolder(a, { id: 'outer', name: 'Outer', parentId: null });
    const b = new Y.Doc();
    sync(a, b);
    deleteFolder(a, 'outer');
    createFolder(b, { id: 'inner', name: 'Inner', parentId: 'outer' });
    registerNote(b, { id: 'n', folderId: 'inner' });
    sync(a, b);
    deleteFolder(a, 'inner');
    expect(readWorkspace(a).notes).toMatchObject([{ id: 'n', folderId: null }]);
  });
});
