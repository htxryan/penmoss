import type * as Y from '@y/y';
import { assertQuota } from './quota';
import { migrateLegacyInTx, readLegacyFile } from './snapshot';
import {
  decodeJson,
  encodeJson,
  hasCrdtPageData,
  kvRoot,
  MAX_PAGE_KEY_LENGTH,
  PageDataError,
  validateKey,
} from './types';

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
