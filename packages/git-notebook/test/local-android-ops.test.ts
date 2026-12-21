/**
 * Domain operations moved behind `LocalNotebook` for the Android engine RPC boundary (PEN-413):
 * rich note moves, restore-into-folder, trash listing, folder trash/restore, purge, AI settings,
 * ordered threads, tag descriptions, property options, and SHA-256 attachment lookup/keep.
 */
import { sha256Hex } from '@penmoss/core/attachments';
import { ulid } from '@penmoss/core/ids';
import { setTitle } from '@penmoss/model/note';
import { readWorkspace } from '@penmoss/model/workspace';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { LocalError, LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

async function setup() {
  const nb = testNotebook();
  const clone = await nb.open('Phone', { create: true });
  const notebook = new LocalNotebook(clone.ops, nb.clock);
  return { nb, clone, notebook };
}

async function refusal(run: () => unknown): Promise<LocalError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof LocalError) return error;
    throw error;
  }
  throw new Error('expected a LocalError refusal');
}

describe('LocalNotebook domain ops for Android engine (PEN-413)', () => {
  it('moves notes with fromFolderId preconditions, sibling placement, fallback folders, and trash refusal', async () => {
    const { nb, clone, notebook } = await setup();
    const f1 = ulid(nb.clock());
    const f2 = ulid(nb.clock() + 1);
    notebook.createFolder({ id: f1, name: 'Inbox', parentId: null });
    notebook.createFolder({ id: f2, name: 'Work', parentId: null });

    const a = notebook.create({ title: 'A', markdown: 'a', folderId: f1 }).reply.id;
    const b = notebook.create({ title: 'B', markdown: 'b', folderId: f2 }).reply.id;
    const c = notebook.create({ title: 'C', markdown: 'c', folderId: f2 }).reply.id;

    // Precondition mismatch refuses with 409 note_moved.
    const movedErr = await refusal(() =>
      notebook.moveNote(a, { folderId: f2, fromFolderId: null }),
    );
    expect(movedErr.status).toBe(409);
    expect(movedErr.code).toBe('note_moved');

    // Moving before C places A between B and C.
    expect(notebook.moveNote(a, { folderId: f2, fromFolderId: f1, place: { before: c } })).toEqual({
      id: a,
      folderId: f2,
    });
    const inWork = readWorkspace(clone.ops.workspace)
      .notes.filter((n) => n.folderId === f2)
      .sort((x, y) => (x.position < y.position ? -1 : 1))
      .map((n) => n.id);
    expect(inWork).toEqual([b, a, c]);

    // Trashed note refuses with 409 in_trash.
    notebook.trash(a);
    const trashErr = await refusal(() => notebook.moveNote(a, { folderId: f1 }));
    expect(trashErr.status).toBe(409);
    expect(trashErr.code).toBe('in_trash');

    // Missing target folder refuses with 422 folder_not_found.
    const missingFolder = ulid(nb.clock() + 2);
    const missingErr = await refusal(() => notebook.moveNote(b, { folderId: missingFolder }));
    expect(missingErr.status).toBe(422);
    expect(missingErr.code).toBe('folder_not_found');

    // Unregistered note filed into a deleted folder falls back to its surviving parent when fallback=true.
    const child = ulid(nb.clock() + 3);
    notebook.createFolder({ id: child, name: 'Child', parentId: f1 });
    notebook.deleteFolder(child);
    const rawId = ulid(nb.clock() + 4);
    const rawDoc = new Y.Doc();
    setTitle(rawDoc, 'Unfiled');
    clone.engine.replica.adopt(rawId, Y.encodeStateAsUpdate(rawDoc));
    rawDoc.destroy();
    expect(notebook.moveNote(rawId, { folderId: child, fallback: true })).toEqual({
      id: rawId,
      folderId: f1,
    });
  });

  it('restores a note into an explicit folder, lists Trash newest first, and purges idempotently', async () => {
    const { nb, notebook } = await setup();
    const f1 = ulid(nb.clock());
    const f2 = ulid(nb.clock() + 1);
    notebook.createFolder({ id: f1, name: 'One', parentId: null });
    notebook.createFolder({ id: f2, name: 'Two', parentId: null });

    const n1 = notebook.create({ title: 'Older', markdown: 'old', folderId: f1 }).reply.id;
    const n2 = notebook.create({ title: 'Newer', markdown: 'new', folderId: f1 }).reply.id;
    notebook.trash(n1);
    nb.tick(5_000);
    notebook.trash(n2);

    const trashed = notebook.listTrash();
    expect(trashed.map((n) => n.id)).toEqual([n2, n1]);
    expect(trashed[0]!.deletedAt).toBeGreaterThan(trashed[1]!.deletedAt);

    // Restore n1 directly into f2.
    expect(notebook.restore(n1, f2)).toEqual({ id: n1, restored: true, folderId: f2 });
    expect(notebook.describe(n1)?.folderId).toBe(f2);

    // Purge n2 idempotently; unknown note throws 404 note_not_found.
    expect(notebook.purge(n2)).toEqual({ id: n2, purged: true });
    expect(notebook.purge(n2)).toEqual({ id: n2, purged: false });
    expect(notebook.listTrash()).toEqual([]);
    const missing = await refusal(() => notebook.purge(ulid(nb.clock() + 99)));
    expect(missing.status).toBe(404);
    expect(missing.code).toBe('note_not_found');
  });

  it('lists folder Trash and restores a trashed folder with its notes', async () => {
    const { nb, notebook } = await setup();
    const folderId = ulid(nb.clock());
    notebook.createFolder({ id: folderId, name: 'Projects', parentId: null });
    const noteId = notebook.create({ title: 'Spec', markdown: 'hi', folderId }).reply.id;

    notebook.deleteFolder(folderId, [noteId]);
    const inTrash = notebook.folderTrash();
    expect(inTrash).toHaveLength(1);
    expect(inTrash[0]!.id).toBe(folderId);
    expect(inTrash[0]!.notes).toBeGreaterThanOrEqual(1);

    const restored = notebook.restoreFolder(folderId);
    expect(restored.restored).toBe(true);
    expect(restored.notes).toBe(1);
    expect(notebook.folderTrash()).toEqual([]);
  });

  it('reads and writes AI Descriptions settings for notebook and folder', async () => {
    const { nb, notebook } = await setup();
    const folderId = ulid(nb.clock());
    notebook.createFolder({ id: folderId, name: 'Private', parentId: null });

    expect(notebook.aiSetting()).toEqual({ value: 'inherit' });
    expect(notebook.setAiSetting('on')).toEqual({ value: 'on' });
    expect(notebook.aiSetting()).toEqual({ value: 'on' });
    expect(notebook.setAiSetting('inherit')).toEqual({ value: 'inherit' });

    expect(notebook.aiSetting(folderId)).toEqual({ value: 'inherit' });
    expect(notebook.setAiSetting('off', folderId)).toEqual({ value: 'off' });
    expect(notebook.aiSetting(folderId)).toEqual({ value: 'off' });

    const badValue = await refusal(() => notebook.setAiSetting('maybe'));
    expect(badValue.status).toBe(400);
    const missingFolder = await refusal(() => notebook.aiSetting(ulid(nb.clock() + 5)));
    expect(missingFolder.status).toBe(404);
    expect(missingFolder.code).toBe('folder_not_found');
  });

  it('returns orderedThreads, sets tag descriptions, and adds property options', async () => {
    const { notebook } = await setup();
    const id = notebook.create({ title: 'Doc', markdown: 'Alpha beta gamma' }).reply.id;
    notebook.changeComments(id, { op: 'create', body: 'Note comment' });
    const ordered = notebook.orderedThreads(id);
    expect(ordered).toHaveLength(1);
    expect(ordered[0]!.thread.comments[0]!.body).toBe('Note comment');

    expect(notebook.setTagDescription('#Work', 'Work notes')).toEqual({
      tag: 'work',
      description: 'Work notes',
    });
    expect(notebook.setTagDescription('work', '')).toEqual({ tag: 'work', description: null });
    const badTag = await refusal(() => notebook.setTagDescription('   ', 'x'));
    expect(badTag.status).toBe(400);

    notebook.setPropertySchema({
      name: 'status',
      type: 'select',
      options: [{ value: 'Open', colour: 'blue' }],
    });
    const added = notebook.addPropertyOptions('status', ['Open', 'Done']);
    expect(added.added).toBe(true);
    expect(added.schema?.options?.map((o) => o.value)).toEqual(['Open', 'Done']);
  });

  it('keeps attachments with hash checks and reads attachments by SHA-256 from store or branch head', async () => {
    const { nb, clone, notebook } = await setup();
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
    const sha = await sha256Hex(bytes);

    const kept = await notebook.keepAttachment(sha, bytes, 'png');
    expect(kept).toEqual({ sha256: sha, path: `attachments/${sha}.png` });
    expect(await notebook.attachmentBySha(sha)).toEqual(bytes);
    notebook.create({ title: 'Pic', markdown: `![pic](${kept.path})` });

    const badHash = await refusal(() => notebook.keepAttachment('0'.repeat(64), bytes, 'png'));
    expect(badHash.status).toBe(400);
    expect(badHash.code).toBe('hash_mismatch');

    // Sync to branch, open a second clone with empty attachment cache, read from branch head + cache writeback.
    await clone.engine.sync();
    const second = await nb.open('Second');
    const secondNb = new LocalNotebook(second.ops, nb.clock);
    await second.engine.sync();
    expect(await secondNb.attachmentBySha(sha)).toEqual(bytes);
    expect(await second.engine.storage.readAttachment(`${sha}.png`)).toEqual(bytes);
  });
});
