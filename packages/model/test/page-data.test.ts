import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  copyItemFiles,
  itemVersionMarkdown,
  readItemText,
  restoreItemFiles,
  setItemExt,
  writeItemText,
} from '../src/item';
import { initNote } from '../src/note';
import {
  addPageRecord,
  applyPageDataBatch,
  clearPageData,
  collectionToCsv,
  deletePageKv,
  deletePageRecord,
  diffPageData,
  getPageKv,
  getPageRecord,
  hasCrdtPageData,
  hasPageKv,
  importPageDataJson,
  LEGACY_DEFAULT_KEY,
  listPageCollections,
  listPageKvKeys,
  listPageRecords,
  PAGE_DATA_FILE,
  PAGE_DATA_SCHEMA,
  pageDataStats,
  PageDataError,
  readPageData,
  serializePageData,
  setPageKv,
  updatePageRecord,
} from '../src/page-data';

function makePageDoc(): Y.Doc {
  const doc = new Y.Doc();
  initNote(doc, {
    id: '01M9TESTPAGE00000000000001',
    kind: 'app.penmoss.pages/page',
    created: '2026-12-14T00:00:00.000Z',
  });
  setItemExt(doc, 'page');
  writeItemText(doc, 'index.html', '<h1>Form</h1>');
  return doc;
}

