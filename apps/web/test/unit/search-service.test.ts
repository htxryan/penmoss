import { MATCH_END, MATCH_START } from '@penmoss/core/search';
import type { NoteRecord } from '@penmoss/model/record';
import { describe, expect, it, vi } from 'vitest';
import { vaultDocuments } from '@penmoss/core/testing/search-vault-docs';
import {
  MEANING_ELSEWHERE,
  type MeaningNotes,
  type NotebookMeaning,
} from '../../src/search/meaning';
import {
  NO_FILTERS,
  SearchService,
  type SearchDeps,
  type SearchMode,
} from '../../src/search/service';
import { memoryNotes } from './support/memory-notes';

const docs = vaultDocuments();

function recordOf(doc: (typeof docs)[number], overrides: Partial<NoteRecord> = {}): NoteRecord {
  return {
    noteId: doc.id,
    engine: 'yjs14',
    update: new Uint8Array([0, 0]),
    stateVector: new Uint8Array([0]),
    text: doc.text,
    title: doc.title,
    tags: doc.tags,
    headings: doc.headings,
    updatedAt: doc.updatedAt,
    unsynced: false,
    ...overrides,
  };
}

function setup(options: Partial<SearchDeps> = {}) {
  const store = memoryNotes();
  for (const doc of docs) store.records.set(doc.id, recordOf(doc));
  const service = new SearchService({
    store: () => Promise.resolve(store),
    workspace: () => ({
      folders: [
        { id: 'lab', name: 'Home Lab', parentId: null, position: 'a0', sortMode: 'manual' },
        { id: 'storage', name: 'Storage', parentId: 'lab', position: 'a0', sortMode: 'manual' },
      ],
      notes: [
        { id: 'git-mirror', folderId: 'lab', position: 'a0', path: null },
        { id: 'zfs-snapshots', folderId: 'storage', position: 'a0', path: null },
      ],
    }),
    reserved: new Set(['workspace']),
    ...options,
  });
  return { service, store };
}

const ids = (hits: readonly { id: string }[]) => hits.map((hit) => hit.id);
const request = (input: string, extra: Partial<Parameters<SearchService['search']>[0]> = {}) => ({
  input,
  mode: 'full-text' as const,
  filters: NO_FILTERS,
  ...extra,
});

