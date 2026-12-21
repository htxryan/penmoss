/**
 * A kept browser's usage record (PEN-203, A1713), on its relay: the Mac's own analytics, core's
 * host (`@penmoss/analytics/host`) and store (`AnalyticsStore`), in a Durable Object of its
 * own per browser (`analytics:<browser id>`), over that object's SQLite. The answer and the ref
 * key are kept beside the events in its blobs, as a Mac keeps them in `~/.penmoss`. The page's
 * `analytics` bridge (apps/web/src/relay/app-bridge.ts) calls it through `/app/analytics`.
 *
 * - A shared computer records nothing: the route refuses it, and the page has no record to ask.
 * - Events leave only with the browser's own Yes, sent from here to the ingest Worker
 *   (t.penmoss.app) with this browser's install id, as `client: browser`.
 * - Global Privacy Control or Do Not Track from the browser keeps them here, as DO_NOT_TRACK does
 *   on a Mac.
 * - It sends while the page is open: every minute, at 25 waiting, and when the tab is hidden;
 *   what waits when the object sleeps goes at the next visit.
 */
import {
  channelOf,
  newConsentFile,
  OSES,
  parseConsentFile,
  type AnalyticsOs,
  type ConsentFile,
  type StoredEvent,
} from '@penmoss/analytics';
import {
  Analytics,
  parseLimitChanges,
  parsePageQuery,
  type AnalyticsKeeping,
  type EventLimits,
  type Inserted,
  type StoreApi,
} from '@penmoss/analytics/host';
import { analyticsBase, AnalyticsStore, type StoreDatabase } from '@penmoss/analytics/store';
import type { Blobs, SqlStorageLike } from './storage';
import { bestEffort } from '@penmoss/core/best-effort';

/** What a browser's page asks of its record. */
export type AnalyticsCall =
  | { readonly op: 'record'; readonly events: unknown; readonly background?: boolean }
  | { readonly op: 'status' }
  | { readonly op: 'answer'; readonly consent: 'yes' | 'no' }
  | { readonly op: 'setSharing'; readonly on: boolean }
  | { readonly op: 'resetId' }
  | { readonly op: 'forget' }
  | { readonly op: 'page'; readonly query: unknown }
  | { readonly op: 'preview'; readonly changes: unknown }
  | { readonly op: 'setLimits'; readonly changes: unknown };

/** What the browser says of itself: its system, whether it asks not to be tracked, and client kind. */
export interface BrowserContext {
  readonly os: AnalyticsOs;
  readonly optedOut: boolean;
  readonly client?: 'browser' | 'extension';
}

/** A call from the page, checked; null for anything else. */
export function analyticsCall(value: unknown): AnalyticsCall | null {
  if (!value || typeof value !== 'object') return null;
  const call = value as Record<string, unknown>;
  switch (call.op) {
    case 'record':
      return { op: 'record', events: call.events, background: call.background === true };
    case 'status':
    case 'resetId':
    case 'forget':
      return { op: call.op };
    case 'answer':
      return call.consent === 'yes' || call.consent === 'no'
        ? { op: 'answer', consent: call.consent }
        : null;
    case 'setSharing':
      return typeof call.on === 'boolean' ? { op: 'setSharing', on: call.on } : null;
    case 'page':
      return { op: 'page', query: call.query };
    case 'preview':
    case 'setLimits':
      return { op: call.op, changes: call.changes };
    default:
      return null;
  }
}

/** The system a page names, if it is one events know. */
export const osNamed = (value: unknown): AnalyticsOs =>
  OSES.includes(value as AnalyticsOs) ? (value as AnalyticsOs) : 'other';

const SKIPPED = /^\s*(PRAGMA|BEGIN|COMMIT|ROLLBACK)\b/i;

/**
 * The store's database over a Durable Object's SQLite: its own transaction in place of BEGIN and
 * COMMIT, and no PRAGMAs (the object's storage tunes and vacuums itself). A statement's changes
 * are SQLite's `changes()`, which leaves out what the counting triggers wrote.
 */
function sqlDatabase(storage: SqlStorageLike): StoreDatabase {
  const none = { run: () => ({ changes: 0 }), get: () => undefined, all: () => [] };
  return {
    exec: (sql) => {
      if (!SKIPPED.test(sql)) storage.sql.exec(sql).toArray();
    },
    prepare: (sql) => {
      if (/^\s*PRAGMA\s+freelist_count/i.test(sql)) {
        return { ...none, get: () => ({ freelist_count: 0 }) };
      }
      if (SKIPPED.test(sql)) return none;
      return {
        run: (...params) => {
          storage.sql.exec(sql, ...params).toArray();
          const [row] = storage.sql.exec('SELECT changes() AS n').toArray();
          return { changes: Number(row?.n ?? 0) };
        },
        get: (...params) => storage.sql.exec(sql, ...params).toArray()[0],
        all: (...params) => storage.sql.exec(sql, ...params).toArray(),
      };
    },
    close: () => undefined,
  };
}

