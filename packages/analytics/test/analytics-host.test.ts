/**
 * Usage analytics host (`@penmoss/analytics/host`): session detail refs, the stamper, the consent
 * states, Settings → Privacy (sharing off, reset ID, forget), sending/backoff/429/4xx, limits,
 * external reload, and portable HMAC-SHA256 `refOf` parity with `node:crypto`.
 */
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_BACKOFF_MS,
  newConsentFile,
  refOf,
  SEND_EVERY_MS,
  type AnalyticsBatch,
  type ConsentFile,
  type StateName,
} from '../src/index';
import {
  Analytics,
  parseLimitChanges,
  parsePageEvents,
  parsePageQuery,
  type AnalyticsKeeping,
  type AnalyticsStatus,
  type Inserted,
  type StoreApi,
} from '../src/host';
import { AnalyticsStore } from '../src/store';

const NOW = Date.UTC(2026, 10, 19, 12);
const DAY = 86_400_000;
const BASE = 'http://127.0.0.1:8799';

interface Sent {
  readonly url: string;
  readonly body: AnalyticsBatch & { readonly install: string };
}

type Respond = (sent: Sent, signal: AbortSignal | undefined) => Promise<Response> | Response;

const accepted: Respond = (sent) =>
  new Response(
    JSON.stringify({ accepted: sent.body.events?.length ?? 0, dropped: 0, refused: [] }),
    { status: 202 },
  );

const cleanups: Array<() => void | Promise<void>> = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});

afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function memoryStore(store: AnalyticsStore): StoreApi {
  return {
    insert: (events: readonly Inserted[]) => void store.insert(events),
    markSent: (ids, at) => void store.markSent(ids, at),
    markRefused: (ids) => void store.markRefused(ids),
    setMeta: (key, value) => void store.setMeta(key, value),
    setLimits: () => {},
    counts: () => Promise.resolve(store.counts()),
    page: (query) => Promise.resolve(store.page(query)),
    outside: (limits, now) => Promise.resolve(store.outside(limits, now)),
    nextBatch: (limit) => Promise.resolve(store.nextBatch(limit)),
    meta: (key) => Promise.resolve(store.meta(key)),
    applyAnswer: (consent) => Promise.resolve(store.applyAnswer(consent)),
    sharingOff: () => Promise.resolve(store.sharingOff()),
    unsentToLocal: () => Promise.resolve(store.unsentToLocal()),
    prune: (limits, now) => store.prune(limits, now),
    close: () => {
      store.close();
      return Promise.resolve();
    },
  };
}

function world(
  options: {
    consent?: Partial<ConsentFile>;
    env?: Record<string, string>;
    hasNotebook?: boolean;
    respond?: Respond;
  } = {},
) {
  let consent: ConsentFile = { ...newConsentFile(), ...options.consent };
  let keyCounter = 1;
  const makeKey = () => keyCounter.toString(16).padStart(64, 'a');
  let refKey = makeKey();
  const keeping: AnalyticsKeeping = {
    read: () => consent,
    update: (change) => {
      consent = change(consent);
      return consent;
    },
    refKey: () => refKey,
    renewRefKey: () => {
      keyCounter += 1;
      refKey = makeKey();
    },
  };

  const clock = { now: NOW };
  const rawStore = AnalyticsStore.open(':memory:');
  const store = memoryStore(rawStore);
  const sent: Sent[] = [];
  let respond: Respond = options.respond ?? accepted;
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    const one = { url, body: JSON.parse(init?.body as string) as Sent['body'] };
    sent.push(one);
    return Promise.resolve(respond(one, init?.signal ?? undefined));
  });
  const logs = {
    bytes: vi.fn(() => Promise.resolve(2048)),
    preview: vi.fn(() => Promise.resolve(4096)),
    apply: vi.fn(() => Promise.resolve()),
  };
  const changes: AnalyticsStatus[] = [];
  const analytics = new Analytics({
    keeping,
    store,
    env: options.env ?? {},
    base: BASE,
    fields: {
      client: 'mac',
      actor: 'person',
      version: '0.2.2',
      channel: 'stable',
      os: 'macos',
      osVersion: '15.1',
    },
    hasNotebook: () => Promise.resolve(options.hasNotebook ?? true),
    logs,
    onChange: (status) => changes.push(status),
    fetch: fetch as unknown as typeof globalThis.fetch,
    now: () => clock.now,
    session: '0123456789abcdef',
  });
  cleanups.push(async () => {
    await analytics.close(50);
  });
  const counts = async (): Promise<Record<StateName, number>> => store.counts();
  const page = (n: number) => ({
    kind: 'command',
    name: 'note.new',
    props: { source: 'key' },
    at: NOW + n,
  });
  return {
    analytics,
    store,
    clock,
    sent,
    fetch,
    logs,
    changes,
    counts,
    page,
    readConsent: () => consent,
    updateConsent: (change: (file: ConsentFile) => ConsentFile) => {
      consent = change(consent);
    },
    rotateKey: () => {
      keeping.renewRefKey();
    },
    setRespond: (next: Respond) => {
      respond = next;
    },
  };
}

