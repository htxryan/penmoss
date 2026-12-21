import { ulid } from '@penmoss/core/ids';
import type * as Y from '@y/y';
import { deleteItemFile, readItemText } from '../item';
import { assertQuota, getPageDataIndex } from './quota';
import {
  deleteRecordInTx,
  patchRecordInTx,
  prepareRecordFields,
  prepareRecordPatch,
  putRecordInTx,
  type EncodedRecordField,
  type EncodedRecordPatchOp,
} from './records';
import {
  clearCrdtRootsInTx,
  migrateLegacyInTx,
  normalizeImportedPayload,
  readLegacyFile,
  readPageData,
  writeSnapshotInTx,
} from './snapshot';
import {
  encodeJson,
  hasCrdtPageData,
  kvRoot,
  META_CREATED,
  META_UPDATED,
  PAGE_DATA_FILE,
  PageDataError,
  RECORD_ID_RE,
  recordAttrKey,
  recordsRoot,
  validateCollection,
  validateKey,
  validateRecordId,
  type PageDataBatchInput,
  type PageDataSnapshot,
} from './types';

interface SavedAttr {
  readonly had: boolean;
  readonly raw: unknown;
}

function saveAttr(root: Y.Node, map: Map<string, SavedAttr>, key: string): void {
  if (!map.has(key)) map.set(key, { had: root.hasAttr(key), raw: root.getAttr(key) });
}

function restoreAttrs(root: Y.Node, map: Map<string, SavedAttr>): void {
  for (const [k, prev] of map) {
    if (prev.had) root.setAttr(k, prev.raw);
    else root.deleteAttr(k);
  }
}

export function clearPageData(doc: Y.Doc, origin: unknown = null): void {
  doc.transact(() => {
    clearCrdtRootsInTx(doc);
    if (readItemText(doc, PAGE_DATA_FILE) !== null) {
      deleteItemFile(doc, PAGE_DATA_FILE, origin);
    }
  }, origin);
}

