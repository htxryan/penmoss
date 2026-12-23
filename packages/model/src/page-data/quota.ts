import type * as Y from '@y/y';
import { readLegacyFile, serializePageData } from './snapshot';
import {
  decodeJson,
  finalizeRecord,
  hasCrdtPageData,
  kvRoot,
  MAX_PAGE_COLLECTIONS,
  MAX_PAGE_DATA_BYTES,
  MAX_PAGE_DATA_ITEMS,
  META_CREATED,
  META_UPDATED,
  parseRecordAttrKey,
  recordAttrKey,
  recordsRoot,
  PageDataError,
  type PageDataStats,
  type PageRecord,
} from './types';

// Fixed JSON byte lengths matching `JSON.stringify(snap, null, 2) + '\n'`.
const OUTER_HEADER_BYTES = 39; // '{\n  "$schema": "penmoss-page-data/v1",\n'
const OUTER_FOOTER_BYTES = 2; // '}\n'
const KV_EMPTY_BYTES = 12; // '  "kv": {},\n'
const KV_OPEN_CLOSE_BYTES = 16; // '  "kv": {\n' (10) + '\n  },\n' (6)
const SHARED_OPEN_CLOSE_BYTES = 20; // '  "shared": {\n' (14) + '\n  },\n' (6)
const COLS_EMPTY_BYTES = 20; // '  "collections": {}\n'
const COLS_OPEN_CLOSE_BYTES = 24; // '  "collections": {\n' (19) + '\n  }\n' (5)
const COL_SHELL_BYTES = 14; // '    ' (4) + ': [\n' (4) + '\n    ]' (6)
const REC_SHELL_BYTES = 76; // '      {\n        "id": ,\n        "createdAt": ,\n        "updatedAt": \n      }'
const EMPTY_STRING_JSON_BYTES = 2; // '""'

function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function prettyValueBytes(raw: unknown, indent: number): number {
  const val = decodeJson(raw);
  if (val === null) return 4;
  if (typeof val === 'boolean') return val ? 4 : 5;
  if (typeof val === 'number') return JSON.stringify(val).length;
  if (typeof val === 'string') return utf8Length(JSON.stringify(val));
  const pretty = JSON.stringify(val, null, 2);
  let newlines = 0;
  for (let i = 0; i < pretty.length; i += 1) {
    if (pretty.charCodeAt(i) === 10) newlines += 1;
  }
  return utf8Length(pretty) + newlines * indent;
}

function kvEntryBytes(key: string, raw: unknown): number {
  // '    ' (4) + JSON.stringify(key) + ': ' (2) + prettyValueBytes(raw, 4)
  return 6 + utf8Length(JSON.stringify(key)) + prettyValueBytes(raw, 4);
}

function recordFieldBytes(field: string, raw: unknown): number {
  // ',\n        ' (10) + JSON.stringify(field) + ': ' (2) + prettyValueBytes(raw, 8)
  return 12 + utf8Length(JSON.stringify(field)) + prettyValueBytes(raw, 8);
}

interface FieldEntry {
  raw: unknown;
  bytes: number;
}

interface RecordEntry {
  readonly id: string;
  readonly idBytes: number;
  hasCreated: boolean;
  createdVal: string;
  createdBytes: number;
  hasUpdated: boolean;
  updatedVal: string;
  updatedBytes: number;
  readonly fields: Map<string, FieldEntry>;
  fieldsBytes: number;
  totalBytes: number;
}

interface CollectionEntry {
  readonly nameBytes: number;
  /** Every record with an attribute, those left of a deleted one (`hasCreated` false) too. */
  readonly records: Map<string, RecordEntry>;
  /** How many of them are records: what is listed, counted and written out. */
  shown: number;
  totalRecordBytes: number;
  totalBytes: number;
}

/**
 * A record's bytes as written out; none for what an offline edit leaves of a record deleted on
 * another device at the same time. Every write of a whole record gives it a created time, so one
 * without is the edit's few fields, and the deletion stands.
 */
function recordTotalBytes(rec: RecordEntry): number {
  if (!rec.hasCreated) return 0;
  const effectiveUpdatedBytes = rec.hasUpdated ? rec.updatedBytes : rec.createdBytes;
  return REC_SHELL_BYTES + rec.idBytes + rec.createdBytes + effectiveUpdatedBytes + rec.fieldsBytes;
}

