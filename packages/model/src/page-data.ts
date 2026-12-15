/**
 * Structured CRDT storage for Pages (PEN-342 T1, D-PD1): Key-Value entries and field-level
 * Collection records stored in flat top-level Yjs 14 roots (`page-data:kv`, `page-data:shared`,
 * `page-data:records`) so offline edits on Mac, Android, Web/Relay and MCP merge cleanly without
 * nested-container races or JSON corruption.
 *
 * Deterministically serialized as `penmoss-data.json` (`$schema: "penmoss-page-data/v1"`) for Git
 * rendering, History diffs/restore, and Mac `Open In` folder sync. Transparently reads and
 * migrates legacy plain-text `files['penmoss-data.json']` on first CRDT write.
 */
import { ulid } from '@penmoss/core/ids';
import type * as Y from '@y/y';
import { deleteItemFile, readItemText } from './item';

export const PAGE_DATA_SCHEMA = 'penmoss-page-data/v1';
export const PAGE_DATA_FILE = 'penmoss-data.json';
export const LEGACY_DEFAULT_KEY = '$default';

const PAGE_DATA_KV_ROOT = 'page-data:kv';
const PAGE_DATA_SHARED_ROOT = 'page-data:shared';
const PAGE_DATA_RECORDS_ROOT = 'page-data:records';

const MAX_PAGE_DATA_BYTES = 5 * 1024 * 1024;
const MAX_PAGE_DATA_ITEMS = 10_000;
const MAX_PAGE_COLLECTIONS = 64;
const MAX_PAGE_KEY_LENGTH = 200;

const COLLECTION_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const RECORD_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const SEP = '\u001f';
const META_CREATED = '_createdAt';
const META_UPDATED = '_updatedAt';

export class PageDataError extends Error {
  constructor(
    message: string,
    readonly code: 'bad_request' | 'quota_exceeded' | 'not_found',
  ) {
    super(message);
    this.name = 'PageDataError';
  }
}

export interface PageRecord {
  readonly id: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly [field: string]: unknown;
}

export interface PageCollectionQuery {
  readonly where?: Readonly<Record<string, unknown>>;
  readonly sortBy?: string;
  readonly order?: 'asc' | 'desc';
  readonly limit?: number;
  readonly offset?: number;
}

export interface PageDataSnapshot {
  readonly $schema: typeof PAGE_DATA_SCHEMA;
  readonly kv: Readonly<Record<string, unknown>>;
  readonly shared?: Readonly<Record<string, unknown>>;
  readonly collections: Readonly<Record<string, readonly PageRecord[]>>;
}

export interface PageDataStats {
  readonly keyCount: number;
  readonly sharedKeyCount: number;
  readonly collectionCount: number;
  readonly recordCount: number;
  readonly collectionCounts: Readonly<Record<string, number>>;
  readonly bytes: number;
}

export interface PageDataChangeSummary {
  readonly keys: readonly string[];
  readonly sharedKeys: readonly string[];
  readonly collections: readonly string[];
}

function validateKey(key: unknown): string {
  if (
    typeof key !== 'string' ||
    key.length === 0 ||
    key.length > MAX_PAGE_KEY_LENGTH ||
    CONTROL_CHARS_RE.test(key)
  ) {
    throw new PageDataError(
      `Key must be 1–${MAX_PAGE_KEY_LENGTH} printable characters without control characters.`,
      'bad_request',
    );
  }
  return key;
}

function validateCollection(name: unknown): string {
  if (typeof name !== 'string' || !COLLECTION_NAME_RE.test(name)) {
    throw new PageDataError(
      'Collection name must be 1–64 letters, digits, underscores, or hyphens.',
      'bad_request',
    );
  }
  return name;
}

function validateRecordId(id: unknown): string {
  if (typeof id !== 'string' || !RECORD_ID_RE.test(id)) {
    throw new PageDataError('Record ID must be 1–64 safe characters.', 'bad_request');
  }
  return id;
}

function validateField(field: string): void {
  if (
    field.length === 0 ||
    field.length > 128 ||
    field.startsWith('_') ||
    field === 'id' ||
    field === 'createdAt' ||
    field === 'updatedAt' ||
    CONTROL_CHARS_RE.test(field)
  ) {
    throw new PageDataError(
      `Invalid field name “${field}”: cannot be empty, reserved (id, createdAt, updatedAt, _*), or contain control characters.`,
      'bad_request',
    );
  }
}