/** Batch atomic CRDT mutation (used by MCP `write_page_data`). */
export function applyPageDataBatch(
  doc: Y.Doc,
  input: PageDataBatchInput,
  origin: unknown = null,
): { readonly addedIds: string[] } {
  const addedIds: string[] = [];
  const now = new Date().toISOString();
  const hasCrdt = hasCrdtPageData(doc);
  const useFullRollback = Boolean(input.clear) || !hasCrdt;
  let beforeSnap: PageDataSnapshot | null = null;
  if (useFullRollback) beforeSnap = readPageData(doc);

  // Validate and pre-encode everything upfront before mutating.
  const kvWrites: [string, string][] = [];
  if (input.set) {
    for (const [k, v] of Object.entries(input.set)) {
      kvWrites.push([validateKey(k), encodeJson(v)]);
    }
  }
  const kvDeletes = (input.delete ?? []).map(validateKey);

  const sharedWrites: [string, string][] = [];
  if (input.sharedSet) {
    for (const [k, v] of Object.entries(input.sharedSet)) {
      sharedWrites.push([validateKey(k), encodeJson(v)]);
    }
  }
  const sharedDeletes = (input.sharedDelete ?? []).map(validateKey);

  let colName: string | null = null;
  const colAdds: { id: string; entries: EncodedRecordField[] }[] = [];
  const colUpdates: { id: string; ops: EncodedRecordPatchOp[] }[] = [];
  const colDeletes: string[] = [];

  if (input.collection) {
    colName = validateCollection(input.collection.name);
    const addedSet = new Set<string>();
    for (const row of input.collection.add ?? []) {
      const entries = prepareRecordFields(row, 'Each added record must be an object.');
      const id = typeof row['id'] === 'string' && RECORD_ID_RE.test(row['id']) ? row['id'] : ulid();
      colAdds.push({ id, entries });
      addedSet.add(id);
    }

    const legacyIds =
      !input.clear && !hasCrdt
        ? new Set((readLegacyFile(doc)?.collections[colName] ?? []).map((r) => r.id))
        : null;
    const index = !input.clear && hasCrdt ? getPageDataIndex(doc) : null;

    for (const upd of input.collection.update ?? []) {
      const id = validateRecordId(upd.id);
      const exists =
        addedSet.has(id) ||
        (index !== null && index.hasRecord(colName, id)) ||
        (legacyIds !== null && legacyIds.has(id));
      if (!exists) {
        throw new PageDataError(`No record “${id}” in collection “${colName}”.`, 'not_found');
      }
      const ops = prepareRecordPatch(upd.patch, 'Each record patch must be an object.');
      colUpdates.push({ id, ops });
    }
    for (const id of input.collection.delete ?? []) colDeletes.push(validateRecordId(id));
  }

  // Targeted rollback state for the common non-clear CRDT path: O(batch size), never O(page).
  const savedKv = new Map<string, SavedAttr>();
  const savedShared = new Map<string, SavedAttr>();
  const savedRecs = new Map<string, SavedAttr>();
  const kv = kvRoot(doc, false);
  const sh = kvRoot(doc, true);
  const recs = recordsRoot(doc);

  if (!useFullRollback) {
    for (const [k] of kvWrites) saveAttr(kv, savedKv, k);
    for (const k of kvDeletes) saveAttr(kv, savedKv, k);
    for (const [k] of sharedWrites) saveAttr(sh, savedShared, k);
    for (const k of sharedDeletes) saveAttr(sh, savedShared, k);
    if (colName !== null) {
      const index = getPageDataIndex(doc);
      for (const add of colAdds) {
        for (const existingKey of index.recordAttrKeys(colName, add.id)) {
          saveAttr(recs, savedRecs, existingKey);
        }
        saveAttr(recs, savedRecs, recordAttrKey(colName, add.id, META_CREATED));
        saveAttr(recs, savedRecs, recordAttrKey(colName, add.id, META_UPDATED));
        for (const { field } of add.entries) {
          saveAttr(recs, savedRecs, recordAttrKey(colName, add.id, field));
        }
      }
      for (const upd of colUpdates) {
        saveAttr(recs, savedRecs, recordAttrKey(colName, upd.id, META_UPDATED));
        for (const op of upd.ops) {
          saveAttr(recs, savedRecs, recordAttrKey(colName, upd.id, op.field));
        }
      }
      for (const id of colDeletes) {
        for (const existingKey of index.recordAttrKeys(colName, id)) {
          saveAttr(recs, savedRecs, existingKey);
        }
      }
    }
  }

  doc.transact(() => {
    let scanDeletes: boolean;
    if (input.clear) {
      clearCrdtRootsInTx(doc);
      if (readItemText(doc, PAGE_DATA_FILE) !== null) {
        deleteItemFile(doc, PAGE_DATA_FILE, origin);
      }
      scanDeletes = true;
    } else {
      scanDeletes = migrateLegacyInTx(doc, origin);
    }
    for (const [k, encoded] of kvWrites) kv.setAttr(k, encoded);
    for (const k of kvDeletes) kv.deleteAttr(k);
    for (const [k, encoded] of sharedWrites) sh.setAttr(k, encoded);
    for (const k of sharedDeletes) sh.deleteAttr(k);
    if (colName !== null) {
      const addedKeysById = new Map<string, string[]>();
      for (const add of colAdds) {
        addedIds.push(add.id);
        putRecordInTx(recs, colName, add.id, add.entries, now);
        if (colDeletes.length > 0) {
          const keys = addedKeysById.get(add.id) ?? [];
          keys.push(
            recordAttrKey(colName, add.id, META_CREATED),
            recordAttrKey(colName, add.id, META_UPDATED),
          );
          for (const { field } of add.entries) keys.push(recordAttrKey(colName, add.id, field));
          addedKeysById.set(add.id, keys);
        }
      }
      for (const upd of colUpdates) {
        patchRecordInTx(recs, colName, upd.id, upd.ops, now);
        if (colDeletes.length > 0) {
          const keys = addedKeysById.get(upd.id) ?? [];
          keys.push(recordAttrKey(colName, upd.id, META_UPDATED));
          for (const op of upd.ops) {
            if (op.encoded !== null) keys.push(recordAttrKey(colName, upd.id, op.field));
          }
          addedKeysById.set(upd.id, keys);
        }
      }
      for (const id of colDeletes) {
        deleteRecordInTx(doc, colName, id, {
          scan: scanDeletes,
          extraKeys: addedKeysById.get(id),
        });
      }
    }
  }, origin);

  try {
    assertQuota(doc);
  } catch (err) {
    doc.transact(() => {
      if (useFullRollback) {
        clearCrdtRootsInTx(doc);
        if (beforeSnap) writeSnapshotInTx(doc, beforeSnap);
      } else {
        restoreAttrs(kv, savedKv);
        restoreAttrs(sh, savedShared);
        restoreAttrs(recs, savedRecs);
      }
    }, origin);
    throw err;
  }

  return { addedIds };
}

/** Replaces page-data from a JSON string (e.g., Mac `Open In` folder edits to `penmoss-data.json`). */
export function importPageDataJson(doc: Y.Doc, jsonText: string, origin: unknown = null): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return false;
  }
  const beforeSnap = readPageData(doc);
  const snap = normalizeImportedPayload(parsed);
  doc.transact(() => {
    clearCrdtRootsInTx(doc);
    writeSnapshotInTx(doc, snap);
    if (readItemText(doc, PAGE_DATA_FILE) !== null) {
      deleteItemFile(doc, PAGE_DATA_FILE, origin);
    }
  }, origin);
  try {
    assertQuota(doc);
  } catch (err) {
    doc.transact(() => {
      clearCrdtRootsInTx(doc);
      writeSnapshotInTx(doc, beforeSnap);
    }, origin);
    throw err;
  }
  return true;
}