describe('search in the app (T22, T23)', () => {
  it('lends the texts it holds, up to date, once its index is read in (A2053)', async () => {
    const { service, store } = setup();
    expect(service.texts()).toBeNull();
    const reading = service.refresh();
    expect(service.texts()).toBeNull();
    await reading;
    const held = async () => new Map((await service.texts()!).map((each) => [each.noteId, each]));
    expect((await held()).size).toBe(docs.length);
    const [doc] = docs;
    store.records.set(
      doc!.id,
      recordOf(doc!, { text: 'New words.', updatedAt: doc!.updatedAt + 1 }),
    );
    service.invalidate();
    expect((await held()).get(doc!.id)).toMatchObject({ title: doc!.title, text: 'New words.' });
  });

  it('searches this device, ranked as FTS5 ranks, with the last word as a prefix', async () => {
    const { service } = setup();
    const outcome = await service.search(request('backup'));
    expect(outcome).toMatchObject({ source: 'device', notice: null });
    expect(ids(outcome.hits)).toEqual(['zfs-snapshots', 'offsite-backup', 'git-mirror']);
    expect(ids((await service.search(request('sourdo'))).hits)).toEqual(['sourdough']);
    // The first letter of the next word keeps what the words before it found (A2017).
    expect(ids((await service.search(request('sourdough q'))).hits)).toEqual(['sourdough']);
    const [first] = (await service.search(request('oil change'))).hits;
    expect(first!.snippet.replaceAll(MATCH_START, '[').replaceAll(MATCH_END, ']')).toContain(
      '[oil] [changed]',
    );
  });

  it('filters by folder with subfolders, by nested tag and by date', async () => {
    const { service } = setup();
    const search = (filters: Partial<typeof NO_FILTERS>) =>
      service.search(request('backup', { filters: { ...NO_FILTERS, ...filters } }));
    expect(ids((await search({ folderId: 'lab' })).hits).sort()).toEqual([
      'git-mirror',
      'zfs-snapshots',
    ]);
    expect(ids((await search({ folderId: 'storage' })).hits)).toEqual(['zfs-snapshots']);
    expect(ids((await search({ tag: 'homelab' })).hits)).toHaveLength(3);
    expect(ids((await search({ tag: 'home' })).hits)).toEqual([]);
    expect(ids((await search({ updatedAfter: Date.parse('2026-09-01') })).hits)).toEqual([
      'offsite-backup',
      'git-mirror',
    ]);
  });

  // Away from the Mac app (A1156): hybrid matches words and says Words only; semantic says why.
  it('says search by meaning is in the Mac app, and answers hybrid by words', async () => {
    const { service } = setup();
    expect(await service.search(request('backup', { mode: 'semantic' }))).toEqual({
      source: 'device',
      hits: [],
      notice: MEANING_ELSEWHERE.semantic,
    });
    const hybrid = await service.search(request('backup', { mode: 'hybrid' }));
    expect(hybrid.notice).toBeNull();
    expect(hybrid.wordsOnly).toBe(MEANING_ELSEWHERE.wordsOnly);
    expect(hybrid.hits).toHaveLength(3);
  });

  it('indexes a record filled in since again, though its note has not changed', async () => {
    const { service, store } = setup();
    expect((await service.search(request('kumquat'))).hits).toEqual([]);
    const record = store.records.get('sourdough')!;
    store.records.set('sourdough', { ...record, text: 'Ask Kumquat', linksVersion: 5 });
    service.invalidate();
    expect(ids((await service.search(request('kumquat'))).hits)).toEqual(['sourdough']);
  });

  it('indexes only what changed since the last search', async () => {
    const { service, store } = setup();
    expect(ids((await service.search(request('zanzibar'))).hits)).toEqual([]);
    const get = vi.spyOn(store, 'get');
    store.records.set(
      'pests',
      recordOf(
        docs.find((d) => d.id === 'pests')!,
        { text: 'Zanzibar aphids', updatedAt: 9 },
      ),
    );
    store.records.delete('compost');
    store.records.set(
      'dune',
      recordOf(
        docs.find((d) => d.id === 'dune')!,
        { deleted: true, updatedAt: 10 },
      ),
    );
    service.invalidate();
    expect(ids((await service.search(request('zanzibar'))).hits)).toEqual(['pests']);
    expect(get.mock.calls.map(([id]) => id)).toEqual(['pests']);
    expect(ids((await service.search(request('browns'))).hits)).toEqual([]);
    expect(ids((await service.search(request('arrakis'))).hits)).toEqual([]);
  });

  it('drops a note whose record is gone while its list entry remains', async () => {
    const { service, store } = setup();
    expect(ids((await service.search(request('aphids'))).hits)).toEqual(['pests']);
    const pests = store.records.get('pests')!;
    store.records.set('pests', { ...pests, updatedAt: pests.updatedAt + 1 });
    const get = store.get.bind(store);
    vi.spyOn(store, 'get').mockImplementation((id) =>
      id === 'pests' ? Promise.resolve(undefined) : get(id),
    );
    service.invalidate();
    expect(ids((await service.search(request('aphids'))).hits)).toEqual([]);
  });

  it('sends meaning versions that have a change made while it was catching up (PEN-182)', async () => {
    // Meaning's side, which asks for every note's version a moment after notes change.
    let notes: MeaningNotes | null = null;
    const meaning = {
      attach: (given: MeaningNotes) => (notes = given),
      schedule: () => undefined,
      ready: () => false,
    } as unknown as NotebookMeaning;
    const { service, store } = setup({ meaning });
    expect(ids((await service.search(request('aphids'))).hits)).toEqual(['pests']);
    // A catch-up starts and is held where it lists the notes, before the change below.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const listMeta = store.listMeta.bind(store);
    vi.spyOn(store, 'listMeta').mockImplementationOnce(async () => {
      const metas = await listMeta();
      await held;
      return metas;
    });
    service.invalidate();
    const first = service.refresh();
    await Promise.resolve();
    store.records.set(
      'pests',
      recordOf(
        docs.find((d) => d.id === 'pests')!,
        { text: 'Zanzibar aphids', updatedAt: 99 },
      ),
    );
    service.invalidate();
    const versions = notes!.versions();
    release();
    await first;
    expect((await versions).get('pests')).toBe(99);
  });
});