describe('portable HMAC-SHA256 refOf', () => {
  it('matches node:crypto across ASCII, unicode, empty and multi-block inputs', () => {
    const keys = [
      '00'.repeat(32),
      'ff'.repeat(32),
      '0123456789abcdef'.repeat(4),
      'deadbeefcafebabe0123456789abcdef9876543210fedcba0011223344556677',
    ];
    const cases: Array<['note' | 'folder', string]> = [
      ['note', ''],
      ['note', '01JB7Q3V6M8K2T9RZ4XN5C1HPD'],
      ['folder', '01JB7Q3V6M8K2T9RZ4XN5FOLDR'],
      ['note', 'café 🌿 / unicode-id'],
      ['folder', 'a'.repeat(55)],
      ['note', 'b'.repeat(56)],
      ['note', 'c'.repeat(140)],
    ];
    for (const key of keys) {
      for (const [type, id] of cases) {
        const expected = createHmac('sha256', Buffer.from(key, 'hex'))
          .update(`${type}:${id}`, 'utf8')
          .digest('hex')
          .slice(0, 16);
        expect(refOf(key, type, id)).toBe(expected);
      }
    }
  });
});

describe('session detail refs (PEN-177)', () => {
  const NOTE = '01JB7Q3V6M8K2T9RZ4XN5C1HPD';
  const FOLDER = '01JB7Q3V6M8K2T9RZ4XN5FOLDR';
  const opened = (at: number) => ({
    kind: 'note',
    name: 'open',
    props: { how: 'open', titleChars: 12, shape: ['h1:12', 'p:40'] },
    refs: { note: NOTE, folder: FOLDER },
    at,
  });

  it('stores a ref for the note and its folder, never the id, and the same ref each time', async () => {
    const w = world();
    expect(w.analytics.recordPage([opened(NOW + 1), opened(NOW + 2)])).toBe(2);
    const events = (await w.store.page({})).events;
    for (const event of events) {
      expect(event.props['note']).toMatch(/^[0-9a-f]{16}$/);
      expect(event.props['folder']).toMatch(/^[0-9a-f]{16}$/);
      expect(JSON.stringify(event)).not.toContain(NOTE);
      expect(JSON.stringify(event)).not.toContain(FOLDER);
    }
    expect(events[0]!.props['note']).toBe(events[1]!.props['note']);
    expect(events[0]!.props['note']).not.toBe(events[0]!.props['folder']);
    expect(events[0]!.props['note']).toBe(w.analytics.refOf('note', NOTE));
  });

  it('makes a new key with a new ID: Reset My Analytics ID and Delete My Shared Data', async () => {
    const w = world();
    const first = w.analytics.refOf('note', NOTE);
    await w.analytics.resetId();
    const second = w.analytics.refOf('note', NOTE);
    expect(second).not.toBe(first);
    expect(await w.analytics.forget()).toEqual({ outcome: 'ok' });
    expect(w.analytics.refOf('note', NOTE)).not.toBe(second);
  });

  it('names an event queued before Reset My Analytics ID by the old key, and keeps it here', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    const old = w.analytics.refOf('note', NOTE);
    w.analytics.recordPage([opened(NOW - 2)]);
    const burst = {
      kind: 'note',
      name: 'typing',
      props: { block: 1, typed: 6, deleted: 0 },
      refs: { note: NOTE },
      at: NOW - 1,
    };
    await w.analytics.resetId();
    const renewed = w.analytics.refOf('note', NOTE);
    expect(renewed).not.toBe(old);
    expect(w.analytics.recordPage([burst, { ...burst, at: NOW + 1 }])).toBe(2);
    const events = (await w.store.page({})).events.filter((event) => event.name === 'typing');
    const late = events.find((event) => event.at === NOW - 1)!;
    const after = events.find((event) => event.at === NOW + 1)!;
    expect(late.props['note']).toBe(old);
    expect(late.state).toBe('local');
    expect(after.props['note']).toBe(renewed);
    expect(after.state).toBe('waiting');
    await w.analytics.sendNow();
    const sent = w.sent.flatMap((batch) => batch.body.events);
    expect(sent.map((event) => event.at)).toEqual([NOW + 1]);
    expect(JSON.stringify(w.sent)).not.toContain(old);
  });

  it('names an event queued before Delete My Shared Data by the old key, and never sends it', async () => {
    const w = world({
      consent: { consent: 'yes', sharingSince: NOW },
      respond: () => new Response(null, { status: 202 }),
    });
    const old = w.analytics.refOf('note', NOTE);
    expect(await w.analytics.forget()).toEqual({ outcome: 'ok' });
    expect(w.analytics.recordPage([opened(NOW - 1)])).toBe(1);
    const [late] = (await w.store.page({})).events;
    expect(late!.props['note']).toBe(old);
    expect(late!.state).toBe('local');
    expect(w.analytics.refOf('note', NOTE)).not.toBe(old);
  });

  it('names an event queued before an external reset by the old key', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    const old = w.analytics.refOf('note', NOTE);
    w.updateConsent((file) => ({ ...file, install: 'f'.repeat(32) }));
    w.rotateKey();
    await w.analytics.reload();
    expect(w.analytics.recordPage([opened(NOW - 1), opened(NOW + 1)])).toBe(2);
    const events = (await w.store.page({})).events;
    const late = events.find((event) => event.at === NOW - 1)!;
    const after = events.find((event) => event.at === NOW + 1)!;
    expect(late.props['note']).toBe(old);
    expect(late.state).toBe('local');
    expect(after.props['note']).not.toBe(old);
  });

  it('drops a ref id that is not a string, and an event of a new kind from a page with a prop it may not have', async () => {
    const w = world();
    const kept = w.analytics.recordPage([
      { ...opened(NOW), refs: { note: 42, folder: { id: 'x' } } },
      { ...opened(NOW), props: { title: 'Plans for the week' } },
    ]);
    expect(kept).toBe(1);
    const [event] = (await w.store.page({})).events;
    expect(event!.props).toEqual({ how: 'open', titleChars: 12, shape: ['h1:12', 'p:40'] });
  });
});

