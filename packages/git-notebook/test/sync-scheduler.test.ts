import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FRONT_PULL_GAP_MS,
  SyncScheduler,
  SyncTimeout,
  type SyncSchedulerOptions,
} from '../src/host';
import {
  CLOSING_SYNC_MS,
  MAX_PUSH_DELAYS,
  ONLINE_SETTLE_MS,
  RETRY_MAX_MS,
  RETRY_MIN_MS,
  SYNC_LIMIT_MS,
} from '../src/host/sync';

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface HarnessState {
  ready: boolean;
  pending: boolean;
  offlinePhase: boolean;
  browserOffline: boolean;
  canPull: boolean;
  extraBusy: boolean;
  runs: Array<{ signal: AbortSignal; done: Deferred<string> }>;
  delivered: string[];
  deliveredAfterFailure: number;
  landed: string[];
  failed: Array<{ error: unknown; nextRetryAt: number }>;
  offlineReports: number;
  cancels: number;
  closingEvents: boolean[];
  closePendingCalls: number;
  prepareCloseCalls: number;
  starts: number[];
}

function createHarness(overrides: Partial<SyncSchedulerOptions<string>> = {}) {
  const state: HarnessState = {
    ready: true,
    pending: false,
    offlinePhase: false,
    browserOffline: false,
    canPull: true,
    extraBusy: false,
    runs: [],
    delivered: [],
    deliveredAfterFailure: 0,
    landed: [],
    failed: [],
    offlineReports: 0,
    cancels: 0,
    closingEvents: [],
    closePendingCalls: 0,
    prepareCloseCalls: 0,
    starts: [],
  };
  let autoResolve: string | null = null;
  let autoReject: Error | null = null;

  const scheduler = new SyncScheduler<string>({
    isReady: () => state.ready,
    hasPending: () => state.pending,
    isOfflinePhase: () => state.offlinePhase,
    local: false,
    pushDelayS: 12,
    pullEveryMin: 1,
    canPullTick: () => state.canPull,
    now: () => Date.now(),
    isBrowserOffline: () => state.browserOffline,
    run: (signal) => {
      const done = deferred<string>();
      state.runs.push({ signal, done });
      if (autoResolve !== null) done.resolve(autoResolve);
      else if (autoReject !== null) done.reject(autoReject);
      return done.promise;
    },
    cancel: () => {
      state.cancels += 1;
    },
    onStart: (gen) => {
      state.starts.push(gen);
    },
    onDeliver: (report) => {
      state.delivered.push(report);
    },
    onDeliverAfterFailure: () => {
      state.deliveredAfterFailure += 1;
    },
    onLanded: (report) => {
      state.offlinePhase = false;
      state.landed.push(report);
    },
    onFailed: (error, nextRetryAt) => {
      state.offlinePhase = error instanceof SyncTimeout;
      state.failed.push({ error, nextRetryAt });
    },
    onOffline: () => {
      state.offlinePhase = true;
      state.offlineReports += 1;
    },
    ...overrides,
  });

  return {
    scheduler,
    state,
    setAutoResolve(value: string | null) {
      autoResolve = value;
      autoReject = null;
    },
    setAutoReject(error: Error | null) {
      autoReject = error;
      autoResolve = null;
    },
  };
}