function encodeJson(value: unknown): string {
  const encoded = JSON.stringify(value === undefined ? null : value);
  if (encoded === undefined) {
    throw new PageDataError('Value must be JSON-serialisable.', 'bad_request');
  }
  return encoded;
}

function decodeJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function kvRoot(doc: Y.Doc, shared = false): Y.Node {
  return doc.get(shared ? PAGE_DATA_SHARED_ROOT : PAGE_DATA_KV_ROOT);
}

function recordsRoot(doc: Y.Doc): Y.Node {
  return doc.get(PAGE_DATA_RECORDS_ROOT);
}

function recordAttrKey(collection: string, id: string, field: string): string {
  return `${collection}${SEP}${id}${SEP}${field}`;
}

function parseRecordAttrKey(raw: string): { collection: string; id: string; field: string } | null {
  const first = raw.indexOf(SEP);
  if (first <= 0) return null;
  const second = raw.indexOf(SEP, first + 1);
  if (second <= first + 1 || second >= raw.length - 1) return null;
  return {
    collection: raw.slice(0, first),
    id: raw.slice(first + 1, second),
    field: raw.slice(second + 1),
  };
}

/** Whether `doc` holds any structured CRDT page-data entries. */
export function hasCrdtPageData(doc: Y.Doc): boolean {
  return (
    kvRoot(doc, false).attrSize > 0 ||
    kvRoot(doc, true).attrSize > 0 ||
    recordsRoot(doc).attrSize > 0
  );
}

/** Parse a legacy `files['penmoss-data.json']` text file if present. */
function readLegacyFile(doc: Y.Doc): PageDataSnapshot | null {
  const raw = readItemText(doc, PAGE_DATA_FILE);
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return normalizeImportedPayload(parsed);
}

function normalizeImportedPayload(parsed: unknown): PageDataSnapshot {
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>)['$schema'] === PAGE_DATA_SCHEMA
  ) {
    const obj = parsed as Record<string, unknown>;
    const kvRaw = obj['kv'];
    const sharedRaw = obj['shared'];
    const colsRaw = obj['collections'];
    const kv: Record<string, unknown> = {};
    if (kvRaw && typeof kvRaw === 'object' && !Array.isArray(kvRaw)) {
      for (const [k, v] of Object.entries(kvRaw as Record<string, unknown>)) {
        if (k.length > 0 && k.length <= MAX_PAGE_KEY_LENGTH && !CONTROL_CHARS_RE.test(k)) {
          kv[k] = v;
        }
      }
    }
    const shared: Record<string, unknown> = {};
    if (sharedRaw && typeof sharedRaw === 'object' && !Array.isArray(sharedRaw)) {
      for (const [k, v] of Object.entries(sharedRaw as Record<string, unknown>)) {
        if (k.length > 0 && k.length <= MAX_PAGE_KEY_LENGTH && !CONTROL_CHARS_RE.test(k)) {
          shared[k] = v;
        }
      }
    }
    const collections: Record<string, PageRecord[]> = {};
    if (colsRaw && typeof colsRaw === 'object' && !Array.isArray(colsRaw)) {
      for (const [name, list] of Object.entries(colsRaw as Record<string, unknown>)) {
        if (!COLLECTION_NAME_RE.test(name) || !Array.isArray(list)) continue;
        const rows: PageRecord[] = [];
        for (const item of list) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          const rec = item as Record<string, unknown>;
          const id =
            typeof rec['id'] === 'string' && RECORD_ID_RE.test(rec['id']) ? rec['id'] : ulid();
          const now = new Date().toISOString();
          const createdAt = typeof rec['createdAt'] === 'string' ? rec['createdAt'] : now;
          const updatedAt = typeof rec['updatedAt'] === 'string' ? rec['updatedAt'] : createdAt;
          const clean: Record<string, unknown> = { id, createdAt, updatedAt };
          for (const [f, v] of Object.entries(rec)) {
            if (f === 'id' || f === 'createdAt' || f === 'updatedAt' || f.startsWith('_')) continue;
            if (f.length > 0 && f.length <= 128 && !CONTROL_CHARS_RE.test(f)) clean[f] = v;
          }
          rows.push(clean as PageRecord);
        }
        collections[name] = rows;
      }
    }
    return {
      $schema: PAGE_DATA_SCHEMA,
      kv,
      ...(Object.keys(shared).length > 0 ? { shared } : {}),
      collections,
    };
  }
  return {
    $schema: PAGE_DATA_SCHEMA,
    kv: { [LEGACY_DEFAULT_KEY]: parsed },
    collections: {},
  };
}