describe('the stamper', () => {
  it('stamps one session, seq in arrival order and the client fields on every event', async () => {
    const w = world();
    expect(w.analytics.recordPage([w.page(1), w.page(2)])).toBe(2);
    w.clock.now = NOW + 2;
    expect(w.analytics.record('app', 'launch', { notebooks: '1' })).toBe(true);
    expect(w.analytics.recordPage([{ ...w.page(3), sizeClass: 'expanded' }])).toBe(1);
    const events = (await w.store.page({})).events;
    expect(events.map((event) => event.seq)).toEqual([3, 2, 1, 0]);
    expect(events[0]).toMatchObject({
      session: '0123456789abcdef',
      client: 'mac',
      actor: 'person',
      version: '0.2.2',
      channel: 'stable',
      os: 'macos',
      osVersion: '15.1',
      sizeClass: 'expanded',
      at: NOW + 3,
      state: 'pending',
    });
    expect(events[1]).toMatchObject({ kind: 'app', name: 'launch', at: NOW + 2 });
  });

  it('drops what the catalogue does not allow, without using up a seq', async () => {
    const w = world();
    const kept = w.analytics.recordPage([
      { kind: 'command', name: 'note.new', props: { source: 'key' }, at: NOW },
      { kind: 'command', name: 'note.My secret title', props: {}, at: NOW },
      { kind: 'command', name: 'note.new', props: { source: 'Okapicanary Folder' }, at: NOW },
      { kind: 'command', name: 'note.new', props: { title: 'x' }, at: NOW },
      'not an event',
      { kind: 'screen', name: 'home', at: NOW + 1, props: { from: 'home' } },
    ]);
    expect(kept).toBe(2);
    const events = (await w.store.page({})).events;
    expect(events.map((event) => [event.seq, event.name])).toEqual([
      [1, 'home'],
      [0, 'note.new'],
    ]);
    expect(w.analytics.record('menu', 'a note title')).toBe(false);
  });

  it('takes host’s clock for a page time that is far off', async () => {
    const w = world();
    w.analytics.recordPage([{ kind: 'command', name: 'note.new', props: {}, at: NOW - 3 * DAY }]);
    w.analytics.recordPage([{ kind: 'command', name: 'note.new', props: {}, at: 'soon' }]);
    const events = (await w.store.page({})).events;
    expect(events.map((event) => event.at)).toEqual([NOW, NOW]);
  });

  it('checks what a page sends before anything is made of it', () => {
    expect(parsePageEvents('x')).toEqual([]);
    expect(
      parsePageEvents(Array.from({ length: 500 }, () => ({ kind: 'app', name: 'launch', at: 1 }))),
    ).toHaveLength(200);
    expect(
      parsePageQuery({ state: 'sent', client: 'cli', limit: 5000, before: { at: 1, id: 2 } }),
    ).toEqual({
      state: 'sent',
      client: 'cli',
      limit: 1000,
      before: { at: 1, id: 2 },
    });
    expect(parsePageQuery({ state: 'drop table', client: 7, after: { at: 'x' } })).toEqual({});
    expect(
      parseLimitChanges({ 'events.days': 3, 'events.max': 1, 'logs.files': 9, other: 2 }),
    ).toEqual({
      'events.days': 3,
    });
  });
});