function collectionTotalBytes(col: CollectionEntry): number {
  const count = col.shown;
  if (count === 0) return 0;
  return COL_SHELL_BYTES + col.nameBytes + col.totalRecordBytes + (count - 1) * 2;
}

function toPageRecord(rec: RecordEntry): PageRecord {
  const createdAt = rec.hasCreated ? rec.createdVal : '';
  const updatedAt = rec.hasUpdated ? rec.updatedVal : createdAt;
  const raw: Record<string, unknown> = { id: rec.id, createdAt, updatedAt };
  for (const [field, entry] of rec.fields) {
    raw[field] = decodeJson(entry.raw);
  }
  return finalizeRecord(raw);
}

/**
 * Per-doc incremental index of CRDT page data. Stays synchronized on every local or remote
 * Yjs transaction via `afterTransaction`, keeping quota checks, stats, single-record reads,
 * and record deletion O(1) / O(fields) instead of scanning the entire page.
 */
export class PageDataIndex {
  private readonly kvBytes = new Map<string, number>();
  private kvTotalBytes = 0;

  private readonly sharedBytes = new Map<string, number>();
  private sharedTotalBytes = 0;

  private readonly collections = new Map<string, CollectionEntry>();
  /** Collections with a record in them. */
  private shownCollections = 0;
  private recordCount = 0;
  private allCollectionsBytes = 0;

  private readonly kvNode: Y.Node;
  private readonly sharedNode: Y.Node;
  private readonly recordsNode: Y.Node;

  constructor(doc: Y.Doc) {
    this.kvNode = kvRoot(doc, false);
    this.sharedNode = kvRoot(doc, true);
    this.recordsNode = recordsRoot(doc);

    for (const [k, v] of this.kvNode.attrEntries()) {
      this.setKvEntry(false, String(k), v);
    }
    for (const [k, v] of this.sharedNode.attrEntries()) {
      this.setKvEntry(true, String(k), v);
    }
    for (const [k, v] of this.recordsNode.attrEntries()) {
      this.syncRecordAttr(String(k), true, v);
    }

    const onAfterTx = (tr: Y.Transaction) => {
      const kvChanged = tr.changed.get(this.kvNode);
      if (kvChanged) {
        for (const key of kvChanged) {
          if (typeof key !== 'string') continue;
          if (this.kvNode.hasAttr(key)) this.setKvEntry(false, key, this.kvNode.getAttr(key));
          else this.deleteKvEntry(false, key);
        }
      }
      const sharedChanged = tr.changed.get(this.sharedNode);
      if (sharedChanged) {
        for (const key of sharedChanged) {
          if (typeof key !== 'string') continue;
          if (this.sharedNode.hasAttr(key)) {
            this.setKvEntry(true, key, this.sharedNode.getAttr(key));
          } else {
            this.deleteKvEntry(true, key);
          }
        }
      }
      const recChanged = tr.changed.get(this.recordsNode);
      if (recChanged) {
        for (const rawKey of recChanged) {
          if (typeof rawKey !== 'string') continue;
          const present = this.recordsNode.hasAttr(rawKey);
          this.syncRecordAttr(rawKey, present, present ? this.recordsNode.getAttr(rawKey) : null);
        }
      }
    };

    doc.on('afterTransaction', onAfterTx);
    doc.on('destroy', () => {
      doc.off('afterTransaction', onAfterTx);
      indices.delete(doc);
    });
  }

  private setKvEntry(shared: boolean, key: string, raw: unknown): void {
    const map = shared ? this.sharedBytes : this.kvBytes;
    const prev = map.get(key) ?? 0;
    const next = kvEntryBytes(key, raw);
    map.set(key, next);
    if (shared) this.sharedTotalBytes += next - prev;
    else this.kvTotalBytes += next - prev;
  }

  private deleteKvEntry(shared: boolean, key: string): void {
    const map = shared ? this.sharedBytes : this.kvBytes;
    const prev = map.get(key);
    if (prev === undefined) return;
    map.delete(key);
    if (shared) this.sharedTotalBytes -= prev;
    else this.kvTotalBytes -= prev;
  }

