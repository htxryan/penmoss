import * as Y from '@y/y';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BaseChangeError } from '../src/base-edit';
import { ModelError } from '../src/errors';
import {
  copyItemFiles,
  ItemFileError,
  itemVersionMarkdown,
  readItemText,
  restoreItemFiles,
  setItemExt,
  writeItemText,
} from '../src/item';
import { initNote } from '../src/note';
import { UnsupportedContentError } from '../src/unsupported';
import { WorkspaceError } from '../src/workspace';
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

  /** Two devices with the same page, and a function that syncs them. */
  function twoDevices(seed: (doc: Y.Doc) => void) {
    const a = makePageDoc();
    seed(a);
    const b = new Y.Doc();
    const sync = () => {
      Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
      Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    };
    sync();
    return { a, b, sync };
  }

  it('keeps a record deleted when another device edited it at the same time', () => {
    const { a, b, sync } = twoDevices((doc) => {
      addPageRecord(doc, 'todo', { title: 'Call Sam', done: false }, { id: 'r1' });
      addPageRecord(doc, 'todo', { title: 'Water plants', done: false }, { id: 'r2' });
    });
    deletePageRecord(a, 'todo', 'r1');
    updatePageRecord(b, 'todo', 'r1', { done: true });
    sync();
    for (const doc of [a, b]) {
      expect(listPageRecords(doc, 'todo').map((row) => row.id)).toEqual(['r2']);
      expect(getPageRecord(doc, 'todo', 'r1')).toBeNull();
      expect(readPageData(doc).collections['todo']).toHaveLength(1);
      const bytes = new TextEncoder().encode(serializePageData(doc)!).length;
      expect(pageDataStats(doc)).toMatchObject({ recordCount: 1, bytes });
    }
    // Added again with its id, it has its new fields only.
    addPageRecord(a, 'todo', { title: 'Call Sam back' }, { id: 'r1' });
    expect(getPageRecord(a, 'todo', 'r1')).not.toHaveProperty('done');
    // The last record of a collection, gone the same way, takes the collection with it.
    deletePageRecord(a, 'todo', 'r1');
    sync();
    deletePageRecord(a, 'todo', 'r2');
    updatePageRecord(b, 'todo', 'r2', { done: true });
    sync();
    expect(listPageCollections(b)).toEqual([]);
    expect(serializePageData(b)).toBeNull();
    expect(pageDataStats(b)).toMatchObject({ collectionCount: 0, recordCount: 0, bytes: 0 });
  });

  it('keeps what another device saved while the data file was edited in its folder', () => {
    // Whichever device's ids sort last, so neither wins by them.
    for (let round = 0; round < 6; round++) {
      const { a, b, sync } = twoDevices((doc) => {
        setPageKv(doc, 'theme', 'dark');
        setPageKv(doc, 'step', 1);
        addPageRecord(doc, 'todo', { title: 'Call Sam', done: false }, { id: 'r1' });
      });
      setPageKv(b, 'step', 2);
      updatePageRecord(b, 'todo', 'r1', { done: true });
      const edited = serializePageData(a)!.replace('"dark"', '"light"');
      expect(importPageDataJson(a, edited)).toBe(true);
      sync();
      for (const doc of [a, b]) {
        expect(getPageKv(doc, 'theme')).toBe('light');
        expect(getPageKv(doc, 'step')).toBe(2);
        expect(getPageRecord(doc, 'todo', 'r1')).toMatchObject({ title: 'Call Sam', done: true });
      }
    }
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

    for (const err of [
      new PageDataError('bad', 'bad_request'),
      new ItemFileError('bad', 'bad_path'),
      new BaseChangeError('invalid_change', 'bad'),
      new WorkspaceError('bad'),
      new UnsupportedContentError(['futureNode']),
    ]) {
      expect(err).toBeInstanceOf(ModelError);
      expect(typeof err.code).toBe('string');
    }
  });

  it('enforces the 64-collection quota and rolls back completely', () => {
    const doc = makePageDoc();
    for (let i = 0; i < 64; i += 1) {
      addPageRecord(doc, `col_${i}`, { n: i }, { id: `r_${i}`, now: '2026-12-20T00:00:00.000Z' });
    }
    const before = serializePageData(doc);
    expect(pageDataStats(doc).collectionCount).toBe(64);

    let caught: unknown;
    try {
      addPageRecord(doc, 'col_64', { n: 64 }, { id: 'r_64' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PageDataError);
    expect((caught as PageDataError).code).toBe('quota_exceeded');
    expect(serializePageData(doc)).toBe(before);
    expect(listPageCollections(doc)).toHaveLength(64);

    caught = undefined;
    try {
      applyPageDataBatch(doc, {
        set: { stray: true },
        collection: { name: 'col_64', add: [{ id: 'r_64', n: 64 }] },
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PageDataError);
    expect((caught as PageDataError).code).toBe('quota_exceeded');
    expect(serializePageData(doc)).toBe(before);
    expect(hasPageKv(doc, 'stray')).toBe(false);
  });

  it('enforces the 10,000-item quota across kv, shared and records and rolls back', () => {
    const doc = makePageDoc();
    const set: Record<string, number> = {};
    const sharedSet: Record<string, number> = {};
    for (let i = 0; i < 4000; i += 1) set[`k${i}`] = i;
    for (let i = 0; i < 4000; i += 1) sharedSet[`s${i}`] = i;
    applyPageDataBatch(doc, {
      set,
      sharedSet,
      collection: {
        name: 'items',
        add: Array.from({ length: 2000 }, (_, i) => ({ id: `r${i}`, v: i })),
      },
    });
    const stats = pageDataStats(doc);
    expect(stats.keyCount + stats.sharedKeyCount + stats.recordCount).toBe(10_000);
    const before = serializePageData(doc);

    expect(() => setPageKv(doc, 'overflow', 1)).toThrow(PageDataError);
    expect(hasPageKv(doc, 'overflow')).toBe(false);
    expect(serializePageData(doc)).toBe(before);

    expect(() => addPageRecord(doc, 'items', { v: 1 }, { id: 'overflow' })).toThrow(PageDataError);
    expect(getPageRecord(doc, 'items', 'overflow')).toBeNull();
    expect(serializePageData(doc)).toBe(before);

    expect(() =>
      applyPageDataBatch(doc, {
        set: { k0: 999999 },
        collection: { name: 'items', add: [{ id: 'overflow2', v: 2 }] },
      }),
    ).toThrow(PageDataError);
    expect(getPageKv(doc, 'k0')).toBe(0);
    expect(getPageRecord(doc, 'items', 'overflow2')).toBeNull();
    expect(serializePageData(doc)).toBe(before);

    // Updating an existing key or record stays at 10,000 items and succeeds.
    setPageKv(doc, 'k0', 42);
    expect(getPageKv(doc, 'k0')).toBe(42);
    updatePageRecord(doc, 'items', 'r0', { v: 42 });
    expect(getPageRecord(doc, 'items', 'r0')?.v).toBe(42);
  });

  it('enforces the 5 MB byte quota and rolls back kv, record, batch and import mutations', () => {
    const doc = makePageDoc();
    setPageKv(doc, 'keep', 'original');
    addPageRecord(doc, 'notes', { body: 'small' }, { id: 'r1', now: '2026-12-20T00:00:00.000Z' });
    const before = serializePageData(doc);
    const huge = 'x'.repeat(5 * 1024 * 1024);

    // New oversized KV key
    expect(() => setPageKv(doc, 'big', huge)).toThrow(PageDataError);
    expect(hasPageKv(doc, 'big')).toBe(false);
    expect(serializePageData(doc)).toBe(before);

    // Overwriting an existing KV key with an oversized value restores the old value
    expect(() => setPageKv(doc, 'keep', huge)).toThrow(PageDataError);
    expect(getPageKv(doc, 'keep')).toBe('original');
    expect(serializePageData(doc)).toBe(before);

    // Oversized new record
    expect(() => addPageRecord(doc, 'notes', { body: huge }, { id: 'r2' })).toThrow(PageDataError);
    expect(getPageRecord(doc, 'notes', 'r2')).toBeNull();
    expect(serializePageData(doc)).toBe(before);

    // Oversized update to an existing record restores its prior fields & updatedAt
    expect(() => updatePageRecord(doc, 'notes', 'r1', { body: huge, extra: 1 })).toThrow(
      PageDataError,
    );
    expect(getPageRecord(doc, 'notes', 'r1')).toEqual({
      id: 'r1',
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
      body: 'small',
    });
    expect(serializePageData(doc)).toBe(before);

    // Oversized batch rolls back every change in the batch
    expect(() =>
      applyPageDataBatch(doc, {
        set: { keep: 'mutated', extra: 'temp' },
        collection: {
          name: 'notes',
          update: [{ id: 'r1', patch: { body: huge } }],
          add: [{ id: 'r3', body: 'hi' }],
        },
      }),
    ).toThrow(PageDataError);
    expect(serializePageData(doc)).toBe(before);

    // Oversized import rolls back completely
    expect(() =>
      importPageDataJson(
        doc,
        JSON.stringify({
          $schema: PAGE_DATA_SCHEMA,
          kv: { huge },
          collections: {},
        }),
      ),
    ).toThrow(PageDataError);
    expect(serializePageData(doc)).toBe(before);
  });

  it('converges across two replicas and keeps stats exact under arbitrary concurrent ops', () => {
    const keyArb = fc.constantFrom('a', 'b', 'draft:1', 'unicode:🌿', 'quote"key');
    const colArb = fc.constantFrom('tasks', 'logs', 'forms');
    const idArb = fc.constantFrom('r1', 'r2', 'r3', 'r4');
    const fieldArb = fc.constantFrom('title', 'count', 'done', 'meta', 'tags');
    const valArb: fc.Arbitrary<unknown> = fc.oneof(
      fc.constant(null),
      fc.boolean(),
      fc.integer({ min: -50, max: 50 }),
      fc.constantFrom('', 'hi', 'line\nbreak', 'café 🌿', 'a"b\\c'),
      fc.array(fc.constantFrom('x', 'y', 1, null), { maxLength: 3 }),
      fc.record({ a: fc.integer({ min: 0, max: 5 }), b: fc.constantFrom('ok', '🌿') }),
    );
    const fieldsArb = fc.dictionary(fieldArb, valArb, { maxKeys: 3 });

    type Op =
      | { kind: 'setKv'; key: string; value: unknown; shared: boolean }
      | { kind: 'delKv'; key: string; shared: boolean }
      | { kind: 'addRec'; col: string; id: string; fields: Record<string, unknown>; now: string }
      | {
          kind: 'updRec';
          col: string;
          id: string;
          patch: Record<string, unknown>;
          unsetField?: string | undefined;
          now: string;
        }
      | { kind: 'delRec'; col: string; id: string }
      | { kind: 'batch'; key: string; value: unknown; col: string; id: string }
      | { kind: 'clear' };

    const nowArb = fc.constantFrom(
      '2026-12-20T01:00:00.000Z',
      '2026-12-20T02:00:00.000Z',
      '2026-12-20T03:00:00.000Z',
    );
    const opArb: fc.Arbitrary<Op> = fc.oneof(
      {
        weight: 4,
        arbitrary: fc.record({
          kind: fc.constant('setKv' as const),
          key: keyArb,
          value: valArb,
          shared: fc.boolean(),
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({
          kind: fc.constant('delKv' as const),
          key: keyArb,
          shared: fc.boolean(),
        }),
      },
      {
        weight: 5,
        arbitrary: fc.record({
          kind: fc.constant('addRec' as const),
          col: colArb,
          id: idArb,
          fields: fieldsArb,
          now: nowArb,
        }),
      },
      {
        weight: 4,
        arbitrary: fc.record({
          kind: fc.constant('updRec' as const),
          col: colArb,
          id: idArb,
          patch: fieldsArb,
          unsetField: fc.option(fieldArb, { nil: undefined }),
          now: nowArb,
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({
          kind: fc.constant('delRec' as const),
          col: colArb,
          id: idArb,
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({
          kind: fc.constant('batch' as const),
          key: keyArb,
          value: valArb,
          col: colArb,
          id: idArb,
        }),
      },
      { weight: 1, arbitrary: fc.constant({ kind: 'clear' as const }) },
    );

    const runOp = (doc: Y.Doc, op: Op) => {
      switch (op.kind) {
        case 'setKv':
          setPageKv(doc, op.key, op.value, { shared: op.shared });
          break;
        case 'delKv':
          deletePageKv(doc, op.key, { shared: op.shared });
          break;
        case 'addRec':
          addPageRecord(doc, op.col, op.fields, { id: op.id, now: op.now });
          break;
        case 'updRec': {
          if (!getPageRecord(doc, op.col, op.id)) break;
          const patch: Record<string, unknown> = { ...op.patch };
          if (op.unsetField) patch[op.unsetField] = undefined;
          updatePageRecord(doc, op.col, op.id, patch, { now: op.now });
          break;
        }
        case 'delRec':
          deletePageRecord(doc, op.col, op.id);
          break;
        case 'batch':
          applyPageDataBatch(doc, {
            set: { [op.key]: op.value },
            collection: { name: op.col, add: [{ id: op.id, title: 'batched' }] },
          });
          break;
        case 'clear':
          clearPageData(doc);
          break;
      }
    };

    const assertInvariants = (doc: Y.Doc) => {
      const snap = readPageData(doc);
      const serialized = serializePageData(doc);
      const stats = pageDataStats(doc);
      expect(stats.keyCount).toBe(Object.keys(snap.kv).length);
      expect(stats.sharedKeyCount).toBe(snap.shared ? Object.keys(snap.shared).length : 0);
      expect(stats.collectionCount).toBe(Object.keys(snap.collections).length);
      const expectedCollectionCounts: Record<string, number> = {};
      let totalRecords = 0;
      for (const [name, rows] of Object.entries(snap.collections)) {
        expectedCollectionCounts[name] = rows.length;
        totalRecords += rows.length;
        for (const row of rows) {
          expect(getPageRecord(doc, name, row.id)).toEqual(row);
        }
      }
      expect(stats.collectionCounts).toEqual(expectedCollectionCounts);
      expect(stats.recordCount).toBe(totalRecords);
      expect(stats.bytes).toBe(serialized ? new TextEncoder().encode(serialized).byteLength : 0);
    };

    fc.assert(
      fc.property(
        fc.array(opArb, { maxLength: 10 }),
        fc.array(opArb, { maxLength: 10 }),
        fc.array(opArb, { maxLength: 6 }),
        (opsA, opsB, opsAfterSync) => {
          const a = makePageDoc();
          const b = makePageDoc();
          // Seed both with same doc state
          Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

          for (const op of opsA) {
            runOp(a, op);
            assertInvariants(a);
          }
          for (const op of opsB) {
            runOp(b, op);
            assertInvariants(b);
          }

          // Cross-sync (including duplicate delivery idempotence)
          const uA = Y.encodeStateAsUpdate(a);
          const uB = Y.encodeStateAsUpdate(b);
          Y.applyUpdate(a, uB);
          Y.applyUpdate(b, uA);
          Y.applyUpdate(a, uB);

          expect(serializePageData(a)).toBe(serializePageData(b));
          expect(readPageData(a)).toEqual(readPageData(b));
          assertInvariants(a);
          assertInvariants(b);

          // Continue mutating after sync and resync
          for (const op of opsAfterSync) {
            runOp(a, op);
            assertInvariants(a);
          }
          Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
          expect(serializePageData(a)).toBe(serializePageData(b));
          assertInvariants(b);
        },
      ),
      { numRuns: 40 },
    );
  });
});