describe('the answer and the states (O3)', () => {
  it('records pending with no answer, and sends nothing (AC10, AC11)', async () => {
    const w = world();
    w.analytics.recordPage([w.page(1)]);
    expect(await w.analytics.sendNow()).toBeNull();
    expect(w.fetch).not.toHaveBeenCalled();
    expect(await w.counts()).toMatchObject({ pending: 1 });
  });

  it('asks once there is a notebook and no answer', async () => {
    expect((await world({ hasNotebook: false }).analytics.status()).ask).toBe(false);
    const w = world();
    expect(await w.analytics.status()).toMatchObject({ ask: true, consent: null, optedOut: false });
    await w.analytics.answer('no');
    expect((await w.analytics.status()).ask).toBe(false);
  });

  it('Yes sends what was recorded before it, the first run included, in seq order (AC12)', async () => {
    const w = world();
    w.analytics.recordPage([w.page(1), w.page(2)]);
    w.clock.now = NOW + 2;
    w.analytics.record('firstrun', 'consent');
    const status = await w.analytics.answer('yes');
    expect(status).toMatchObject({ consent: 'yes', counts: { pending: 0, waiting: 3 } });
    expect(w.readConsent()).toMatchObject({
      consent: 'yes',
      answeredAt: NOW + 2,
      askedVersion: '0.2.2',
      sharingSince: NOW + 2,
    });
    w.analytics.recordPage([w.page(3)]);
    expect(await w.analytics.sendNow()).toEqual({ kind: 'sent', sent: 4, refused: 0 });
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.url).toBe(`${BASE}/v1/batch`);
    expect(w.sent[0]!.body.install).toBe(status.install);
    expect(w.sent[0]!.body.events.map((event) => event.seq)).toEqual([0, 1, 2, 3]);
    expect(await w.counts()).toMatchObject({ waiting: 0, sent: 4 });
    expect((await w.analytics.status()).lastBatch).toBe(JSON.stringify(w.sent[0]!.body));
  });

  it('No keeps them here for good, even once sharing is turned on later (AC12)', async () => {
    const w = world();
    w.analytics.recordPage([w.page(1)]);
    await w.analytics.answer('no');
    w.analytics.recordPage([w.page(2)]);
    expect(await w.analytics.sendNow()).toBeNull();
    expect(w.fetch).not.toHaveBeenCalled();
    expect(await w.counts()).toMatchObject({ local: 2, pending: 0 });
    const on = await w.analytics.setSharing(true);
    expect(on).toMatchObject({ consent: 'yes', sharingSince: NOW, counts: { local: 2 } });
    w.analytics.recordPage([w.page(3)]);
    await w.analytics.sendNow();
    expect(w.sent.flatMap((batch) => batch.body.events.map((event) => event.seq))).toEqual([2]);
    expect(await w.counts()).toMatchObject({ local: 2, sent: 1 });
  });

  it('keeps every event here with DO_NOT_TRACK, whatever the answer', async () => {
    const w = world({ env: { DO_NOT_TRACK: '1' }, consent: { consent: 'yes', sharingSince: NOW } });
    w.analytics.recordPage([w.page(1)]);
    expect(await w.analytics.sendNow()).toBeNull();
    expect(w.fetch).not.toHaveBeenCalled();
    expect(await w.analytics.status()).toMatchObject({ optedOut: true, counts: { local: 1 } });
  });

  it('turning the switch on with no answer yet is the answer: what waited goes too', async () => {
    const w = world();
    w.analytics.recordPage([w.page(1)]);
    await w.analytics.setSharing(true);
    expect(await w.counts()).toMatchObject({ waiting: 1, pending: 0 });
  });
});

