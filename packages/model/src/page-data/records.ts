import { ulid } from '@penmoss/core/ids';
import type * as Y from '@y/y';
import { assertQuota, getPageDataIndex } from './quota';
import { migrateLegacyInTx, readLegacyFile } from './snapshot';
import {
  compareValues,
  deepEqual,
  encodeJson,
  finalizeRecord,
  hasCrdtPageData,
  META_CREATED,
  META_UPDATED,
  PageDataError,
  recordAttrKey,
  recordsRoot,
  SEP,
  validateCollection,
  validateField,
  validateRecordId,
  type PageCollectionQuery,
  type PageRecord,
} from './types';

export interface EncodedRecordField {
  readonly field: string;
  readonly encoded: string;
}

export interface EncodedRecordPatchOp {
  readonly field: string;
  readonly encoded: string | null;
}

export function prepareRecordFields(
  fields: Readonly<Record<string, unknown>>,
  errorMessage = 'Record fields must be an object.',
): EncodedRecordField[] {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new PageDataError(errorMessage, 'bad_request');
  }
  const entries: EncodedRecordField[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'id' || k === 'createdAt' || k === 'updatedAt') continue;
    validateField(k);
    entries.push({ field: k, encoded: encodeJson(v) });
  }
  return entries;
}

export function prepareRecordPatch(
  patch: Readonly<Record<string, unknown>>,
  errorMessage = 'Patch must be an object.',
): EncodedRecordPatchOp[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new PageDataError(errorMessage, 'bad_request');
  }
  const ops: EncodedRecordPatchOp[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'id' || k === 'createdAt' || k === 'updatedAt') continue;
    validateField(k);
    ops.push({ field: k, encoded: v === undefined ? null : encodeJson(v) });
  }
  return ops;
}

/**
 * Shared in-transaction helper writing a record's metadata and fields (reused by batches). Fields
 * left of a deleted record with this id, by an edit made as it was deleted, go first.
 */
export function putRecordInTx(
  doc: Y.Doc,
  collection: string,
  id: string,
  entries: readonly EncodedRecordField[],
  now: string,
): void {
  const recs = recordsRoot(doc);
  const index = getPageDataIndex(doc);
  if (!index.hasRecord(collection, id)) {
    for (const key of index.recordAttrKeys(collection, id)) recs.deleteAttr(key);
  }
  const encodedNow = encodeJson(now);
  recs.setAttr(recordAttrKey(collection, id, META_CREATED), encodedNow);
  recs.setAttr(recordAttrKey(collection, id, META_UPDATED), encodedNow);
  for (const { field, encoded } of entries) {
    recs.setAttr(recordAttrKey(collection, id, field), encoded);
  }
}

/** Shared in-transaction helper patching a record's updatedAt and fields (reused by batches). */
export function patchRecordInTx(
  recs: Y.Node,
  collection: string,
  id: string,
  ops: readonly EncodedRecordPatchOp[],
  now: string,
): void {
  recs.setAttr(recordAttrKey(collection, id, META_UPDATED), encodeJson(now));
  for (const op of ops) {
    const ak = recordAttrKey(collection, id, op.field);
    if (op.encoded === null) recs.deleteAttr(ak);
    else recs.setAttr(ak, op.encoded);
  }
}

/** Shared in-transaction helper deleting every attribute of one record (reused by batches). */
export function deleteRecordInTx(
  doc: Y.Doc,
  collection: string,
  id: string,
  options: { readonly scan?: boolean; readonly extraKeys?: readonly string[] | undefined } = {},
): boolean {
  const recs = recordsRoot(doc);
  if (options.scan) {
    const prefix = `${collection}${SEP}${id}${SEP}`;
    const toDelete: string[] = [];
    for (const [k] of recs.attrEntries()) {
      const s = String(k);
      if (s.startsWith(prefix)) toDelete.push(s);
    }
    for (const k of toDelete) recs.deleteAttr(k);
    return toDelete.length > 0;
  }
  const attrKeys = new Set(getPageDataIndex(doc).recordAttrKeys(collection, id));
  if (options.extraKeys) {
    for (const k of options.extraKeys) attrKeys.add(k);
  }
  let removed = false;
  for (const k of attrKeys) {
    if (recs.hasAttr(k)) {
      recs.deleteAttr(k);
      removed = true;
    }
  }
  return removed;
}

export function listPageCollections(doc: Y.Doc): string[] {
  if (!hasCrdtPageData(doc)) {
    const legacy = readLegacyFile(doc);
    return Object.keys(legacy?.collections ?? {}).sort();
  }
  return getPageDataIndex(doc).listCollections();
}

export function getPageRecord(doc: Y.Doc, collection: string, id: string): PageRecord | null {
  const col = validateCollection(collection);
  const recId = validateRecordId(id);
  if (!hasCrdtPageData(doc)) {
    const legacy = readLegacyFile(doc);
    const rows = legacy?.collections[col];
    return rows ? (rows.find((r) => r.id === recId) ?? null) : null;
  }
  return getPageDataIndex(doc).getRecord(col, recId);
}

