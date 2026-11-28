// @vitest-environment happy-dom
/**
 * A kept browser's usage analytics at a relay's `/app` (PEN-203, A1713): the page's bridge
 * (`appDesktop`'s `analytics`) over the relay's real record (`BrowserAnalytics`: the Mac's host and
 * store), on SQLite as a Durable Object has it, with the ingest faked. Nothing leaves before Yes;
 * then the page's events reach the ingest as `client: browser` when the tab is hidden. A shared
 * computer's bridge has no record at all.
 */
import { DatabaseSync } from 'node:sqlite';
import type { AnalyticsBatch } from '@penmoss/core/analytics';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyticsCall, BrowserAnalytics, osNamed } from '../../../relay/src/browser-analytics';
import { MemoryBlobs, type SqlStorageLike } from '../../../relay/src/storage';
import type { DesktopAnalyticsStatus } from '../../src/desktop/bridge';
import { appDesktop, type AppSession } from '../../src/relay/app-bridge';

const BROWSER = 'e5'.repeat(16);
const CHROME_ON_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SESSION: AppSession = {
  login: 'htxryan',
  csrf: 'c'.repeat(48),
  mode: 'kept',
  relay: 'https://mcp.penmoss.test',
  version: 'development',
  app: null,
};

/** A Durable Object's SQLite, as the record uses it, over Node's. */
function objectStorage(): SqlStorageLike {
  const db = new DatabaseSync(':memory:');
  return {
    sql: {
      exec: (query, ...bindings) => ({
        toArray: () => {
          if (bindings.length === 0 && query.trim().includes(';')) {
            db.exec(query);
            return [];
          }
          return db.prepare(query).all(...(bindings as never[]));
        },
      }),
    },
    transactionSync: (run) => {
      db.exec('BEGIN');
      try {
        const result = run();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** The relay's record for one browser, and the page's calls to it. */
function relay(
  build: { deployed: boolean; version: string } = { deployed: false, version: '0.0.0' },
) {
  const batches: AnalyticsBatch[] = [];
  const record = new BrowserAnalytics({
    storage: objectStorage(),
    blobs: new MemoryBlobs(),
    env: { PENMOSS_ANALYTICS_URL: 'https://t.penmoss.test' },
    ...build,
    fetch: (_input, init) => {
      batches.push(JSON.parse(init?.body as string) as AnalyticsBatch);
      return Promise.resolve(Response.json({ refused: [] }, { status: 202 }));
    },
  });
  const asked: Array<{ browser: string; os: string }> = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    expect(input).toBe('/app/analytics');
    const body = JSON.parse(init?.body as string) as { browser: string; os: string; call: unknown };
    asked.push({ browser: body.browser, os: body.os });
    const call = analyticsCall(body.call);
    if (!call) return Response.json({ ok: false }, { status: 400 });
    const value = await record.call(call, { os: osNamed(body.os), optedOut: false });
    return Response.json({ ok: true, value });
  };
  return { batches, asked, fetch };
}

const hide = () => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('usage analytics in a kept browser', () => {
  it('asks, sends nothing before Yes, then sends the page’s events as a browser’s', async () => {
    const { batches, asked, fetch } = relay();
    const bridge = appDesktop({
      session: SESSION,
      browser: BROWSER,
      fetch,
      userAgent: CHROME_ON_WINDOWS,
    });
    const analytics = bridge.analytics!;
    const first = await analytics.status();
    expect(first).toMatchObject({ consent: null, ask: true, optedOut: false, logBytes: 0 });
    expect(first.install).toMatch(/^[0-9a-f]{32}$/);

    const seen: DesktopAnalyticsStatus[] = [];
    analytics.onChange((status) => seen.push(status));
    analytics.record([
      { kind: 'click', name: 'browser.this-computer.mine', at: Date.now(), sizeClass: 'expanded' },
    ]);
    hide();
    await vi.waitFor(async () =>
      expect((await analytics.status()).counts).toMatchObject({ pending: 1 }),
    );
    expect(batches).toEqual([]);

    const answered = await analytics.answer('yes');
    expect(answered.consent).toBe('yes');
    expect(seen.at(-1)?.consent).toBe('yes');
    await vi.waitFor(() => expect(batches).toHaveLength(1));
    expect(batches[0]!.install).toBe(first.install);
    expect(batches[0]!.events[0]).toMatchObject({
      client: 'browser',
      os: 'windows',
      channel: 'dev',
      kind: 'click',
      name: 'browser.this-computer.mine',
    });
    expect(asked.every((each) => each.browser === BROWSER && each.os === 'windows')).toBe(true);

    // The viewer pages through the relay's record, as a Mac's through its own.
    const page = await analytics.page({ state: 'all' });
    expect(page.events).toHaveLength(1);
    expect(await analytics.showLogFile()).toBe(false);
  });

  // A1715: a deployed relay's events carry the Mac build's version that goes with it, and its
  // channel by the Mac's rule.
  it('sends a deployed relay’s events with the Mac build’s version and channel', async () => {
    const { batches, fetch } = relay({ deployed: true, version: '0.2.1-alpha.1653' });
    const analytics = appDesktop({
      session: SESSION,
      browser: BROWSER,
      fetch,
      userAgent: CHROME_ON_WINDOWS,
    }).analytics!;
    await analytics.answer('yes');
    analytics.record([
      { kind: 'click', name: 'browser.this-computer.mine', at: Date.now(), sizeClass: 'expanded' },
    ]);
    hide();
    await vi.waitFor(() => expect(batches.flatMap((batch) => batch.events)).not.toEqual([]));
    expect(batches.flatMap((batch) => batch.events)).toContainEqual(
      expect.objectContaining({ client: 'browser', version: '0.2.1-alpha.1653', channel: 'alpha' }),
    );
  });

  it('has no record on a shared computer', () => {
    const { fetch } = relay();
    const bridge = appDesktop({ session: { ...SESSION, mode: 'shared' }, browser: null, fetch });
    expect(bridge.analytics).toBeUndefined();
  });
});