describe('Settings → Privacy (AC16)', () => {
  it('sharing off: waiting events are Not Shared at once, and a batch in flight stops', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    let started!: () => void;
    const inFlight = new Promise<void>((resolve) => {
      started = resolve;
    });
    w.setRespond(
      (_sent, signal) =>
        new Promise<Response>((_resolve, reject) => {
          started();
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    w.analytics.recordPage([w.page(1), w.page(2)]);
    const sending = w.analytics.sendNow();
    await inFlight;
    const off = await w.analytics.setSharing(false);
    expect(await sending).toBeNull();
    expect(off).toMatchObject({
      consent: 'no',
      sharingSince: null,
      counts: { waiting: 0, local: 2 },
    });
    expect(await w.counts()).toMatchObject({ sent: 0, local: 2 });
    w.analytics.recordPage([w.page(3)]);
    expect(await w.counts()).toMatchObject({ local: 3 });
    expect(w.changes.at(-1)?.consent).toBe('no');
  });

  it('Reset My Analytics ID: a new ID, and what was not sent stays here, Not Shared', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    const before = (await w.analytics.status()).install;
    w.analytics.recordPage([w.page(1)]);
    const after = await w.analytics.resetId();
    expect(after.install).not.toBe(before);
    expect(after.install).toMatch(/^[0-9a-f]{32}$/);
    expect(w.readConsent().install).toBe(after.install);
    expect(after.counts).toMatchObject({ waiting: 0, local: 1 });
    w.analytics.recordPage([w.page(2)]);
    await w.analytics.sendNow();
    expect(w.sent[0]!.body.install).toBe(after.install);
    expect(w.sent[0]!.body.events.map((event) => event.seq)).toEqual([1]);
  });

  it('Delete My Shared Data: the server forgets the old ID, then a new one', async () => {
    const w = world({
      consent: { consent: 'yes', sharingSince: NOW },
      respond: () => new Response(null, { status: 202 }),
    });
    const before = (await w.analytics.status()).install;
    w.analytics.recordPage([w.page(1)]);
    expect(await w.analytics.forget()).toEqual({ outcome: 'ok' });
    expect(w.sent[0]).toEqual({ url: `${BASE}/v1/forget`, body: { v: 1, install: before } });
    const after = await w.analytics.status();
    expect(after.install).not.toBe(before);
    expect(after.counts).toMatchObject({ waiting: 0, local: 1 });
  });

  it('Delete My Shared Data offline or refused changes nothing', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    const before = await w.analytics.status();
    w.analytics.recordPage([w.page(1)]);
    w.setRespond(() => {
      throw new TypeError('fetch failed');
    });
    expect(await w.analytics.forget()).toEqual({ outcome: 'offline' });
    w.setRespond(() => new Response('{}', { status: 500 }));
    expect(await w.analytics.forget()).toEqual({ outcome: 'failed' });
    const after = await w.analytics.status();
    expect(after.install).toBe(before.install);
    expect(after.counts).toMatchObject({ waiting: 1 });
  });
});