/** Whether `doc` has any page data (CRDT or unmigrated legacy file). */
function hasPageData(doc: Y.Doc): boolean {
  return hasCrdtPageData(doc) || readItemText(doc, PAGE_DATA_FILE) !== null;
}

/**
 * Inside a transaction, migrates any legacy `files['penmoss-data.json']` into CRDT roots and
 * removes the legacy text file so CRDT is the single source of truth.
 */
function migrateLegacyInTx(doc: Y.Doc, origin: unknown): void {
  if (hasCrdtPageData(doc)) {
    if (readItemText(doc, PAGE_DATA_FILE) !== null) {
      deleteItemFile(doc, PAGE_DATA_FILE, origin);
    }
    return;
  }
  const legacy = readLegacyFile(doc);
  if (!legacy) return;
  writeSnapshotInTx(doc, legacy);
  deleteItemFile(doc, PAGE_DATA_FILE, origin);
}

function writeSnapshotInTx(doc: Y.Doc, snap: PageDataSnapshot): void {
  const kv = kvRoot(doc, false);
  for (const [k, v] of Object.entries(snap.kv)) {
    kv.setAttr(k, encodeJson(v));
  }
  if (snap.shared) {
    const sh = kvRoot(doc, true);
    for (const [k, v] of Object.entries(snap.shared)) {
      sh.setAttr(k, encodeJson(v));
    }
  }
  const recs = recordsRoot(doc);
  for (const [col, list] of Object.entries(snap.collections)) {
    for (const row of list) {
      recs.setAttr(recordAttrKey(col, row.id, META_CREATED), encodeJson(row.createdAt));
      recs.setAttr(recordAttrKey(col, row.id, META_UPDATED), encodeJson(row.updatedAt));
      for (const [f, v] of Object.entries(row)) {
        if (f === 'id' || f === 'createdAt' || f === 'updatedAt' || f.startsWith('_')) continue;
        recs.setAttr(recordAttrKey(col, row.id, f), encodeJson(v));
      }
    }
  }
}

function readRecordsMap(doc: Y.Doc): Map<string, Map<string, Record<string, unknown>>> {
  const cols = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [rawKey, rawVal] of recordsRoot(doc).attrEntries()) {
    const parsed = parseRecordAttrKey(String(rawKey));
    if (!parsed) continue;
    let col = cols.get(parsed.collection);
    if (!col) {
      col = new Map();
      cols.set(parsed.collection, col);
    }
    let rec = col.get(parsed.id);
    if (!rec) {
      rec = { id: parsed.id };
      col.set(parsed.id, rec);
    }
    const val = decodeJson(rawVal);
    if (parsed.field === META_CREATED) rec['createdAt'] = typeof val === 'string' ? val : '';
    else if (parsed.field === META_UPDATED) rec['updatedAt'] = typeof val === 'string' ? val : '';
    else rec[parsed.field] = val;
  }
  return cols;
}

function finalizeRecord(raw: Record<string, unknown>): PageRecord {
  const createdAt = typeof raw['createdAt'] === 'string' ? raw['createdAt'] : '';
  const updatedAt = typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : createdAt;
  const out: Record<string, unknown> = {
    id: typeof raw['id'] === 'string' ? raw['id'] : '',
    createdAt,
    updatedAt,
  };
  for (const key of Object.keys(raw).sort()) {
    if (key === 'id' || key === 'createdAt' || key === 'updatedAt') continue;
    out[key] = raw[key];
  }
  return out as PageRecord;
}