describe('SyncScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_765_000_000_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts with an initial sync, pulls on interval respecting canPullTick and pullIfStale gap', async () => {
    const h = createHarness();
    h.setAutoResolve('ok');
    h.scheduler.start();
    await h.scheduler.settled();
    expect(h.state.runs).toHaveLength(1);

    // Within FRONT_PULL_GAP_MS: pullIfStale is a no-op.
    vi.advanceTimersByTime(FRONT_PULL_GAP_MS - 1_000);
    h.scheduler.pullIfStale();
    await h.scheduler.settled();
    expect(h.state.runs).toHaveLength(1);

    // At FRONT_PULL_GAP_MS: pullIfStale triggers a pull.
    vi.advanceTimersByTime(1_000);
    h.scheduler.pullIfStale();
    await h.scheduler.settled();
    expect(h.state.runs).toHaveLength(2);

    // Periodic pull ticks every 60s when canPull is true, skipped when false.
    h.state.canPull = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.state.runs).toHaveLength(2);

    h.state.canPull = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.state.runs).toHaveLength(3);

    // Disabling pull stops the interval; re-enabling after gap pulls immediately.
    h.scheduler.setPullEnabled(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.state.runs).toHaveLength(3);

    h.scheduler.setPullEnabled(true);
    await h.scheduler.settled();
    expect(h.state.runs).toHaveLength(4);
    h.scheduler.stop();
  });

  it('debounces pushes, caps continuous edits at MAX_PUSH_DELAYS, and applies live setCadence', async () => {
    const h = createHarness({ pushDelayS: 10, pullEveryMin: 2 });
    h.setAutoResolve('ok');
    h.scheduler.start();
    await h.scheduler.settled();
    expect(h.state.runs).toHaveLength(1);

    // Continuous edits every 8s eventually hit the MAX_PUSH_DELAYS * 10s = 50s cap.
    h.scheduler.schedulePush();
    for (let i = 0; i < MAX_PUSH_DELAYS; i += 1) {
      await vi.advanceTimersByTimeAsync(8_000);
      h.scheduler.schedulePush();
    }
    await vi.advanceTimersByTimeAsync(10_000);
    await h.scheduler.settled();
    expect(h.state.runs).toHaveLength(2);

    // Live cadence update re-arms a waiting push at the new delay.
    h.scheduler.schedulePush();
    await vi.advanceTimersByTimeAsync(5_000);
    h.scheduler.setCadence(2, 1);
    await vi.advanceTimersByTimeAsync(2_000);
    await h.scheduler.settled();
    expect(h.state.runs).toHaveLength(3);
    h.scheduler.stop();
  });

  it('coalesces concurrent syncNow calls and upgrades queued pass to asked when requested', async () => {
    const h = createHarness();
    const p1 = h.scheduler.syncNow('push');
    expect(h.state.runs).toHaveLength(1);

    // Browser goes offline while first sync is in flight; user clicks Sync Now ('now').
    h.state.browserOffline = true;
    const p2 = h.scheduler.syncNow('now');
    h.state.runs[0]!.done.resolve('r1');
    await p1;
    // Follow-up sync must run despite browserOffline because reason was 'now'.
    expect(h.state.runs).toHaveLength(2);
    h.state.runs[1]!.done.resolve('r2');
    await p2;
    expect(h.state.landed).toEqual(['r1', 'r2']);
    h.scheduler.stop();
  });

  it('backs off exponentially up to RETRY_MAX_MS and resets backoff on online settle or success', async () => {
    const h = createHarness();
    h.setAutoReject(new Error('boom'));
    h.scheduler.start();
    await h.scheduler.settled();
    expect(h.state.failed).toHaveLength(1);
    expect(h.state.deliveredAfterFailure).toBe(1);
    expect(h.state.failed[0]!.nextRetryAt).toBe(Date.now() + RETRY_MIN_MS);

    // Second failure doubles to 60s.
    await vi.advanceTimersByTimeAsync(RETRY_MIN_MS);
    await h.scheduler.settled();
    expect(h.state.failed).toHaveLength(2);
    expect(h.state.failed[1]!.nextRetryAt).toBe(Date.now() + RETRY_MIN_MS * 2);

    // Many failures cap at RETRY_MAX_MS.
    for (let i = 0; i < 6; i += 1) {
      const wait = h.state.failed[h.state.failed.length - 1]!.nextRetryAt - Date.now();
      await vi.advanceTimersByTimeAsync(wait);
      await h.scheduler.settled();
    }
    const lastFail = h.state.failed[h.state.failed.length - 1]!;
    expect(lastFail.nextRetryAt - Date.now()).toBeLessThanOrEqual(RETRY_MAX_MS);

    // Online event with flap: offline cancels settle timer, steady online resets backoff and retries.
    h.state.pending = true;
    h.setAutoResolve('recovered');
    h.scheduler.cameOnline();
    await vi.advanceTimersByTimeAsync(ONLINE_SETTLE_MS / 2);
    h.scheduler.wentOffline();
    await vi.advanceTimersByTimeAsync(ONLINE_SETTLE_MS * 2);
    expect(h.state.landed).toEqual([]);

    h.scheduler.cameOnline();
    await vi.advanceTimersByTimeAsync(ONLINE_SETTLE_MS);
    await h.scheduler.settled();
    expect(h.state.landed).toEqual(['recovered']);
    h.scheduler.stop();
  });

  it('aborts and cancels on SyncTimeout, and recovers a late-landing report if still active generation', async () => {
    const h = createHarness({ syncLimitMs: 1_000 });
    const p = h.scheduler.syncNow('now');
    expect(h.state.starts).toEqual([1]);
    expect(h.scheduler.currentGeneration).toBe(1);

    await vi.advanceTimersByTimeAsync(1_000);
    await p;
    expect(h.state.runs[0]!.signal.aborted).toBe(true);
    expect(h.state.cancels).toBe(1);
    expect(h.state.failed[0]!.error).toBeInstanceOf(SyncTimeout);

    // Late resolution on the same generation delivers and lands.
    h.state.runs[0]!.done.resolve('late-ok');
    await Promise.resolve();
    await Promise.resolve();
    expect(h.state.delivered).toEqual(['late-ok']);
    expect(h.state.landed).toEqual(['late-ok']);
    expect(SYNC_LIMIT_MS).toBe(90_000);
    h.scheduler.stop();
  });

  it('counts the limit from the last progress, except as it closes (A859)', async () => {
    const h = createHarness({ syncLimitMs: 1_000 });
    const p = h.scheduler.syncNow('now');
    for (let i = 0; i < 5; i += 1) {
      await vi.advanceTimersByTimeAsync(900);
      h.scheduler.progress();
    }
    expect(h.state.cancels).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await p;
    expect(h.state.cancels).toBe(1);
    expect(h.state.failed[0]!.error).toBeInstanceOf(SyncTimeout);
    // Nothing runs: nothing to start again.
    h.scheduler.progress();
    h.scheduler.stop();

    // A sync given its own limit (Android's background run) keeps it.
    const own = createHarness({ syncLimitMs: 60_000 });
    const q = own.scheduler.syncNow('background', 1_000);
    await vi.advanceTimersByTimeAsync(900);
    own.scheduler.progress();
    await vi.advanceTimersByTimeAsync(100);
    await q;
    expect(own.state.cancels).toBe(1);
    own.scheduler.stop();
  });

  it('respects beforeClose cancelOnTimeout (Mac quit vs Android plain pause + sticky upgrade)', async () => {
    // Plain pause (cancelOnTimeout = false) never cancels an in-flight push at the closing limit.
    const android = createHarness({ syncLimitMs: 10_000, closingSyncMs: 500 });
    android.state.pending = true;
    const inFlight = android.scheduler.syncNow('push');
    const pauseClose = android.scheduler.beforeClose(false);
    await vi.advanceTimersByTimeAsync(500);
    await pauseClose;
    expect(android.state.cancels).toBe(0);
    android.state.runs[0]!.done.resolve('done');
    await inFlight;
    android.scheduler.stop();

    // Sticky upgrade: plain pause followed by real leave (true) DOES cancel an in-flight push on timeout.
    const upgraded = createHarness({ syncLimitMs: 10_000, closingSyncMs: 500 });
    upgraded.state.pending = true;
    void upgraded.scheduler.syncNow('push');
    const p1 = upgraded.scheduler.beforeClose(false);
    const p2 = upgraded.scheduler.beforeClose(true);
    expect(p1).toBe(p2);
    await vi.advanceTimersByTimeAsync(500);
    await p1;
    expect(upgraded.state.cancels).toBe(1);
    upgraded.scheduler.stop();

    // Mac quit: runs prepareClose, toggles onClosingChange, cancels on timeout, and records owed.
    const mac = createHarness({
      closingSyncMs: 500,
      prepareClose: () => {
        mac.state.prepareCloseCalls += 1;
        return Promise.resolve();
      },
      onClosingChange: (closing) => {
        mac.state.closingEvents.push(closing);
      },
      onClosePending: () => {
        mac.state.closePendingCalls += 1;
      },
    });
    mac.state.pending = true;
    const quit = mac.scheduler.beforeClose(true);
    await vi.advanceTimersByTimeAsync(500);
    await quit;
    expect(mac.state.prepareCloseCalls).toBe(1);
    expect(mac.state.cancels).toBeGreaterThanOrEqual(1);
    expect(mac.state.closePendingCalls).toBe(1);
    expect(mac.state.closingEvents).toEqual([true, false]);
    expect(CLOSING_SYNC_MS).toBe(10_000);
    mac.scheduler.stop();
  });

  it('ignores browser offline for local remotes and waits for extra idle work in settled()', async () => {
    const extra = deferred<void>();
    const h = createHarness({
      local: true,
      isExtraBusy: () => h.state.extraBusy,
      waitExtraIdle: () => extra.promise,
    });
    h.state.browserOffline = true;
    h.setAutoResolve('local-ok');
    expect(h.scheduler.offlineNow()).toBe(false);

    h.state.extraBusy = true;
    await h.scheduler.syncNow('push');
    expect(h.state.landed).toEqual(['local-ok']);

    let settled = false;
    const wait = h.scheduler.settled().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    h.state.extraBusy = false;
    extra.resolve(undefined);
    await wait;
    expect(settled).toBe(true);
    h.scheduler.stop();
  });
});