export function listPageRecords(
  doc: Y.Doc,
  collection: string,
  query: PageCollectionQuery = {},
): PageRecord[] {
  const col = validateCollection(collection);
  let rows: PageRecord[];
  if (!hasCrdtPageData(doc)) {
    const legacy = readLegacyFile(doc);
    rows = [...(legacy?.collections[col] ?? [])];
  } else {
    rows = getPageDataIndex(doc).listRecords(col);
  }

  if (query.where && typeof query.where === 'object') {
    const filters = Object.entries(query.where);
    rows = rows.filter((row) => filters.every(([k, expected]) => deepEqual(row[k], expected)));
  }

  const sortBy = query.sortBy ?? 'createdAt';
  const dir = query.order === 'desc' ? -1 : 1;
  rows.sort(
    (a, b) => compareValues(a[sortBy], b[sortBy]) * dir || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

  const offset =
    typeof query.offset === 'number' && query.offset > 0 ? Math.floor(query.offset) : 0;
  const limit =
    typeof query.limit === 'number' && query.limit >= 0 ? Math.floor(query.limit) : undefined;
  return limit === undefined ? rows.slice(offset) : rows.slice(offset, offset + limit);
}

export function addPageRecord(
  doc: Y.Doc,
  collection: string,
  fields: Readonly<Record<string, unknown>>,
  options: { readonly id?: string; readonly now?: string; readonly origin?: unknown } = {},
): PageRecord {
  const col = validateCollection(collection);
  const id = options.id !== undefined ? validateRecordId(options.id) : ulid();
  const entries = prepareRecordFields(fields);
  const now = options.now ?? new Date().toISOString();
  const origin = options.origin ?? null;
  const recs = recordsRoot(doc);
  const touchedKeys = [META_CREATED, META_UPDATED, ...entries.map((e) => e.field)].map((f) =>
    recordAttrKey(col, id, f),
  );
  const prevState = new Map<string, { had: boolean; raw: unknown }>();
  for (const ak of touchedKeys) {
    prevState.set(ak, { had: recs.hasAttr(ak), raw: recs.getAttr(ak) });
  }
  const existedBefore = hasCrdtPageData(doc) && getPageDataIndex(doc).hasRecord(col, id);
  doc.transact(() => {
    migrateLegacyInTx(doc, origin);
    putRecordInTx(doc, col, id, entries, now);
  }, origin);
  try {
    assertQuota(doc);
  } catch (err) {
    doc.transact(() => {
      for (const [ak, prev] of prevState) {
        if (prev.had) recs.setAttr(ak, prev.raw);
        else recs.deleteAttr(ak);
      }
    }, origin);
    throw err;
  }
  // If we overwrote an existing record with extra fields not in `fields`, read from the O(1) index.
  if (existedBefore) return getPageDataIndex(doc).getRecord(col, id)!;
  const raw: Record<string, unknown> = { id, createdAt: now, updatedAt: now };
  for (const { field, encoded } of entries) {
    raw[field] = JSON.parse(encoded) as unknown;
  }
  return finalizeRecord(raw);
}

export function updatePageRecord(
  doc: Y.Doc,
  collection: string,
  id: string,
  patch: Readonly<Record<string, unknown>>,
  options: { readonly now?: string; readonly origin?: unknown } = {},
): PageRecord {
  const col = validateCollection(collection);
  const recId = validateRecordId(id);
  const ops = prepareRecordPatch(patch);
  const existing = getPageRecord(doc, col, recId);
  if (!existing) {
    throw new PageDataError(`No record “${recId}” in collection “${col}”.`, 'not_found');
  }
  const now = options.now ?? new Date().toISOString();
  const origin = options.origin ?? null;
  const recs = recordsRoot(doc);
  const prevState = new Map<string, { had: boolean; raw: unknown }>();
  const recordKeys = [META_UPDATED, ...ops.map((o) => o.field)].map((f) =>
    recordAttrKey(col, recId, f),
  );
  for (const ak of recordKeys) {
    prevState.set(ak, { had: recs.hasAttr(ak), raw: recs.getAttr(ak) });
  }
  doc.transact(() => {
    migrateLegacyInTx(doc, origin);
    patchRecordInTx(recs, col, recId, ops, now);
  }, origin);
  try {
    assertQuota(doc);
  } catch (err) {
    doc.transact(() => {
      for (const [ak, prev] of prevState) {
        if (prev.had) recs.setAttr(ak, prev.raw);
        else recs.deleteAttr(ak);
      }
    }, origin);
    throw err;
  }
  const updated: Record<string, unknown> = { ...existing, updatedAt: now };
  for (const op of ops) {
    if (op.encoded === null) delete updated[op.field];
    else updated[op.field] = JSON.parse(op.encoded) as unknown;
  }
  return finalizeRecord(updated);
}

export function deletePageRecord(
  doc: Y.Doc,
  collection: string,
  id: string,
  options: { readonly origin?: unknown } = {},
): boolean {
  const col = validateCollection(collection);
  const recId = validateRecordId(id);
  const origin = options.origin ?? null;
  let removed = false;
  doc.transact(() => {
    const migrated = migrateLegacyInTx(doc, origin);
    removed = deleteRecordInTx(doc, col, recId, { scan: migrated });
  }, origin);
  return removed;
}
