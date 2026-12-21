import type * as Y from '@y/y';
import { ModelError } from '../errors';
import { readItemText } from '../item';

export const PAGE_DATA_SCHEMA = 'penmoss-page-data/v1';
export const PAGE_DATA_FILE = 'penmoss-data.json';
export const LEGACY_DEFAULT_KEY = '$default';

export const PAGE_DATA_KV_ROOT = 'page-data:kv';
export const PAGE_DATA_SHARED_ROOT = 'page-data:shared';
export const PAGE_DATA_RECORDS_ROOT = 'page-data:records';

export const MAX_PAGE_DATA_BYTES = 5 * 1024 * 1024;
export const MAX_PAGE_DATA_ITEMS = 10_000;
export const MAX_PAGE_COLLECTIONS = 64;
export const MAX_PAGE_KEY_LENGTH = 200;

export const COLLECTION_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export const RECORD_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
// eslint-disable-next-line no-control-regex
export const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
export const SEP = '\u001f';
export const META_CREATED = '_createdAt';
export const META_UPDATED = '_updatedAt';

export type PageDataErrorCode = 'bad_request' | 'quota_exceeded' | 'not_found';

export class PageDataError extends ModelError<PageDataErrorCode> {
  constructor(message: string, code: PageDataErrorCode) {
    super(code, message, 'PageDataError');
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

export interface PageDataBatchInput {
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
}

export function validateKey(key: unknown): string {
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

export function validateCollection(name: unknown): string {
  if (typeof name !== 'string' || !COLLECTION_NAME_RE.test(name)) {
    throw new PageDataError(
      'Collection name must be 1–64 letters, digits, underscores, or hyphens.',
      'bad_request',
    );
  }
  return name;
}

export function validateRecordId(id: unknown): string {
  if (typeof id !== 'string' || !RECORD_ID_RE.test(id)) {
    throw new PageDataError('Record ID must be 1–64 safe characters.', 'bad_request');
  }
  return id;
}

export function validateField(field: string): void {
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

export function encodeJson(value: unknown): string {
  const encoded = JSON.stringify(value === undefined ? null : value);
  if (encoded === undefined) {
    throw new PageDataError('Value must be JSON-serialisable.', 'bad_request');
  }
  return encoded;
}

export function decodeJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export function kvRoot(doc: Y.Doc, shared = false): Y.Node {
  return doc.get(shared ? PAGE_DATA_SHARED_ROOT : PAGE_DATA_KV_ROOT);
}

export function recordsRoot(doc: Y.Doc): Y.Node {
  return doc.get(PAGE_DATA_RECORDS_ROOT);
}

export function recordAttrKey(collection: string, id: string, field: string): string {
  return `${collection}${SEP}${id}${SEP}${field}`;
}

export function parseRecordAttrKey(
  raw: string,
): { collection: string; id: string; field: string } | null {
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

function hasAnyAttr(node: Y.Node): boolean {
  for (const _ of node.attrEntries()) return true;
  return false;
}

/** Whether `doc` holds any structured CRDT page-data entries. */
export function hasCrdtPageData(doc: Y.Doc): boolean {
  return (
    hasAnyAttr(kvRoot(doc, false)) || hasAnyAttr(kvRoot(doc, true)) || hasAnyAttr(recordsRoot(doc))
  );
}

/** Whether `doc` has any page data (CRDT or unmigrated legacy file). */
export function hasPageData(doc: Y.Doc): boolean {
  return hasCrdtPageData(doc) || readItemText(doc, PAGE_DATA_FILE) !== null;
}

export function finalizeRecord(raw: Record<string, unknown>): PageRecord {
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

export function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const sa = typeof a === 'string' ? a : JSON.stringify(a);
  const sb = typeof b === 'string' ? b : JSON.stringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

export function deepEqual(a: unknown, b: unknown): boolean {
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