/** The host's store over the object's SQLite, which answers at once. */
function objectStore(store: AnalyticsStore): StoreApi {
  let limits: EventLimits | null = null;
  return {
    insert: (events: readonly Inserted[]) => void store.insert(events),
    markSent: (ids, at) => store.markSent(ids, at),
    markRefused: (ids) => store.markRefused(ids),
    setMeta: (key, value) => store.setMeta(key, value),
    // A Mac prunes hourly; an object wakes for a visit, so it prunes as it starts.
    setLimits: (next) => {
      const first = limits === null;
      limits = next;
      if (first) void bestEffort(store.prune(next, Date.now()));
    },
    counts: () => Promise.resolve(store.counts()),
    page: (query) => Promise.resolve(store.page(query)),
    outside: (next, now) => Promise.resolve(store.outside(next, now)),
    nextBatch: (limit): Promise<StoredEvent[]> => Promise.resolve(store.nextBatch(limit)),
    meta: (key) => Promise.resolve(store.meta(key)),
    applyAnswer: (consent) => Promise.resolve(store.applyAnswer(consent)),
    sharingOff: () => Promise.resolve(store.sharingOff()),
    unsentToLocal: () => Promise.resolve(store.unsentToLocal()),
    prune: (next, now) => store.prune(next, now),
    close: () => Promise.resolve(),
  };
}

const CONSENT_KEY = 'analytics/consent';
const REF_KEY = 'analytics/ref-key';
const text = new TextDecoder();
const bytes = new TextEncoder();

/** A new ref key: 32 random bytes as hex, as a Mac makes one. */
const newRefKey = () =>
  [...crypto.getRandomValues(new Uint8Array(32))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

/** The answer and the ref key in the object's blobs, as a Mac keeps them in `~/.penmoss`. */
function blobKeeping(blobs: Blobs): AnalyticsKeeping {
  const keep = (file: ConsentFile) => {
    blobs.put(CONSENT_KEY, bytes.encode(JSON.stringify(file)));
    return file;
  };
  const read = (): ConsentFile => {
    const kept = blobs.get(CONSENT_KEY);
    if (!kept) return keep(newConsentFile());
    try {
      const raw = JSON.parse(text.decode(kept)) as { install?: unknown } | null;
      const file = parseConsentFile(raw);
      // A file without an id it can keep has a new one, kept so the next read agrees.
      return raw?.install === file.install ? file : keep(file);
    } catch {
      return keep(newConsentFile());
    }
  };
  const renew = () => {
    const key = newRefKey();
    blobs.put(REF_KEY, bytes.encode(key));
    return key;
  };
  return {
    read,
    update: (change) => keep(change(read())),
    refKey: () => {
      const kept = blobs.get(REF_KEY);
      const key = kept ? text.decode(kept) : '';
      return /^[0-9a-f]{64}$/.test(key) ? key : renew();
    },
    renewRefKey: () => void renew(),
  };
}

export interface BrowserAnalyticsOptions {
  readonly storage: SqlStorageLike;
  readonly blobs: Blobs;
  /** The Worker's environment: `PENMOSS_ANALYTICS_URL` points the tests at a fake ingest. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** False under `wrangler dev` and the tests, whose events are `dev`. */
  readonly deployed: boolean;
  /** The Mac build's version this relay goes with (A1715); `0.0.0` without one. */
  readonly version: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

/** One kept browser's record, made as its object first answers. */
export class BrowserAnalytics {
  private host: Analytics | null = null;
  private context: BrowserContext | null = null;

  constructor(private readonly options: BrowserAnalyticsOptions) {}

  private hostFor(context: BrowserContext): Analytics {
    if (
      this.host &&
      this.context?.os === context.os &&
      this.context.optedOut === context.optedOut
    ) {
      return this.host;
    }
    void this.host?.close(0);
    this.host = new Analytics({
      keeping: blobKeeping(this.options.blobs),
      store: objectStore(this.store()),
      env: context.optedOut ? { DO_NOT_TRACK: '1' } : {},
      base: analyticsBase(this.options.env),
      fields: {
        client: context.client ?? 'browser',
        actor: 'person',
        // The app in a browser is the relay's build of main: the Mac build's version that goes
        // with it, and its channel by the Mac's rule (an Alpha build's version is `alpha`).
        version: this.options.version,
        channel: channelOf(this.options.version, this.options.deployed),
        os: context.os,
        osVersion: '0',
      },
      // The browser keeps its notebooks (My Computer): the one-time question is asked.
      hasNotebook: () => Promise.resolve(true),
      // A browser has no log file.
      logs: {
        bytes: () => Promise.resolve(0),
        preview: () => Promise.resolve(0),
        apply: () => Promise.resolve(),
      },
      log: (message) => console.log(message),
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
      ...(this.options.now ? { now: this.options.now } : {}),
    });
    this.context = context;
    this.host.start();
    return this.host;
  }

  /** One call from the page; what it answers, as JSON. */
  async call(call: AnalyticsCall, context: BrowserContext): Promise<unknown> {
    const host = this.hostFor(context);
    switch (call.op) {
      case 'record': {
        const kept = host.recordPage(call.events);
        if (call.background) host.background();
        return { kept };
      }
      case 'status':
        return host.status();
      case 'answer':
        return host.answer(call.consent);
      case 'setSharing':
        return host.setSharing(call.on);
      case 'resetId':
        return host.resetId();
      case 'forget':
        return host.forget();
      case 'page':
        return host.page(parsePageQuery(call.query));
      case 'preview':
        return host.preview(call.changes === null ? null : parseLimitChanges(call.changes));
      case 'setLimits':
        return host.setLimits(call.changes === null ? null : parseLimitChanges(call.changes));
    }
  }

  /** The store over the object's SQLite. */
  private store(): AnalyticsStore {
    const { storage } = this.options;
    return AnalyticsStore.over(sqlDatabase(storage), (work) => storage.transactionSync(work));
  }

  /** The browser signed out: its record, its answer and its ref key go with it. */
  async forget(): Promise<void> {
    await this.host?.close(0);
    this.host = null;
    this.context = null;
    this.store().clear();
    this.options.blobs.delete(CONSENT_KEY);
    this.options.blobs.delete(REF_KEY);
  }
}