/** Reads the complete deterministic page-data snapshot (CRDT or legacy fallback). */
export function readPageData(doc: Y.Doc): PageDataSnapshot {
  if (!hasCrdtPageData(doc)) {
    const legacy = readLegacyFile(doc);
    if (legacy) return legacy;
    return { $schema: PAGE_DATA_SCHEMA, kv: {}, collections: {} };
  }
  const kvEntries: [string, unknown][] = [];
  for (const [k, v] of kvRoot(doc, false).attrEntries()) {
    kvEntries.push([String(k), decodeJson(v)]);
  }
  kvEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const kv = Object.fromEntries(kvEntries);

  const sharedEntries: [string, unknown][] = [];
  for (const [k, v] of kvRoot(doc, true).attrEntries()) {
    sharedEntries.push([String(k), decodeJson(v)]);
  }
  sharedEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const shared = sharedEntries.length > 0 ? Object.fromEntries(sharedEntries) : undefined;

  const colMap = readRecordsMap(doc);
  const collections: Record<string, PageRecord[]> = {};
  for (const colName of [...colMap.keys()].sort()) {
    const rows = [...colMap.get(colName)!.values()]
      .map(finalizeRecord)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (rows.length > 0) collections[colName] = rows;
  }

  return {
    $schema: PAGE_DATA_SCHEMA,
    kv,
    ...(shared ? { shared } : {}),
    collections,
  };
}

/** Deterministic sorted JSON for Git, History, and Mac Open In; null when page has no saved data. */
export function serializePageData(doc: Y.Doc): string | null {
  if (!hasPageData(doc)) return null;
  const snap = readPageData(doc);
  const hasAny =
    Object.keys(snap.kv).length > 0 ||
    (snap.shared !== undefined && Object.keys(snap.shared).length > 0) ||
    Object.keys(snap.collections).length > 0;
  if (!hasAny) return null;
  return `${JSON.stringify(snap, null, 2)}\n`;
}

/** Summary counts and serialized size of the page's data. */
export function pageDataStats(doc: Y.Doc): PageDataStats {
  const snap = readPageData(doc);
  const keyCount = Object.keys(snap.kv).length;
  const sharedKeyCount = snap.shared ? Object.keys(snap.shared).length : 0;
  const collectionCounts: Record<string, number> = {};
  let recordCount = 0;
  for (const [name, rows] of Object.entries(snap.collections)) {
    collectionCounts[name] = rows.length;
    recordCount += rows.length;
  }
  const serialized = serializePageData(doc);
  return {
    keyCount,
    sharedKeyCount,
    collectionCount: Object.keys(collectionCounts).length,
    recordCount,
    collectionCounts,
    bytes: serialized ? new TextEncoder().encode(serialized).byteLength : 0,
  };
}

function assertQuota(doc: Y.Doc): void {
  const stats = pageDataStats(doc);
  if (stats.collectionCount > MAX_PAGE_COLLECTIONS) {
    throw new PageDataError(
      `Page data holds at most ${MAX_PAGE_COLLECTIONS} collections.`,
      'quota_exceeded',
    );
  }
  if (stats.keyCount + stats.sharedKeyCount + stats.recordCount > MAX_PAGE_DATA_ITEMS) {
    throw new PageDataError(
      `Page data holds at most ${MAX_PAGE_DATA_ITEMS} keys and records.`,
      'quota_exceeded',
    );
  }
  if (stats.bytes > MAX_PAGE_DATA_BYTES) {
    throw new PageDataError(
      `Page data holds at most ${Math.round(MAX_PAGE_DATA_BYTES / (1024 * 1024))} MB.`,
      'quota_exceeded',
    );
  }
}

// --- Key-Value Operations ---

export function getPageKv(doc: Y.Doc, key: string, shared = false): unknown {
  validateKey(key);
  if (!hasCrdtPageData(doc)) {
    const legacy = readLegacyFile(doc);
    if (!legacy) return null;
    const bag = shared ? legacy.shared : legacy.kv;
    return bag && Object.prototype.hasOwnProperty.call(bag, key) ? bag[key] : null;
  }
  const root = kvRoot(doc, shared);
  if (!root.hasAttr(key)) return null;
  return decodeJson(root.getAttr(key));
}

export function hasPageKv(doc: Y.Doc, key: string, shared = false): boolean {
  validateKey(key);
  if (!hasCrdtPageData(doc)) {
    const legacy = readLegacyFile(doc);
    if (!legacy) return false;
    const bag = shared ? legacy.shared : legacy.kv;
    return Boolean(bag && Object.prototype.hasOwnProperty.call(bag, key));
  }
  return kvRoot(doc, shared).hasAttr(key);
}