  private syncRecordAttr(rawKey: string, present: boolean, rawVal: unknown): void {
    const parsed = parseRecordAttrKey(rawKey);
    if (!parsed) return;
    const { collection: colName, id, field } = parsed;

    let col = this.collections.get(colName);
    if (!present && !col) return;
    if (!col) {
      col = {
        nameBytes: utf8Length(JSON.stringify(colName)),
        records: new Map(),
        shown: 0,
        totalRecordBytes: 0,
        totalBytes: 0,
      };
      this.collections.set(colName, col);
    }

    const oldColBytes = col.totalBytes;
    let rec = col.records.get(id);
    if (!present && !rec) return;
    if (!rec) {
      rec = {
        id,
        idBytes: utf8Length(JSON.stringify(id)),
        hasCreated: false,
        createdVal: '',
        createdBytes: EMPTY_STRING_JSON_BYTES,
        hasUpdated: false,
        updatedVal: '',
        updatedBytes: EMPTY_STRING_JSON_BYTES,
        fields: new Map(),
        fieldsBytes: 0,
        totalBytes: 0,
      };
      col.records.set(id, rec);
    }

    const oldRecBytes = rec.totalBytes;
    const wasShown = rec.hasCreated;
    if (field === META_CREATED) {
      if (present) {
        const val = decodeJson(rawVal);
        const text = typeof val === 'string' ? val : '';
        rec.hasCreated = true;
        rec.createdVal = text;
        rec.createdBytes = utf8Length(JSON.stringify(text));
      } else {
        rec.hasCreated = false;
        rec.createdVal = '';
        rec.createdBytes = EMPTY_STRING_JSON_BYTES;
      }
    } else if (field === META_UPDATED) {
      if (present) {
        const val = decodeJson(rawVal);
        const text = typeof val === 'string' ? val : '';
        rec.hasUpdated = true;
        rec.updatedVal = text;
        rec.updatedBytes = utf8Length(JSON.stringify(text));
      } else {
        rec.hasUpdated = false;
        rec.updatedVal = '';
        rec.updatedBytes = EMPTY_STRING_JSON_BYTES;
      }
    } else {
      const prev = rec.fields.get(field);
      if (present) {
        const nextBytes = recordFieldBytes(field, rawVal);
        rec.fields.set(field, { raw: rawVal, bytes: nextBytes });
        rec.fieldsBytes += nextBytes - (prev?.bytes ?? 0);
      } else if (prev) {
        rec.fields.delete(field);
        rec.fieldsBytes -= prev.bytes;
      }
    }

    if (rec.hasCreated !== wasShown) {
      const more = rec.hasCreated ? 1 : -1;
      if (col.shown === 0) this.shownCollections += 1;
      col.shown += more;
      if (col.shown === 0) this.shownCollections -= 1;
      this.recordCount += more;
    }
    rec.totalBytes = recordTotalBytes(rec);
    col.totalRecordBytes += rec.totalBytes - oldRecBytes;
    if (!rec.hasCreated && !rec.hasUpdated && rec.fields.size === 0) col.records.delete(id);

    col.totalBytes = collectionTotalBytes(col);
    this.allCollectionsBytes += col.totalBytes - oldColBytes;
    if (col.records.size === 0) this.collections.delete(colName);
  }

  get collectionCount(): number {
    return this.shownCollections;
  }

  get totalItems(): number {
    return this.kvBytes.size + this.sharedBytes.size + this.recordCount;
  }

  serializedBytes(): number {
    const k = this.kvBytes.size;
    const s = this.sharedBytes.size;
    const c = this.shownCollections;
    if (k === 0 && s === 0 && c === 0) return 0;

    let bytes = OUTER_HEADER_BYTES + OUTER_FOOTER_BYTES;
    bytes += k === 0 ? KV_EMPTY_BYTES : KV_OPEN_CLOSE_BYTES + this.kvTotalBytes + (k - 1) * 2;
    if (s > 0) bytes += SHARED_OPEN_CLOSE_BYTES + this.sharedTotalBytes + (s - 1) * 2;
    bytes +=
      c === 0 ? COLS_EMPTY_BYTES : COLS_OPEN_CLOSE_BYTES + this.allCollectionsBytes + (c - 1) * 2;
    return bytes;
  }

