import { describe, expect, it, vi } from 'vitest';
import {
  answer,
  allowedOf,
  grantOfItems,
  pageAccessItems,
  pageAsksOf,
  parsePageGrants,
  unanswered,
} from '../src/page-access';
import { pageBaseOf, pageDataHandlers, WATCH_DELAY_MS, type PageData } from '../src/page-data';

const ASKS = pageAsksOf(
  JSON.stringify({
    permissions: ['bases', 'tags', 'contentFrames', 'bases'],
    network: ['api.open-meteo.com', 'localhost', '*.com', 'api.open-meteo.com'],
  }),
);

describe('what a page asks (PEN-297 T7)', () => {
  it('reads page.json, keeping only what a page can ask', () => {
    expect(ASKS).toEqual({ permissions: ['bases', 'tags'], network: ['api.open-meteo.com'] });
    expect(pageAsksOf(null)).toEqual({ permissions: [], network: [] });
    expect(pageAsksOf('{ not json')).toEqual({ permissions: [], network: [] });
    expect(pageAsksOf('[]')).toEqual({ permissions: [], network: [] });
  });

  it('asks the first time, and again only for what is new', () => {
    expect(unanswered(ASKS, undefined)).toEqual(ASKS);
    const allowed = answer(undefined, ASKS, true);
    expect(unanswered(ASKS, allowed)).toBeNull();
    expect(allowedOf(ASKS, allowed)).toEqual(ASKS);
    const more = pageAsksOf(
      JSON.stringify({ permissions: ['bases', 'tags', 'notes'], network: ['api.open-meteo.com'] }),
    );
    expect(unanswered(more, allowed)).toEqual({ permissions: ['notes'], network: [] });
  });

  it('remembers Don’t Allow, so it doesn’t ask again, and gives the frame nothing refused', () => {
    const refused = answer(undefined, ASKS, false);
    expect(unanswered(ASKS, refused)).toBeNull();
    expect(allowedOf(ASKS, refused)).toEqual({ permissions: [], network: [] });
  });

  it('gives a frame only what page.json still asks, whatever was allowed before', () => {
    const allowed = answer(undefined, ASKS, true);
    expect(allowedOf({ permissions: ['tags'], network: [] }, allowed)).toEqual({
      permissions: ['tags'],
      network: [],
    });
  });

  it('lists each ask for Page Permissions…, and turns one off', () => {
    const allowed = answer(undefined, ASKS, true);
    const items = pageAccessItems(ASKS, allowed);
    expect(items.map((i) => [i.id, i.label, i.on])).toEqual([
      ['bases', 'Read Your Bases', true],
      ['tags', 'See Your Tags', true],
      ['host:api.open-meteo.com', 'Reach api.open-meteo.com', true],
    ]);
    const revoked = grantOfItems(ASKS, ['bases']);
    expect(allowedOf(ASKS, revoked)).toEqual({ permissions: ['bases'], network: [] });
    expect(unanswered(ASKS, revoked)).toBeNull();
  });

  it('reads stored grants, leaving out what is malformed', () => {
    expect(
      parsePageGrants(
        JSON.stringify({
          a: { permissions: ['bases', 'x'], network: ['ok.example.com', 'bad host'], refused: {} },
          b: 'nonsense',
        }),
      ),
    ).toEqual({
      a: {
        permissions: ['bases'],
        network: ['ok.example.com'],
        refused: { permissions: [], network: [] },
      },
    });
    expect(parsePageGrants('nope')).toEqual({});
  });

  it('recognises the "chat" permission and shows Send Messages to Page Chat (PEN-342 T4)', () => {
    const asks = pageAsksOf(JSON.stringify({ permissions: ['chat', 'bases'] }));
    expect(asks).toEqual({ permissions: ['bases', 'chat'], network: [] });
    const granted = answer(undefined, asks, true);
    expect(pageAccessItems(asks, granted).map((i) => [i.id, i.label, i.on])).toEqual([
      ['bases', 'Read Your Bases', true],
      ['chat', 'Send Messages to Page Chat', true],
    ]);
  });
});