describe('search as you type (A111)', () => {
  it('answers typing from this device at once', async () => {
    const { service } = setup();
    const typing = await service.typing(request('backu'));
    expect(typing).toMatchObject({ source: 'device', notice: null });
    expect(ids(typing!.hits)).toEqual(['zfs-snapshots', 'offsite-backup', 'git-mirror']);
    // Without meaning, hybrid's words are the answer, not a preview.
    const hybrid = await service.typing(request('backu', { mode: 'hybrid' }));
    expect(ids(hybrid!.hits)).toHaveLength(3);
    expect(hybrid!.preview).toBeUndefined();
    // Search by meaning has nothing to show.
    expect(await service.typing(request('backu', { mode: 'semantic' }))).toBeNull();
  });
});

// Finding 9 of Ryan's review of #192: a tag opens Search with its Tag filter and no words.
describe('a search with no words', () => {
  it('lists every note a tag, folder or date passes, newest first, in any mode', async () => {
    const { service } = setup();
    const blank = (filters: Partial<typeof NO_FILTERS>, mode: SearchMode = 'hybrid') =>
      service.search(request('  ', { mode, filters: { ...NO_FILTERS, ...filters } }));
    const tagged = docs
      .filter((doc) => doc.tags.some((tag) => tag === 'homelab' || tag.startsWith('homelab/')))
      .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
    expect(tagged.length).toBeGreaterThan(3);
    const outcome = await blank({ tag: 'homelab' });
    expect(outcome).toEqual({
      source: 'device',
      notice: null,
      hits: tagged.map((doc) => ({
        id: doc.id,
        title: doc.title,
        titleHighlighted: doc.title,
        snippet: '',
        heading: null,
        tags: doc.tags,
        updatedAt: doc.updatedAt,
        sources: ['full-text'],
      })),
    });
    // Every one, not the 30 a search shows at most; semantic lists them too.
    expect(ids((await blank({ tag: 'homelab' }, 'semantic')).hits)).toEqual(ids(outcome.hits));
    expect(ids((await blank({ folderId: 'storage' })).hits)).toEqual(['zfs-snapshots']);
    expect((await blank({ updatedAfter: Date.parse('2026-09-01') })).hits.length).toBeGreaterThan(
      0,
    );
    // Typing gives the same, final answer.
    expect(
      await service.typing(request('', { filters: { ...NO_FILTERS, tag: 'homelab' } })),
    ).toEqual({
      source: 'device',
      notice: null,
      hits: (await blank({ tag: 'homelab' }, 'full-text')).hits,
    });
  });

  it('lists from the live note list when it has one: a tag just typed is there', async () => {
    const entry = (id: string, tags: string[], updatedAt: number) => ({
      id,
      title: id,
      excerpt: `About ${id}`,
      updatedAt,
      unsynced: false,
      tags,
    });
    const { service } = setup({
      list: () => [
        entry('fresh', ['garden/herbs'], 3),
        entry('older', ['garden'], 1),
        entry('workspace', ['garden'], 9),
        entry('other', ['work'], 2),
      ],
    });
    const outcome = await service.search(
      request('', { mode: 'hybrid', filters: { ...NO_FILTERS, tag: 'garden' } }),
    );
    expect(ids(outcome.hits)).toEqual(['fresh', 'older']);
    expect(outcome.hits[0]).toMatchObject({ snippet: 'About fresh', tags: ['garden/herbs'] });
  });

  it('lists nothing without a filter, or with a notebook alone', async () => {
    const { service } = setup();
    expect((await service.search(request(''))).hits).toEqual([]);
    expect(
      (await service.search(request('', { filters: { ...NO_FILTERS, notebookId: 'x' } }))).hits,
    ).toEqual([]);
  });
});