  stats(): PageDataStats {
    const collectionCounts: Record<string, number> = {};
    for (const name of this.listCollections()) {
      collectionCounts[name] = this.collections.get(name)!.shown;
    }
    return {
      keyCount: this.kvBytes.size,
      sharedKeyCount: this.sharedBytes.size,
      collectionCount: this.shownCollections,
      recordCount: this.recordCount,
      collectionCounts,
      bytes: this.serializedBytes(),
    };
  }

  listCollections(): string[] {
    return [...this.collections]
      .filter(([, col]) => col.shown > 0)
      .map(([name]) => name)
      .sort();
  }

  hasRecord(collection: string, id: string): boolean {
    return this.collections.get(collection)?.records.get(id)?.hasCreated ?? false;
  }

  getRecord(collection: string, id: string): PageRecord | null {
    const rec = this.collections.get(collection)?.records.get(id);
    return rec?.hasCreated ? toPageRecord(rec) : null;
  }

  listRecords(collection: string): PageRecord[] {
    const col = this.collections.get(collection);
    if (!col) return [];
    const rows: PageRecord[] = [];
    for (const rec of col.records.values()) if (rec.hasCreated) rows.push(toPageRecord(rec));
    return rows;
  }

  recordAttrKeys(collection: string, id: string): string[] {
    const rec = this.collections.get(collection)?.records.get(id);
    if (!rec) return [];
    const keys: string[] = [];
    if (rec.hasCreated) keys.push(recordAttrKey(collection, id, META_CREATED));
    if (rec.hasUpdated) keys.push(recordAttrKey(collection, id, META_UPDATED));
    for (const field of rec.fields.keys()) keys.push(recordAttrKey(collection, id, field));
    return keys;
  }
}

const indices = new WeakMap<Y.Doc, PageDataIndex>();

export function getPageDataIndex(doc: Y.Doc): PageDataIndex {
  let index = indices.get(doc);
  if (!index) {
    index = new PageDataIndex(doc);
    indices.set(doc, index);
  }
  return index;
}

/** Summary counts and serialized size of the page's data. */
export function pageDataStats(doc: Y.Doc): PageDataStats {
  if (!hasCrdtPageData(doc)) {
    const legacy = readLegacyFile(doc);
    if (!legacy) {
      return {
        keyCount: 0,
        sharedKeyCount: 0,
        collectionCount: 0,
        recordCount: 0,
        collectionCounts: {},
        bytes: 0,
      };
    }
    const collectionCounts: Record<string, number> = {};
    let recordCount = 0;
    for (const [name, rows] of Object.entries(legacy.collections)) {
      collectionCounts[name] = rows.length;
      recordCount += rows.length;
    }
    const serialized = serializePageData(doc);
    return {
      keyCount: Object.keys(legacy.kv).length,
      sharedKeyCount: legacy.shared ? Object.keys(legacy.shared).length : 0,
      collectionCount: Object.keys(collectionCounts).length,
      recordCount,
      collectionCounts,
      bytes: serialized ? utf8Length(serialized) : 0,
    };
  }
  return getPageDataIndex(doc).stats();
}

export function assertQuota(doc: Y.Doc): void {
  const index = getPageDataIndex(doc);
  if (index.collectionCount > MAX_PAGE_COLLECTIONS) {
    throw new PageDataError(
      `Page data holds at most ${MAX_PAGE_COLLECTIONS} collections.`,
      'quota_exceeded',
    );
  }
  if (index.totalItems > MAX_PAGE_DATA_ITEMS) {
    throw new PageDataError(
      `Page data holds at most ${MAX_PAGE_DATA_ITEMS} keys and records.`,
      'quota_exceeded',
    );
  }
  if (index.serializedBytes() > MAX_PAGE_DATA_BYTES) {
    throw new PageDataError(
      `Page data holds at most ${Math.round(MAX_PAGE_DATA_BYTES / (1024 * 1024))} MB.`,
      'quota_exceeded',
    );
  }
}
