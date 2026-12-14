import { describe, expect, it } from 'vitest';
import * as Y from '@y/y';
import { initNote, readIdentity, readKey, setKey } from '../src/note';
import { readNoteState, renderNote } from '../src/markdown';
import { noteFields } from '../src/note-fields';
import { createYjs14Replica } from '../src/yjs14';
import { copyNote, fillRecord, recordFromDoc, toMeta } from '../src/records';
import { createFolder, raiseFolderKeyFloor, readWorkspace, setFolderKeys } from '../src/workspace';
import { deleteFolder, restoreFolder } from '../src/workspace-trash';

describe('model note keys and folder counters', () => {
  it('stores, reads, renders, and backfills note keys while omitting keys on copy', () => {
    const doc = new Y.Doc();
    initNote(
      doc,
      {
        id: '01M9R161CP2ZMBVHZ9J10J21CJ',
        key: 'pen-42',
        created: '2026-12-14T00:00:00Z',
        kind: 'note',
      },
      'Auto keys',
    );
    expect(readKey(doc)).toBe('PEN-42');
    expect(readIdentity(doc).key).toBe('PEN-42');

    const rendered = renderNote(readNoteState(doc), '01M9R161CP2ZMBVHZ9J10J21CJ', 0);
    const fmLines = rendered.markdown.split('\n');
    expect(fmLines[0]).toBe('---');
    expect(fmLines[1]).toBe('id: 01M9R161CP2ZMBVHZ9J10J21CJ');
    expect(fmLines[2]).toBe('key: PEN-42');

    const replica = createYjs14Replica(doc);
    expect(noteFields('01M9R161CP2ZMBVHZ9J10J21CJ', replica).key).toBe('PEN-42');

    const rec = recordFromDoc('01M9R161CP2ZMBVHZ9J10J21CJ', doc, { unsynced: false });
    expect(rec.key).toBe('PEN-42');
    expect(toMeta(rec).key).toBe('PEN-42');

    const stale = { ...rec, valuesVersion: 3 };
    delete (stale as { key?: string }).key;
    const filled = fillRecord(stale);
    expect(filled.key).toBe('PEN-42');

    const copied = copyNote(rec.update, { title: 'Auto keys copy' });
    expect(copied.key).toBeUndefined();

    setKey(doc, 'PEN-99');
    expect(readKey(doc)).toBe('PEN-99');
    setKey(doc, null);
    expect(readKey(doc)).toBeNull();
  });

  it('persists folder key counter config across trash and restore and raises floor monotonically', () => {
    const ws = new Y.Doc();
    createFolder(ws, { id: 'f1', name: 'Plan', parentId: null });
    setFolderKeys(ws, 'f1', { prefix: 'pen', floor: 340, inherit: true });
    let snap = readWorkspace(ws);
    expect(snap.folders[0]).toMatchObject({ keyPrefix: 'PEN', keyFloor: 340 });

    raiseFolderKeyFloor(ws, 'f1', 300);
    expect(readWorkspace(ws).folders[0]?.keyFloor).toBe(340);
    raiseFolderKeyFloor(ws, 'f1', 350);
    expect(readWorkspace(ws).folders[0]?.keyFloor).toBe(350);

    deleteFolder(ws, 'f1', { now: 1000 });
    expect(readWorkspace(ws).folders).toHaveLength(0);
    restoreFolder(ws, 'f1');
    snap = readWorkspace(ws);
    expect(snap.folders[0]).toMatchObject({ id: 'f1', keyPrefix: 'PEN', keyFloor: 350 });

    setFolderKeys(ws, 'f1', { prefix: null });
    expect(readWorkspace(ws).folders[0]?.keyPrefix).toBeUndefined();
  });
});