describe('the offline index at startup (A119)', () => {
  it('builds in slices and saves the index', async () => {
    const turns = vi.fn(() => Promise.resolve());
    const { service, store } = setup({ yieldToPage: turns, indexSlice: 10, saveDelayMs: 0 });
    const listTexts = vi.spyOn(store, 'listTexts');
    expect(ids((await service.search(request('backup'))).hits)).toHaveLength(3);
    expect(listTexts).toHaveBeenCalledTimes(1);
    expect(turns.mock.calls.length).toBeGreaterThanOrEqual(5);
    await vi.waitFor(() => expect(store.state.get('searchIndex')).toBeDefined());
  });

  it('restores a saved index instead of reading and tokenising every note again', async () => {
    const first = setup({ saveDelayMs: 0 });
    await first.service.search(request('backup'));
    await vi.waitFor(() => expect(first.store.state.get('searchIndex')).toBeDefined());

    const second = setup({ saveDelayMs: 0 });
    for (const [key, value] of first.store.state) {
      second.store.state.set(key, structuredClone(value));
    }
    const listTexts = vi.spyOn(second.store, 'listTexts');
    const get = vi.spyOn(second.store, 'get');
    // One note changed since the index was saved: only it is read.
    const pests = second.store.records.get('pests')!;
    second.store.records.set('pests', { ...pests, text: 'Zanzibar aphids', updatedAt: 99 });
    expect(ids((await second.service.search(request('backup'))).hits)).toEqual(
      ids((await first.service.search(request('backup'))).hits),
    );
    expect(ids((await second.service.search(request('zanzibar'))).hits)).toEqual(['pests']);
    expect(listTexts).not.toHaveBeenCalled();
    expect(get.mock.calls.map(([id]) => id)).toEqual(['pests']);
  });

  it('saves again once enough notes changed, reads those together, and never answers from half a save', async () => {
    const first = setup({ saveDelayMs: 0 });
    await first.service.search(request('backup'));
    await vi.waitFor(() => expect(first.store.state.get('searchIndex')).toBeDefined());
    const saved = structuredClone(first.store.state.get('searchIndex'));

    const change = (count: number, text: string) => {
      for (let i = 0; i < count; i++) {
        const doc = { ...docs[0]!, id: `more-${i}`, text, updatedAt: docs[0]!.updatedAt + count };
        first.store.records.set(doc.id, recordOf(doc));
      }
      first.service.invalidate();
    };
    change(3, 'wombat');
    expect((await first.service.search(request('wombat'))).hits).toHaveLength(3);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(first.store.state.get('searchIndex')).toEqual(saved);

    const get = vi.spyOn(first.store, 'get');
    change(30, 'numbat');
    expect((await first.service.search(request('numbat'))).hits).toHaveLength(30);
    expect(get).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(first.store.state.get('searchIndex')).not.toEqual(saved));
    await vi.waitFor(() =>
      expect(
        [...first.store.state.keys()].filter((key) => key.startsWith('searchIndex:0')),
      ).toEqual([]),
    );

    // A part lost: the index is built again.
    const second = setup();
    for (const [key, value] of first.store.state) second.store.state.set(key, value);
    second.store.state.delete('searchIndex:1:1');
    const listTexts = vi.spyOn(second.store, 'listTexts');
    expect((await second.service.search(request('backup'))).hits).toHaveLength(3);
    expect(listTexts).toHaveBeenCalledTimes(1);
  });

  it('answers while notes keep coming (a first sync)', async () => {
    const { service, store } = setup();
    await service.search(request('backup'));
    const listMeta = store.listMeta.bind(store);
    vi.spyOn(store, 'listMeta').mockImplementation(() => {
      service.invalidate();
      return listMeta();
    });
    service.invalidate();
    expect((await service.search(request('backup'))).hits).toHaveLength(3);
  });
});
