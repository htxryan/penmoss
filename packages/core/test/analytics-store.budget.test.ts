// A wall-clock budget (A1244): `task budgets` runs it, never `task check`. The local usage
// record at its largest limit (PEN-137, AC35, "Staying fast at the maximums"; PEN-177 raised it):
// 2,000,000 events in a database file, as the Mac keeps it, session detail among them (about 2%
// note opens of about 4 KB, the rest mostly typing bursts and cursor moves). What the store does is unit tested in
// analytics-store.test.ts; here only how long it takes. The budgets are the plan's ceilings,
// with 2× slack on CI's slower runners. On CI the record is in /dev/shm, in memory, so the
// budgets time the store's work and not a hosted runner's disk, which stalled single steps for
// seconds (A1638).
import {
  accessSync,
  closeSync,
  constants,
  fsyncSync,
  mkdtempSync,
  openSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { budget } from '../../../scripts/budget.mjs';
import { STATES, type AnalyticsEvent, type StateCode } from '../src/analytics/events';
import { AnalyticsStore, STEP_MS, type PruneStep } from '../src/analytics/store';

const ON_CI = Boolean(process.env['CI']);
const SLACK = ON_CI ? 2 : 1;
const EVENTS = 2_000_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-19T12:00:00.000Z');
/** The record spans 360 days, the longest Keep Events For. */
const SPAN = 360 * DAY;

const CLIENTS = ['mac', 'mac', 'mac', 'cli', 'mcp'] as const;
const STATE_MIX: readonly StateCode[] = [
  STATES.sent,
  STATES.sent,
  STATES.local,
  STATES.waiting,
  STATES.refused,
  STATES.pending,
];

/** A note's shape of about 4 KB: 600 tokens. */
const SHAPE = Array.from({ length: 600 }, (_, k) =>
  k % 10 === 0 ? `h2:${k % 60}` : k % 7 === 0 ? `li.b.1:${k}` : `p:${100 + k}`,
);
const NOTE = '0123456789abcdef';

/** A Mac event's kind, name and props: 2% note opens, then typing, cursor moves and commands. */
function macEvent(i: number): Pick<AnalyticsEvent, 'kind' | 'name' | 'props'> {
  const slot = Math.floor(i / CLIENTS.length) % 50;
  if (slot === 0) {
    return {
      kind: 'note',
      name: 'open',
      props: { note: NOTE, how: 'open', titleChars: 24, shape: SHAPE },
    };
  }
  if (slot < 30) {
    return {
      kind: 'note',
      name: 'typing',
      props: { note: NOTE, block: slot, typed: 14, deleted: 2 },
    };
  }
  if (slot < 42) return { kind: 'note', name: 'cursor', props: { note: NOTE, block: slot } };
  if (slot < 45) return { kind: 'input', name: 'palette', props: { field: 'query', chars: slot } };
  if (slot < 47) {
    return { kind: 'tree', name: 'expand', props: { folder: NOTE, depth: 1, source: 'click' } };
  }
  return { kind: 'command', name: 'note.new', props: { source: 'key', keys: 'Mod+N', ran: true } };
}

function event(i: number): AnalyticsEvent {
  const client = CLIENTS[i % CLIENTS.length]!;
  const mac = client === 'mac' ? macEvent(i) : null;
  return {
    session: (Math.floor(i / 1000) + 1).toString(16).padStart(16, '0'),
    seq: i % 1000,
    at: NOW - SPAN + Math.floor((i * SPAN) / EVENTS),
    client,
    actor: client === 'mcp' ? 'agent' : 'person',
    version: '1.4.0',
    channel: 'stable',
    os: 'macos',
    osVersion: '26.1',
    ...(client === 'mac' ? { sizeClass: 'expanded' as const } : {}),
    ...(mac ?? {
      kind: client === 'cli' ? 'cli' : 'tool',
      name: client === 'cli' ? 'search' : 'search_notes',
      props: { took: '<1s' },
    }),
  };
}

/** The time `work` takes, in ms. */
function timed<T>(work: () => T): { result: T; ms: number } {
  const started = performance.now();
  const result = work();
  return { result, ms: performance.now() - started };
}

/** The fastest of `runs` runs after one to warm up, so one stall on a busy Mac does not fail it. */
function best(runs: number, work: () => unknown): number {
  work();
  return Math.min(...Array.from({ length: runs }, () => timed(work).ms));
}

/** Where the record goes: /dev/shm on CI where there is one (Linux), else the temp folder. */
function baseDir(): string {
  if (!ON_CI) return tmpdir();
  try {
    accessSync('/dev/shm', constants.W_OK);
    return '/dev/shm';
  } catch {
    return tmpdir();
  }
}

let dir: string;
let path: string;
let store: AnalyticsStore;

beforeAll(() => {
  dir = mkdtempSync(join(baseDir(), 'penmoss-analytics-budget-'));
  process.stderr.write(`usage record budget: ${dir}\n`);
  path = join(dir, 'analytics', 'events.db');
  const seeding = AnalyticsStore.open(path);
  const CHUNK = 50_000;
  for (let start = 0; start < EVENTS; start += CHUNK) {
    seeding.insert(
      Array.from({ length: CHUNK }, (_, k) => ({
        event: event(start + k),
        state: STATE_MIX[(start + k) % STATE_MIX.length]!,
      })),
    );
  }
  seeding.close();
  // The seeding wrote about 300 MB a moment ago, which the kernel would otherwise still be
  // writing back while the prune runs (a record that grew over months has none waiting), so it
  // goes to the disk before anything is timed.
  const file = openSync(path, 'r+');
  fsyncSync(file);
  closeSync(file);
  store = AnalyticsStore.open(path);
}, 300_000);

afterAll(() => {
  store?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the usage record at 2,000,000 events', () => {
  it('holds them all', () => {
    expect(store.size()).toBe(EVENTS);
  });

  it('shows the viewer’s first page in under 200 ms', () => {
    const first = timed(() => store.page());
    expect(first.result.events).toHaveLength(100);
    expect(first.result.total).toBe(EVENTS);
    budget('core: usage record at 2M, first page', first.ms, 200 * SLACK);
    for (const query of [
      { state: 'local' as const },
      { client: 'cli' as const },
      { client: 'app' as const },
    ]) {
      expect(store.page(query).events).toHaveLength(100);
      budget(
        `core: usage record at 2M, first page by ${Object.keys(query)[0]} ${Object.values(query)[0]}`,
        best(3, () => store.page(query)),
        200 * SLACK,
      );
    }
  });

  it('shows the next page, and the one before, in under 100 ms', () => {
    const first = store.page();
    const middle = store.page({ before: { at: NOW - SPAN / 2, id: EVENTS / 2 } });
    budget(
      'core: usage record at 2M, the second page',
      best(3, () => store.page({ before: first.events.at(-1) })),
      100 * SLACK,
    );
    budget(
      'core: usage record at 2M, a middle page',
      best(3, () => store.page({ before: middle.events.at(-1) })),
      100 * SLACK,
    );
    budget(
      'core: usage record at 2M, the page before a middle one',
      best(3, () => store.page({ after: middle.events[0] })),
      100 * SLACK,
    );
    const state = store.page({ state: 'waiting' });
    budget(
      'core: usage record at 2M, the next page of waiting ones',
      best(3, () => store.page({ state: 'waiting', before: state.events.at(-1) })),
      100 * SLACK,
    );
  });

  it('counts by state in under 10 ms', () => {
    budget(
      'core: usage record at 2M, counts',
      best(5, () => store.counts()),
      10 * SLACK,
    );
    let sent = 0;
    for (let i = 0; i < EVENTS; i++) if (STATE_MIX[i % STATE_MIX.length] === STATES.sent) sent++;
    expect(store.counts().sent).toBe(sent);
  });

  it('takes the next batch to send in under 20 ms', () => {
    const batch = timed(() => store.nextBatch(200));
    expect(batch.result).toHaveLength(200);
    budget(
      'core: usage record at 2M, next batch',
      best(3, () => store.nextBatch(200)),
      20 * SLACK,
    );
  });

  it('counts what a lower limit would remove in under 100 ms', () => {
    const limits = { 'events.days': 7, 'events.max': 5000 };
    const outside = timed(() => store.outside(limits, NOW));
    expect(outside.result).toBe(EVENTS - 5000);
    budget(
      'core: usage record at 2M, what a lower limit removes',
      best(3, () => store.outside(limits, NOW)),
      100 * SLACK,
    );
  });

  it('prunes 2,000,000 to 5,000 in under 30 s, every delete, checkpoint and vacuum step short', async () => {
    const steps: Array<{ step: PruneStep; ms: number; rows: number }> = [];
    let last = performance.now();
    const started = last;
    const removed = await store.prune({ 'events.days': 360, 'events.max': 5000 }, NOW, {
      between: (step, done) => {
        const now = performance.now();
        steps.push({ step, ms: now - last, rows: done.rows ?? 0 });
        last = now;
      },
    });
    const total = performance.now() - started;
    expect(removed).toBe(EVENTS - 5000);
    expect(store.size()).toBe(5000);
    const of = (kind: PruneStep) => steps.filter(({ step }) => step === kind).map(({ ms }) => ms);
    const deletes = steps.filter(({ step }) => step === 'delete');
    expect(deletes.reduce((sum, { rows }) => sum + rows, 0)).toBe(EVENTS - 5000);
    expect(of('checkpoint').length).toBeGreaterThanOrEqual(deletes.length);
    expect(of('vacuum').length).toBeGreaterThan(0);
    budget('core: usage record, prune 2M to 5,000', total, 30_000 * SLACK);
    // Each step runs alone between yields, off the main thread (the Mac's worker, or the CLI
    // between commands): DELETEs until STEP_MS is up, a checkpoint of what that step wrote, or
    // vacuum slices until STEP_MS is up. The plan's 16 ms holds for nearly all of them (p95),
    // and the slowest have a looser ceiling. Locally (`task budgets` on the Mac) that ceiling
    // holds for the slowest step of each kind; on CI, with the record in memory, it holds for
    // the p99, since a shared runner can still pause any step, and main's thread is proven free
    // separately (apps/desktop's budget test). The log names the max either way.
    const slowest = [...steps].sort((a, b) => b.ms - a.ms).slice(0, 5);
    const named = slowest.map(({ step, ms }) => `${step} ${ms.toFixed(1)} ms`).join(', ');
    console.log(`prune, the slowest steps: ${named}`);
    for (const kind of ['delete', 'checkpoint', 'vacuum'] as const) {
      const sorted = of(kind).sort((a, b) => a - b);
      const rank = (p: number) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]!;
      const [p95, p99, max] = [rank(0.95), rank(0.99), sorted.at(-1)!];
      const name = `core: usage record prune, a ${kind} step`;
      budget(`${name}, p95`, p95, 16 * SLACK);
      // The p99 on CI, the slowest on the Mac, under the looser ceiling; the other recorded.
      budget(`${name}, p99`, p99, ON_CI ? 50 * SLACK : null);
      budget(`${name}, slowest`, max, ON_CI ? null : 50);
    }
    // A time-boxed step stops once STEP_MS is up: the median is its box plus one small chunk.
    for (const kind of ['delete', 'vacuum'] as const) {
      const sorted = of(kind).sort((a, b) => a - b);
      budget(
        `core: usage record prune, a ${kind} step, median`,
        sorted[Math.floor(sorted.length / 2)]!,
        STEP_MS * 2 * SLACK,
      );
    }
  }, 120_000);
});