export function listPageKvKeys(doc: Y.Doc, prefix = '', shared = false): string[] {
  if (typeof prefix !== 'string' || prefix.length > MAX_PAGE_KEY_LENGTH) {
    throw new PageDataError('Prefix must be a string.', 'bad_request');
  }
  if (!hasCrdtPageData(doc)) {
    const legacy = readLegacyFile(doc);
    const bag = shared ? legacy?.shared : legacy?.kv;
    return Object.keys(bag ?? {})
      .filter((k) => k.startsWith(prefix))
      .sort();
  }
  const out: string[] = [];
  for (const [k] of kvRoot(doc, shared).attrEntries()) {
    const name = String(k);
    if (name.startsWith(prefix)) out.push(name);
  }
  return out.sort();
}

export function setPageKv(
  doc: Y.Doc,
  key: string,
  value: unknown,
  options: { readonly shared?: boolean; readonly origin?: unknown } = {},
): void {
  const cleanKey = validateKey(key);
  const encoded = encodeJson(value);
  const shared = options.shared ?? false;
  const origin = options.origin ?? null;
  const root = kvRoot(doc, shared);
  const hadBefore = root.hasAttr(cleanKey);
  const prevRaw: unknown = hadBefore ? root.getAttr(cleanKey) : undefined;
  doc.transact(() => {
    migrateLegacyInTx(doc, origin);
    root.setAttr(cleanKey, encoded);
  }, origin);
  try {
    assertQuota(doc);
  } catch (err) {
    // Roll back on quota failure so invalid oversized state is never persisted.
    doc.transact(() => {
      if (hadBefore) root.setAttr(cleanKey, prevRaw);
      else root.deleteAttr(cleanKey);
    }, origin);
    throw err;
  }
}

export function deletePageKv(
  doc: Y.Doc,
  key: string,
  options: { readonly shared?: boolean; readonly origin?: unknown } = {},
): boolean {
  const cleanKey = validateKey(key);
  const shared = options.shared ?? false;
  const origin = options.origin ?? null;
  let existed = false;
  doc.transact(() => {
    migrateLegacyInTx(doc, origin);
    const root = kvRoot(doc, shared);
    if (root.hasAttr(cleanKey)) {
      root.deleteAttr(cleanKey);
      existed = true;
    }
  }, origin);
  return existed;
}

// --- Collection Operations ---

export function listPageCollections(doc: Y.Doc): string[] {
  const snap = readPageData(doc);
  return Object.keys(snap.collections).sort();
}

export function getPageRecord(doc: Y.Doc, collection: string, id: string): PageRecord | null {
  const col = validateCollection(collection);
  const recId = validateRecordId(id);
  const snap = readPageData(doc);
  const rows = snap.collections[col];
  if (!rows) return null;
  return rows.find((r) => r.id === recId) ?? null;
}

export function listPageRecords(
  doc: Y.Doc,
  collection: string,
  query: PageCollectionQuery = {},
): PageRecord[] {
  const col = validateCollection(collection);
  const snap = readPageData(doc);
  let rows = [...(snap.collections[col] ?? [])];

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
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new PageDataError('Record fields must be an object.', 'bad_request');
  }
  const id = options.id !== undefined ? validateRecordId(options.id) : ulid();
  const entries: [string, string][] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'id' || k === 'createdAt' || k === 'updatedAt') continue;
    validateField(k);
    entries.push([k, encodeJson(v)]);
  }
  const now = options.now ?? new Date().toISOString();
  const origin = options.origin ?? null;
  const recs = recordsRoot(doc);
  doc.transact(() => {
    migrateLegacyInTx(doc, origin);
    recs.setAttr(recordAttrKey(col, id, META_CREATED), encodeJson(now));
    recs.setAttr(recordAttrKey(col, id, META_UPDATED), encodeJson(now));
    for (const [k, encoded] of entries) {
      recs.setAttr(recordAttrKey(col, id, k), encoded);
    }
  }, origin);
  try {
    assertQuota(doc);
  } catch (err) {
    doc.transact(() => {
      recs.deleteAttr(recordAttrKey(col, id, META_CREATED));
      recs.deleteAttr(recordAttrKey(col, id, META_UPDATED));
      for (const [k] of entries) recs.deleteAttr(recordAttrKey(col, id, k));
    }, origin);
    throw err;
  }
  return getPageRecord(doc, col, id)!;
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
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new PageDataError('Patch must be an object.', 'bad_request');
  }
  const existing = getPageRecord(doc, col, recId);
  if (!existing) {
    throw new PageDataError(`No record “${recId}” in collection “${col}”.`, 'not_found');
  }
  const ops: { field: string; encoded: string | null }[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'id' || k === 'createdAt' || k === 'updatedAt') continue;
    validateField(k);
    ops.push({ field: k, encoded: v === undefined ? null : encodeJson(v) });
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
    recs.setAttr(recordAttrKey(col, recId, META_UPDATED), encodeJson(now));
    for (const op of ops) {
      const ak = recordAttrKey(col, recId, op.field);
      if (op.encoded === null) recs.deleteAttr(ak);
      else recs.setAttr(ak, op.encoded);
    }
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
  return getPageRecord(doc, col, recId)!;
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
  const prefix = `${col}${SEP}${recId}${SEP}`;
  let removed = false;
  doc.transact(() => {
    migrateLegacyInTx(doc, origin);
    const recs = recordsRoot(doc);
    const toDelete: string[] = [];
    for (const [k] of recs.attrEntries()) {
      const s = String(k);
      if (s.startsWith(prefix)) toDelete.push(s);
    }
    for (const k of toDelete) {
      recs.deleteAttr(k);
      removed = true;
    }
  }, origin);
  return removed;
}