describe('sending (AC17)', () => {
  it('offline, a 5xx or a timeout keeps the events and backs off to an hour, never throwing', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    w.analytics.recordPage([w.page(1), w.page(2)]);
    w.setRespond(() => {
      throw new TypeError('fetch failed');
    });
    expect(await w.analytics.sendNow()).toEqual({ kind: 'retry', status: null });
    expect(w.analytics.nextSendIn).toBe(SEND_EVERY_MS);
    w.setRespond(() => new Response('', { status: 503 }));
    expect(await w.analytics.sendNow()).toEqual({ kind: 'retry', status: 503 });
    expect(w.analytics.nextSendIn).toBe(2 * SEND_EVERY_MS);
    w.setRespond(
      (_sent, signal) =>
        new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('timeout')));
        }),
    );
    const slow = w.analytics.sendNow();
    await vi.waitFor(() => expect(w.fetch).toHaveBeenCalledTimes(3));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await slow).toEqual({ kind: 'retry', status: null });
    expect(w.analytics.nextSendIn).toBe(4 * SEND_EVERY_MS);
    w.setRespond(() => {
      throw new TypeError('fetch failed');
    });
    for (let i = 0; i < 10; i++) await w.analytics.sendNow();
    expect(w.analytics.nextSendIn).toBe(MAX_BACKOFF_MS);
    expect(await w.counts()).toMatchObject({ waiting: 2, sent: 0 });
    w.setRespond(accepted);
    expect(await w.analytics.sendNow()).toEqual({ kind: 'sent', sent: 2, refused: 0 });
    expect(w.analytics.nextSendIn).toBe(SEND_EVERY_MS);
  });

  it('a 4xx refuses the batch; 429 waits as long as Retry-After says', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    w.analytics.recordPage([w.page(1)]);
    w.setRespond(() => new Response('', { status: 429, headers: { 'retry-after': '120' } }));
    expect(await w.analytics.sendNow()).toEqual({
      kind: 'retry',
      status: 429,
      retryAfterMs: 120_000,
    });
    expect(w.analytics.nextSendIn).toBe(120_000);
    w.setRespond(() => new Response('', { status: 400 }));
    expect(await w.analytics.sendNow()).toEqual({ kind: 'refused', refused: 1, status: 400 });
    expect(await w.counts()).toMatchObject({ refused: 1, waiting: 0 });
  });

  it('marks refused the events the endpoint names by index', async () => {
    const w = world({
      consent: { consent: 'yes', sharingSince: NOW },
      respond: () =>
        new Response(JSON.stringify({ accepted: 1, dropped: 1, refused: [1] }), { status: 202 }),
    });
    w.analytics.recordPage([w.page(1), w.page(2)]);
    expect(await w.analytics.sendNow()).toEqual({ kind: 'sent', sent: 1, refused: 1 });
    const events = (await w.store.page({})).events;
    expect(events.map((event) => [event.seq, event.state])).toEqual([
      [1, 'refused'],
      [0, 'sent'],
    ]);
  });

  it('sends every minute, and at once when 25 wait', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    w.analytics.start();
    expect(w.analytics.nextSendIn).toBe(SEND_EVERY_MS);
    w.analytics.recordPage(Array.from({ length: 24 }, (_, i) => w.page(i)));
    expect(w.analytics.nextSendIn).toBe(SEND_EVERY_MS);
    w.analytics.recordPage([w.page(25)]);
    expect(w.analytics.nextSendIn).toBe(0);
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(w.sent).toHaveLength(1));
    expect(w.sent[0]!.body.events).toHaveLength(25);
  });

  it('sends at most 200 at a time, the next batch soon after', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    for (let i = 0; i < 3; i++)
      w.analytics.recordPage(Array.from({ length: 100 }, (_, n) => w.page(i * 100 + n)));
    expect(await w.analytics.sendNow()).toEqual({ kind: 'sent', sent: 200, refused: 0 });
    expect(w.analytics.nextSendIn).toBeLessThan(SEND_EVERY_MS);
    expect(await w.analytics.sendNow()).toEqual({ kind: 'sent', sent: 100, refused: 0 });
    expect(await w.counts()).toMatchObject({ sent: 300 });
  });

  it('records quit and starts a last send as the app quits', async () => {
    const w = world({ consent: { consent: 'yes', sharingSince: NOW } });
    w.analytics.recordPage([w.page(1)]);
    w.clock.now = NOW + 5;
    w.analytics.quitting();
    w.analytics.quitting();
    await vi.waitFor(() => expect(w.sent).toHaveLength(1));
    expect(w.sent[0]!.body.events.map((event) => event.name)).toEqual(['note.new', 'quit']);
  });
});

