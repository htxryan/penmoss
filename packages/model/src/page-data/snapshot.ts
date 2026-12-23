import { ulid } from '@penmoss/core/ids';
import type * as Y from '@y/y';
import { deleteItemFile, readItemText } from '../item';
import {
  COLLECTION_NAME_RE,
  CONTROL_CHARS_RE,
  decodeJson,
  deepEqual,
  encodeJson,
  finalizeRecord,
  hasCrdtPageData,
  hasPageData,
  kvRoot,
  LEGACY_DEFAULT_KEY,
  MAX_PAGE_KEY_LENGTH,
  META_CREATED,
  META_UPDATED,
  PAGE_DATA_FILE,
  PAGE_DATA_KV_ROOT,
  PAGE_DATA_RECORDS_ROOT,
  PAGE_DATA_SCHEMA,
  PAGE_DATA_SHARED_ROOT,
  parseRecordAttrKey,
  RECORD_ID_RE,
  recordAttrKey,
  recordsRoot,
  type PageDataChangeSummary,
  type PageDataSnapshot,
  type PageRecord,
} from './types';

/** Parse a legacy `files['penmoss-data.json']` text file if present. */
export function readLegacyFile(doc: Y.Doc): PageDataSnapshot | null {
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

export function normalizeImportedPayload(parsed: unknown): PageDataSnapshot {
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

/** Deletes every attribute from the three CRDT page-data roots inside a transaction. */
export function clearCrdtRootsInTx(doc: Y.Doc): void {
  for (const root of [kvRoot(doc, false), kvRoot(doc, true), recordsRoot(doc)]) {
    const keys = [...root.attrEntries()].map(([k]) => String(k));
    for (const k of keys) root.deleteAttr(k);
  }
}

/**
 * Inside a transaction, migrates any legacy `files['penmoss-data.json']` into CRDT roots and
 * removes the legacy text file so CRDT is the single source of truth.
 * Returns true if legacy data was migrated in this transaction.
 */
export function migrateLegacyInTx(doc: Y.Doc, origin: unknown): boolean {
  if (hasCrdtPageData(doc)) {
    if (readItemText(doc, PAGE_DATA_FILE) !== null) {
      deleteItemFile(doc, PAGE_DATA_FILE, origin);
    }
    return false;
  }
  const legacy = readLegacyFile(doc);
  if (!legacy) return false;
  writeSnapshotInTx(doc, legacy);
  deleteItemFile(doc, PAGE_DATA_FILE, origin);
  return true;
}

/** Every attribute a snapshot is, by root. */
function snapshotAttrs(
  snap: PageDataSnapshot,
): readonly (readonly [root: string, attrs: ReadonlyMap<string, string>])[] {
  const encoded = (bag: Readonly<Record<string, unknown>>) =>
    new Map(Object.entries(bag).map(([key, value]) => [key, encodeJson(value)]));
  const records = new Map<string, string>();
  for (const [col, list] of Object.entries(snap.collections)) {
    for (const row of list) {
      records.set(recordAttrKey(col, row.id, META_CREATED), encodeJson(row.createdAt));
      records.set(recordAttrKey(col, row.id, META_UPDATED), encodeJson(row.updatedAt));
      for (const [f, v] of Object.entries(row)) {
        if (f === 'id' || f === 'createdAt' || f === 'updatedAt' || f.startsWith('_')) continue;
        records.set(recordAttrKey(col, row.id, f), encodeJson(v));
      }
    }
  }
  return [
    [PAGE_DATA_KV_ROOT, encoded(snap.kv)],
    [PAGE_DATA_SHARED_ROOT, encoded(snap.shared ?? {})],
    [PAGE_DATA_RECORDS_ROOT, records],
  ];
}

export function writeSnapshotInTx(doc: Y.Doc, snap: PageDataSnapshot): void {
  for (const [name, attrs] of snapshotAttrs(snap)) {
    const root = doc.get(name);
    for (const [key, value] of attrs) root.setAttr(key, value);
  }
}

/**
 * Makes the page's data `snap`, writing only what differs: what another device changed meanwhile
 * in the rest is merged, not written over.
 */
export function replaceSnapshotInTx(doc: Y.Doc, snap: PageDataSnapshot): void {
  for (const [name, attrs] of snapshotAttrs(snap)) {
    const root = doc.get(name);
    for (const [key] of [...root.attrEntries()]) {
      if (!attrs.has(String(key))) root.deleteAttr(String(key));
    }
    for (const [key, value] of attrs) if (root.getAttr(key) !== value) root.setAttr(key, value);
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
      // Without a created time it is what an edit left of a record deleted elsewhere (quota.ts).
      .filter((record) => record['createdAt'] !== undefined)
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