export function clearPageData(doc: Y.Doc, origin: unknown = null): void {
  doc.transact(() => {
    for (const root of [kvRoot(doc, false), kvRoot(doc, true), recordsRoot(doc)]) {
      const keys = [...root.attrEntries()].map(([k]) => String(k));
      for (const k of keys) root.deleteAttr(k);
    }
    if (readItemText(doc, PAGE_DATA_FILE) !== null) {
      deleteItemFile(doc, PAGE_DATA_FILE, origin);
    }
  }, origin);
}

/** Batch atomic CRDT mutation (used by MCP `write_page_data`). */
export function applyPageDataBatch(
  doc: Y.Doc,
  input: {
    readonly clear?: boolean;
    readonly set?: Readonly<Record<string, unknown>>;
    readonly delete?: readonly string[];
    readonly sharedSet?: Readonly<Record<string, unknown>>;
    readonly sharedDelete?: readonly string[];
    readonly collection?: {
      readonly name: string;
      readonly add?: readonly Readonly<Record<string, unknown>>[];
      readonly update?: readonly {
        readonly id: string;
        readonly patch: Readonly<Record<string, unknown>>;
      }[];
      readonly delete?: readonly string[];
    };
  },
  origin: unknown = null,
): { readonly addedIds: string[] } {
  const addedIds: string[] = [];
  const beforeSnap = readPageData(doc);
  const now = new Date().toISOString();

  // Validate everything upfront before mutating.
  if (input.set) {
    for (const [k, v] of Object.entries(input.set)) {
      validateKey(k);
      encodeJson(v);
    }
  }
  if (input.delete) for (const k of input.delete) validateKey(k);
  if (input.sharedSet) {
    for (const [k, v] of Object.entries(input.sharedSet)) {
      validateKey(k);
      encodeJson(v);
    }
  }
  if (input.sharedDelete) for (const k of input.sharedDelete) validateKey(k);
  if (input.collection) {
    validateCollection(input.collection.name);
    for (const row of input.collection.add ?? []) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new PageDataError('Each added record must be an object.', 'bad_request');
      }
      for (const [f, v] of Object.entries(row)) {
        if (f === 'id' || f === 'createdAt' || f === 'updatedAt') continue;
        validateField(f);
        encodeJson(v);
      }
    }
    const existingIds = new Set(
      (input.clear ? [] : (beforeSnap.collections[input.collection.name] ?? [])).map((r) => r.id),
    );
    for (const row of input.collection.add ?? []) {
      if (typeof row['id'] === 'string' && RECORD_ID_RE.test(row['id'])) {
        existingIds.add(row['id']);
      }
    }
    for (const upd of input.collection.update ?? []) {
      validateRecordId(upd.id);
      if (!existingIds.has(upd.id)) {
        throw new PageDataError(
          `No record “${upd.id}” in collection “${input.collection.name}”.`,
          'not_found',
        );
      }
      if (!upd.patch || typeof upd.patch !== 'object' || Array.isArray(upd.patch)) {
        throw new PageDataError('Each record patch must be an object.', 'bad_request');
      }
      for (const [f, v] of Object.entries(upd.patch)) {
        if (f === 'id' || f === 'createdAt' || f === 'updatedAt') continue;
        validateField(f);
        if (v !== undefined) encodeJson(v);
      }
    }
    for (const id of input.collection.delete ?? []) validateRecordId(id);
  }

  doc.transact(() => {
    if (input.clear) {
      for (const root of [kvRoot(doc, false), kvRoot(doc, true), recordsRoot(doc)]) {
        const keys = [...root.attrEntries()].map(([k]) => String(k));
        for (const k of keys) root.deleteAttr(k);
      }
      if (readItemText(doc, PAGE_DATA_FILE) !== null) {
        deleteItemFile(doc, PAGE_DATA_FILE, origin);
      }
    } else {
      migrateLegacyInTx(doc, origin);
    }
    if (input.set) {
      const kv = kvRoot(doc, false);
      for (const [k, v] of Object.entries(input.set)) kv.setAttr(k, encodeJson(v));
    }
    if (input.delete) {
      const kv = kvRoot(doc, false);
      for (const k of input.delete) kv.deleteAttr(k);
    }
    if (input.sharedSet) {
      const sh = kvRoot(doc, true);
      for (const [k, v] of Object.entries(input.sharedSet)) sh.setAttr(k, encodeJson(v));
    }
    if (input.sharedDelete) {
      const sh = kvRoot(doc, true);
      for (const k of input.sharedDelete) sh.deleteAttr(k);
    }
    if (input.collection) {
      const col = input.collection.name;
      const recs = recordsRoot(doc);
      for (const row of input.collection.add ?? []) {
        const id =
          typeof row['id'] === 'string' && RECORD_ID_RE.test(row['id']) ? row['id'] : ulid();
        addedIds.push(id);
        recs.setAttr(recordAttrKey(col, id, META_CREATED), encodeJson(now));
        recs.setAttr(recordAttrKey(col, id, META_UPDATED), encodeJson(now));
        for (const [f, v] of Object.entries(row)) {
          if (f === 'id' || f === 'createdAt' || f === 'updatedAt') continue;
          recs.setAttr(recordAttrKey(col, id, f), encodeJson(v));
        }
      }
      for (const upd of input.collection.update ?? []) {
        const prefix = `${col}${SEP}${upd.id}${SEP}`;
        let exists = false;
        for (const [k] of recs.attrEntries()) {
          if (String(k).startsWith(prefix)) {
            exists = true;
            break;
          }
        }
        if (!exists) {
          throw new PageDataError(`No record “${upd.id}” in collection “${col}”.`, 'not_found');
        }
        recs.setAttr(recordAttrKey(col, upd.id, META_UPDATED), encodeJson(now));
        for (const [f, v] of Object.entries(upd.patch)) {
          if (f === 'id' || f === 'createdAt' || f === 'updatedAt') continue;
          const ak = recordAttrKey(col, upd.id, f);
          if (v === undefined) recs.deleteAttr(ak);
          else recs.setAttr(ak, encodeJson(v));
        }
      }
      for (const id of input.collection.delete ?? []) {
        const prefix = `${col}${SEP}${id}${SEP}`;
        const toDelete: string[] = [];
        for (const [k] of recs.attrEntries()) {
          const s = String(k);
          if (s.startsWith(prefix)) toDelete.push(s);
        }
        for (const k of toDelete) recs.deleteAttr(k);
      }
    }
  }, origin);

  try {
    assertQuota(doc);
  } catch (err) {
    // Restore previous snapshot on quota breach.
    doc.transact(() => {
      for (const root of [kvRoot(doc, false), kvRoot(doc, true), recordsRoot(doc)]) {
        const keys = [...root.attrEntries()].map(([k]) => String(k));
        for (const k of keys) root.deleteAttr(k);
      }
      writeSnapshotInTx(doc, beforeSnap);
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
    for (const root of [kvRoot(doc, false), kvRoot(doc, true), recordsRoot(doc)]) {
      const keys = [...root.attrEntries()].map(([k]) => String(k));
      for (const k of keys) root.deleteAttr(k);
    }
    writeSnapshotInTx(doc, snap);
    if (readItemText(doc, PAGE_DATA_FILE) !== null) {
      deleteItemFile(doc, PAGE_DATA_FILE, origin);
    }
  }, origin);
  try {
    assertQuota(doc);
  } catch (err) {
    doc.transact(() => {
      for (const root of [kvRoot(doc, false), kvRoot(doc, true), recordsRoot(doc)]) {
        const keys = [...root.attrEntries()].map(([k]) => String(k));
        for (const k of keys) root.deleteAttr(k);
      }
      writeSnapshotInTx(doc, beforeSnap);
    }, origin);
    throw err;
  }
  return true;
}