describe('the limits', () => {
  it('previews what lower limits would delete, and saves and prunes them at once', async () => {
    const w = world({ consent: { consent: 'no' } });
    w.analytics.recordPage([
      { kind: 'command', name: 'note.new', props: {}, at: NOW - 20 * 3_600_000 },
    ]);
    w.clock.now = NOW + 3 * DAY;
    w.analytics.recordPage([{ kind: 'command', name: 'note.new', props: {}, at: NOW + 3 * DAY }]);
    expect(await w.analytics.preview({ 'events.days': 2 })).toEqual({ events: 1, logBytes: 4096 });
    expect(w.logs.preview).toHaveBeenCalledWith(
      expect.objectContaining({ 'events.days': 2, 'logs.days': 7 }),
    );
    expect(await w.counts()).toMatchObject({ local: 2 });
    const status = await w.analytics.setLimits({ 'events.days': 2, 'report.lines': 50 });
    expect(status.limits).toMatchObject({
      'events.days': 2,
      'report.lines': 50,
      'events.max': 200_000,
    });
    expect(status.counts).toMatchObject({ local: 1 });
    expect(w.readConsent().limits).toEqual({ 'events.days': 2, 'report.lines': 50 });
    expect(w.logs.apply).toHaveBeenLastCalledWith(expect.objectContaining({ 'report.lines': 50 }));
    await w.analytics.setLimits({ 'events.days': 999 });
    expect(w.readConsent().limits).toEqual({ 'events.days': 2, 'report.lines': 50 });
    await w.analytics.setLimits(null);
    expect(w.readConsent().limits).toEqual({});
  });
});

describe('external consent changes (reload)', () => {
  it('follows an answer, a new ID and new limits written externally', async () => {
    const w = world();
    w.analytics.recordPage([w.page(1)]);
    w.updateConsent((file) => ({ ...file, consent: 'yes', sharingSince: NOW }));
    await w.analytics.reload();
    expect(await w.counts()).toMatchObject({ waiting: 1 });
    w.analytics.recordPage([w.page(2)]);
    expect(await w.counts()).toMatchObject({ waiting: 2 });
    w.updateConsent((file) => ({ ...file, install: 'f'.repeat(32) }));
    await w.analytics.reload();
    expect(await w.counts()).toMatchObject({ waiting: 0, local: 2 });
    expect(w.changes.at(-1)?.install).toBe('f'.repeat(32));
    w.updateConsent((file) => ({ ...file, consent: 'no', sharingSince: null }));
    w.analytics.recordPage([w.page(3)]);
    await w.analytics.reload();
    expect(await w.counts()).toMatchObject({ waiting: 0, local: 3 });
    w.updateConsent((file) => ({ ...file, limits: { 'logs.files': 1 } }));
    await w.analytics.reload();
    expect(w.logs.apply).toHaveBeenLastCalledWith(expect.objectContaining({ 'logs.files': 1 }));
  });
});
