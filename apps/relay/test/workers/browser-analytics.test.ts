/**
 * A kept browser's usage record on its relay (PEN-203, A1713), in workerd: core's host and store
 * in an object of the browser's own, over its SQLite. Nothing leaves before the browser's own Yes,
 * then its events reach the ingest (faked) as `client: browser` under its own install id. A shared
 * computer keeps none; Global Privacy Control keeps them here; Sign Out forgets the record.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsBatch } from '@penmoss/core/analytics';
import { call, keepTestApp } from './support';
import { fakeSignIn, ownHeaders, signedIn, type PageSession } from './browser-support';

const BROWSER = 'b7'.repeat(16);
let batches: AnalyticsBatch[] = [];

beforeEach(async () => {
  fakeSignIn();
  const signIn = vi.mocked(globalThis.fetch).getMockImplementation()!;
  batches = [];
  vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === 'https://t.penmoss.test' && url.pathname === '/v1/batch') {
      batches.push(JSON.parse(init?.body as string) as AnalyticsBatch);
      return Response.json({ refused: [] }, { status: 202 });
    }
    return signIn(input, init);
  });
  await keepTestApp();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const post = (session: PageSession, path: string, body: unknown, headers = {}) =>
  call(path, {
    method: 'POST',
    headers: { ...ownHeaders(session), 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

interface Status {
  readonly consent: 'yes' | 'no' | null;
  readonly ask: boolean;
  readonly install: string;
  readonly counts: Record<string, number>;
}

const ask = async (
  session: PageSession,
  request: Record<string, unknown>,
  browser = BROWSER,
  headers = {},
) => {
  const response = await post(
    session,
    '/app/analytics',
    { browser, os: 'windows', call: request },
    headers,
  );
  const answer = await response.json<{ ok: boolean; value?: unknown }>();
  return { status: response.status, ...answer };
};

const status = async (session: PageSession, browser = BROWSER, headers = {}) =>
  (await ask(session, { op: 'status' }, browser, headers)).value as Status;

const clicked = (at: number) => ({
  kind: 'click',
  name: 'browser.this-computer.mine',
  props: {},
  at,
  sizeClass: 'expanded',
});

async function keptSession(): Promise<PageSession> {
  const session = await signedIn();
  await post(session, '/app/session', { mode: 'kept' });
  return session;
}

describe('a kept browser’s usage record', () => {
  it('asks first, sends nothing before Yes, then sends as a browser under its own id', async () => {
    const session = await keptSession();
    const first = await status(session);
    expect(first).toMatchObject({ consent: null, ask: true });
    expect(first.install).toMatch(/^[0-9a-f]{32}$/);

    const recorded = await ask(session, { op: 'record', events: [clicked(Date.now())] });
    expect(recorded.value).toEqual({ kept: 1 });
    expect((await status(session)).counts).toMatchObject({ pending: 1 });
    expect(batches).toEqual([]);

    await ask(session, { op: 'answer', consent: 'yes' });
    await vi.waitFor(() => expect(batches).toHaveLength(1));
    const [batch] = batches;
    expect(batch!.install).toBe(first.install);
    expect(batch!.events).toHaveLength(1);
    expect(batch!.events[0]).toMatchObject({
      client: 'browser',
      actor: 'person',
      os: 'windows',
      kind: 'click',
      name: 'browser.this-computer.mine',
    });
    await vi.waitFor(async () => expect((await status(session)).counts).toMatchObject({ sent: 1 }));

    // Each kept browser is an install of its own.
    expect((await status(session, 'c4'.repeat(16))).install).not.toBe(first.install);
  });

  it('keeps everything here with No, and with Global Privacy Control', async () => {
    const session = await keptSession();
    await ask(session, { op: 'answer', consent: 'no' });
    await ask(session, { op: 'record', events: [clicked(Date.now())], background: true });
    expect((await status(session)).counts).toMatchObject({ local: 1 });

    const other = 'd2'.repeat(16);
    const gpc = { 'sec-gpc': '1' };
    await ask(session, { op: 'answer', consent: 'yes' }, other, gpc);
    await ask(
      session,
      { op: 'record', events: [clicked(Date.now())], background: true },
      other,
      gpc,
    );
    expect((await status(session, other, gpc)).counts).toMatchObject({ local: 1 });
    expect(batches).toEqual([]);
  });

  it('keeps none for a shared computer', async () => {
    const session = await signedIn();
    await post(session, '/app/session', { mode: 'shared' });
    const answer = await ask(session, { op: 'status' });
    expect(answer.status).toBe(403);
    expect(answer).toMatchObject({ ok: false, error: { code: 'shared' } });
  });

  it('is only the page’s to ask, and only of a browser by its id', async () => {
    const session = await keptSession();
    const elsewhere = await post(
      session,
      '/app/analytics',
      { browser: BROWSER, call: { op: 'status' } },
      { 'x-penmoss-csrf': 'x'.repeat(48) },
    );
    expect(elsewhere.status).toBe(403);
    expect((await ask(session, { op: 'status' }, 'not-an-id')).status).toBe(400);
    expect((await ask(session, { op: 'drop tables' })).status).toBe(400);
  });

  it('goes at Sign Out', async () => {
    const session = await keptSession();
    const before = await status(session);
    await ask(session, { op: 'record', events: [clicked(Date.now())] });
    await post(session, '/app/sign-out', { browser: BROWSER });
    const again = await keptSession();
    const after = await status(again);
    expect(after.install).not.toBe(before.install);
    expect(after.counts).toMatchObject({ pending: 0 });
  });
});