function fakeData(): PageData & { changed: () => void; queries: number } {
  const listeners = new Set<() => void>();
  const data = {
    queries: 0,
    queryBase: (id: string) => {
      data.queries++;
      return Promise.resolve({
        id,
        name: 'Books',
        view: { id: 'v', name: 'Table', type: 'table' },
        columns: [],
        rows: [],
        total: data.queries,
      });
    },
    searchNotes: () => Promise.resolve([{ id: 'n1', title: 'Hello', excerpt: '' }]),
    readNote: (id: string) =>
      Promise.resolve({ id, title: 'Hello', tags: [], markdown: '# Hello' }),
    listTags: () => Promise.resolve([{ tag: 'books', count: 2 }]),
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    changed: () => {
      for (const listener of listeners) listener();
    },
  };
  return data;
}

describe('a page’s data calls', () => {
  it('answer only what was allowed, and say what to allow otherwise', async () => {
    let allowed = { permissions: ['tags'] as const, network: [] };
    const { handlers } = pageDataHandlers({
      data: fakeData(),
      allowed: () => allowed,
      emit: () => undefined,
    });
    await expect(handlers['tags.list']!(undefined)).resolves.toEqual([{ tag: 'books', count: 2 }]);
    expect(() => handlers['notes.search']!({ query: 'x' })).toThrow(
      expect.objectContaining({
        code: 'not_allowed',
        message: expect.stringContaining('Search and Read Your Notes') as string,
      }),
    );
    expect(() => handlers['bases.query']!({ base: 'b' })).toThrow(
      expect.objectContaining({ code: 'not_allowed' }),
    );
    // Revoked in Page Permissions…: refused from then on.
    allowed = { permissions: [] as never, network: [] };
    expect(() => handlers['tags.list']!(undefined)).toThrow(
      expect.objectContaining({ code: 'not_allowed' }),
    );
  });

  it('refuses malformed requests', () => {
    const { handlers } = pageDataHandlers({
      data: fakeData(),
      allowed: () => ({ permissions: ['bases', 'notes', 'tags'], network: [] }),
      emit: () => undefined,
    });
    expect(() => handlers['bases.query']!({})).toThrow(
      expect.objectContaining({ code: 'bad_request' }),
    );
    expect(() => handlers['notes.read']!({ id: 'x'.repeat(65) })).toThrow(
      expect.objectContaining({ code: 'bad_request' }),
    );
  });

  it('watches a base: its rows again shortly after the notes change, until unwatched', async () => {
    vi.useFakeTimers();
    try {
      const data = fakeData();
      const events: unknown[] = [];
      const { handlers, dispose } = pageDataHandlers({
        data,
        allowed: () => ({ permissions: ['bases'], network: [] }),
        emit: (event, payload) => events.push([event, payload]),
      });
      const first = (await handlers['bases.watch']!({ base: 'b' })) as { watch: number };
      expect(first.watch).toBe(1);
      data.changed();
      data.changed();
      await vi.advanceTimersByTimeAsync(WATCH_DELAY_MS);
      expect(events).toEqual([
        ['bases.watched', { watch: 1, result: expect.objectContaining({ total: 2 }) as unknown }],
      ]);
      handlers['bases.unwatch']!({ watch: 1 });
      data.changed();
      await vi.advanceTimersByTimeAsync(WATCH_DELAY_MS);
      expect(events).toHaveLength(1);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shapes a base’s query as a page sees it', () => {
    expect(
      pageBaseOf({
        base: { id: 'b', title: 'Books' },
        view: { id: 'v', name: 'Table', type: 'table' },
        columns: [{ id: 'file.name', label: 'Name' }],
        rows: [{ id: 'n', title: 'Dune', values: { 'file.name': 'Dune' } }],
        total: 1,
      }),
    ).toEqual({
      id: 'b',
      name: 'Books',
      view: { id: 'v', name: 'Table', type: 'table' },
      columns: [{ id: 'file.name', name: 'Name' }],
      rows: [{ id: 'n', title: 'Dune', values: { 'file.name': 'Dune' } }],
      total: 1,
    });
  });
});