/** Copies CRDT page-data between documents (copy item, move notebook, restore version). */
export function copyPageData(from: Y.Doc, to: Y.Doc, origin: unknown = null): void {
  if (!hasCrdtPageData(from)) return;
  to.transact(() => {
    for (const rootName of [PAGE_DATA_KV_ROOT, PAGE_DATA_SHARED_ROOT, PAGE_DATA_RECORDS_ROOT]) {
      const src = from.get(rootName);
      const dst = to.get(rootName);
      for (const [k, v] of src.attrEntries()) {
        dst.setAttr(String(k), v);
      }
    }
  }, origin);
}

/** Restores CRDT page-data of `doc` to match `version` (History's Restore). */
export function restorePageData(doc: Y.Doc, version: Y.Doc, origin: unknown = null): void {
  doc.transact(() => {
    for (const rootName of [PAGE_DATA_KV_ROOT, PAGE_DATA_SHARED_ROOT, PAGE_DATA_RECORDS_ROOT]) {
      const src = version.get(rootName);
      const dst = doc.get(rootName);
      const keep = new Set<string>();
      for (const [k, v] of src.attrEntries()) {
        const key = String(k);
        keep.add(key);
        if (dst.getAttr(key) !== v) dst.setAttr(key, v);
      }
      for (const [k] of [...dst.attrEntries()]) {
        const key = String(k);
        if (!keep.has(key)) dst.deleteAttr(key);
      }
    }
  }, origin);
}