describe('page-data CRDT model (PEN-342 T1)', () => {
  it('supports KV CRUD, prefix listing, and shared namespace isolation', () => {
    const doc = makePageDoc();
    expect(serializePageData(doc)).toBeNull();
    expect(getPageKv(doc, 'missing')).toBeNull();
    expect(hasPageKv(doc, 'missing')).toBe(false);

    setPageKv(doc, 'draft:name', 'Ryan');
    setPageKv(doc, 'draft:step', 2);
    setPageKv(doc, 'prefs:theme', { dark: true });
    setPageKv(doc, 'draft:name', 'Shared Ryan', { shared: true });

    expect(getPageKv(doc, 'draft:name')).toBe('Ryan');
    expect(getPageKv(doc, 'draft:name', true)).toBe('Shared Ryan');
    expect(getPageKv(doc, 'draft:step')).toBe(2);
    expect(getPageKv(doc, 'prefs:theme')).toEqual({ dark: true });
    expect(listPageKvKeys(doc)).toEqual(['draft:name', 'draft:step', 'prefs:theme']);
    expect(listPageKvKeys(doc, 'draft:')).toEqual(['draft:name', 'draft:step']);
    expect(listPageKvKeys(doc, '', true)).toEqual(['draft:name']);

    expect(deletePageKv(doc, 'draft:step')).toBe(true);
    expect(deletePageKv(doc, 'draft:step')).toBe(false);
    expect(hasPageKv(doc, 'draft:step')).toBe(false);
  });

  it('supports collections with filtering, sorting, pagination, field-level update, and CSV export', () => {
    const doc = makePageDoc();
    const r1 = addPageRecord(
      doc,
      'submissions',
      { name: 'Alice', score: 10, note: 'Hello, "world"' },
      { id: '01REC1', now: '2026-12-14T10:00:00.000Z' },
    );
    const r2 = addPageRecord(
      doc,
      'submissions',
      { name: 'Bob', score: 25, status: 'open' },
      { id: '01REC2', now: '2026-12-14T11:00:00.000Z' },
    );
    expect(r1.id).toBe('01REC1');
    expect(r2.score).toBe(25);
    expect(listPageCollections(doc)).toEqual(['submissions']);

    const updated = updatePageRecord(
      doc,
      'submissions',
      '01REC2',
      { status: 'reviewed', reviewer: 'agent' },
      { now: '2026-12-14T12:00:00.000Z' },
    );
    expect(updated.name).toBe('Bob');
    expect(updated.status).toBe('reviewed');
    expect(updated.reviewer).toBe('agent');
    expect(updated.updatedAt).toBe('2026-12-14T12:00:00.000Z');

    expect(
      listPageRecords(doc, 'submissions', { sortBy: 'score', order: 'desc' }).map((r) => r.id),
    ).toEqual(['01REC2', '01REC1']);
    expect(
      listPageRecords(doc, 'submissions', { where: { status: 'reviewed' } }).map((r) => r.id),
    ).toEqual(['01REC2']);
    expect(listPageRecords(doc, 'submissions', { limit: 1, offset: 1 }).map((r) => r.id)).toEqual([
      '01REC2',
    ]);

    const csv = collectionToCsv(listPageRecords(doc, 'submissions'));
    expect(csv).toContain('id,createdAt,updatedAt,name,note,reviewer,score,status');
    expect(csv).toContain('"Hello, ""world"""');

    expect(deletePageRecord(doc, 'submissions', '01REC1')).toBe(true);
    expect(getPageRecord(doc, 'submissions', '01REC1')).toBeNull();
    expect(listPageRecords(doc, 'submissions')).toHaveLength(1);
  });

  it('merges concurrent offline edits across two replicas cleanly (KV, new collection, and same record fields)', () => {
    const base = makePageDoc();
    addPageRecord(base, 'forms', { title: 'Check-In', notes: 'initial' }, { id: '01SHARED' });
    const seed = Y.encodeStateAsUpdate(base);

    const mac = new Y.Doc();
    const phone = new Y.Doc();
    Y.applyUpdate(mac, seed);
    Y.applyUpdate(phone, seed);

    // Offline edits on Mac
    setPageKv(mac, 'mac:draft', 'from-mac');
    updatePageRecord(mac, 'forms', '01SHARED', { macField: 'edited-on-mac' });
    addPageRecord(mac, 'new_col', { from: 'mac' }, { id: '01MACROW' });

    // Concurrent offline edits on Android
    setPageKv(phone, 'phone:draft', 'from-phone');
    updatePageRecord(phone, 'forms', '01SHARED', { phoneField: 'edited-on-phone' });
    addPageRecord(phone, 'new_col', { from: 'phone' }, { id: '01PHONEROW' });

    // Sync both ways
    const macUpdate = Y.encodeStateAsUpdate(mac);
    const phoneUpdate = Y.encodeStateAsUpdate(phone);
    Y.applyUpdate(mac, phoneUpdate);
    Y.applyUpdate(phone, macUpdate);

    // Both replicas converge to identical valid JSON with ZERO lost fields/records
    const macJson = serializePageData(mac);
    const phoneJson = serializePageData(phone);
    expect(macJson).not.toBeNull();
    expect(macJson).toBe(phoneJson);

    const parsed = JSON.parse(macJson!) as { $schema: string; kv: Record<string, unknown> };
    expect(parsed.$schema).toBe(PAGE_DATA_SCHEMA);
    expect(parsed.kv).toEqual({ 'mac:draft': 'from-mac', 'phone:draft': 'from-phone' });
    expect(getPageRecord(mac, 'forms', '01SHARED')).toMatchObject({
      title: 'Check-In',
      notes: 'initial',
      macField: 'edited-on-mac',
      phoneField: 'edited-on-phone',
    });
    expect(listPageRecords(mac, 'new_col').map((r) => r.id)).toEqual(['01MACROW', '01PHONEROW']);
  });

  it('reads legacy plain-text penmoss-data.json and migrates it on first CRDT write', () => {
    const doc = makePageDoc();
    writeItemText(doc, PAGE_DATA_FILE, JSON.stringify(['Tomatoes', 'Beans']));
    expect(hasCrdtPageData(doc)).toBe(false);
    expect(getPageKv(doc, LEGACY_DEFAULT_KEY)).toEqual(['Tomatoes', 'Beans']);

    setPageKv(doc, 'extra', 42);
    expect(hasCrdtPageData(doc)).toBe(true);
    expect(readItemText(doc, PAGE_DATA_FILE)).toBeNull();
    expect(getPageKv(doc, LEGACY_DEFAULT_KEY)).toEqual(['Tomatoes', 'Beans']);
    expect(getPageKv(doc, 'extra')).toBe(42);
  });

  it('projects into History markdown, copies, restores, imports JSON, and reports diffs/stats', () => {
    const doc = makePageDoc();
    const before = readPageData(doc);
    const batch = applyPageDataBatch(doc, {
      set: { step: 1, done: false },
      collection: { name: 'answers', add: [{ q: 'Storage?', a: 'CRDT' }] },
    });
    expect(batch.addedIds).toHaveLength(1);

    const after = readPageData(doc);
    expect(diffPageData(before, after)).toEqual({
      keys: ['done', 'step'],
      sharedKeys: [],
      collections: ['answers'],
    });

    const stats = pageDataStats(doc);
    expect(stats.keyCount).toBe(2);
    expect(stats.collectionCount).toBe(1);
    expect(stats.recordCount).toBe(1);
    expect(stats.bytes).toBeGreaterThan(20);

    const md = itemVersionMarkdown(doc, 'Form');
    expect(md).toContain('## penmoss-data.json');
    expect(md).toContain('"penmoss-page-data/v1"');

    // Snapshot & copy
    const snapDoc = new Y.Doc();
    copyItemFiles(doc, snapDoc);
    expect(serializePageData(snapDoc)).toBe(serializePageData(doc));

    // Mutate then restore from snapshot
    clearPageData(doc);
    expect(serializePageData(doc)).toBeNull();
    restoreItemFiles(doc, snapDoc);
    expect(serializePageData(doc)).toBe(serializePageData(snapDoc));

    // Import from edited JSON (Open In folder sync)
    expect(
      importPageDataJson(
        doc,
        JSON.stringify({
          $schema: PAGE_DATA_SCHEMA,
          kv: { imported: true },
          collections: {},
        }),
      ),
    ).toBe(true);
    expect(getPageKv(doc, 'imported')).toBe(true);
    expect(listPageCollections(doc)).toEqual([]);
  });

  it('validates keys, collection names, and reserved fields', () => {
    const doc = makePageDoc();
    expect(() => setPageKv(doc, '', 1)).toThrow(PageDataError);
    expect(() => addPageRecord(doc, 'bad name!', { a: 1 })).toThrow(PageDataError);
    expect(() => addPageRecord(doc, 'ok', { _secret: 1 })).toThrow(PageDataError);
    expect(() => updatePageRecord(doc, 'ok', 'missing', { a: 1 })).toThrow(PageDataError);
  });
});