/** Diffs two snapshots (before/after) to report which keys and collections changed. */
export function diffPageData(
  before: PageDataSnapshot,
  after: PageDataSnapshot,
): PageDataChangeSummary | null {
  const keys = new Set<string>();
  const sharedKeys = new Set<string>();
  const collections = new Set<string>();

  const diffRecord = (
    a: Readonly<Record<string, unknown>> | undefined,
    b: Readonly<Record<string, unknown>> | undefined,
    out: Set<string>,
  ) => {
    const all = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
    for (const k of all) {
      if (!deepEqual(a?.[k], b?.[k])) out.add(k);
    }
  };
  diffRecord(before.kv, after.kv, keys);
  diffRecord(before.shared, after.shared, sharedKeys);

  const allCols = new Set([...Object.keys(before.collections), ...Object.keys(after.collections)]);
  for (const col of allCols) {
    if (!deepEqual(before.collections[col], after.collections[col])) collections.add(col);
  }

  if (keys.size === 0 && sharedKeys.size === 0 && collections.size === 0) return null;
  return {
    keys: [...keys].sort(),
    sharedKeys: [...sharedKeys].sort(),
    collections: [...collections].sort(),
  };
}

/** Converts a collection's records to RFC-4180 CSV (for Page Data… Export CSV and CLI `--csv`). */
export function collectionToCsv(records: readonly PageRecord[]): string {
  if (records.length === 0) return '';
  const extraFields = new Set<string>();
  for (const rec of records) {
    for (const key of Object.keys(rec)) {
      if (key !== 'id' && key !== 'createdAt' && key !== 'updatedAt') extraFields.add(key);
    }
  }
  const columns = ['id', 'createdAt', 'updatedAt', ...[...extraFields].sort()];
  const cell = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [columns.map(cell).join(',')];
  for (const rec of records) {
    lines.push(columns.map((col) => cell(rec[col])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const sa = typeof a === 'string' ? a : JSON.stringify(a);
  const sb = typeof b === 'string' ? b : JSON.stringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  const oa = a as Record<string, unknown>;
  const ob = b as Record<string, unknown>;
  const ka = Object.keys(oa);
  const kb = Object.keys(ob);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(ob, k) && deepEqual(oa[k], ob[k]));
}
