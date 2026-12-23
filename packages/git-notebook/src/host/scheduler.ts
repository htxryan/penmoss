/**
 * One sync scheduler shared by the Mac (`GitEngineHost`, apps/web) and Android (`AndroidGitHost`,
 * apps/android/editor) hosts (completes A1510; preserves A825, A859, A1013, A1577, #170 F8/F9,
 * #174 review). Owns cadence timers, push debounce with `MAX_PUSH_DELAYS` cap, exponential retry
 * backoff, offline/online settle detection, single-flight coalescing (`syncNow`), bounded timeout
 * with late-landing recovery, and `beforeClose` draining. Platform adapters provide only storage,
 * transport, status formatting, and delivery hooks.
 */
import { bestEffort } from '@penmoss/core/best-effort';
import {
  CLOSING_SYNC_MS,
  FRONT_PULL_GAP_MS,
  MAX_PUSH_DELAYS,
  ONLINE_SETTLE_MS,
  RETRY_MAX_MS,
  RETRY_MIN_MS,
  SYNC_LIMIT_MS,
  SyncTimeout,
} from './sync';

export type SyncReason = 'start' | 'push' | 'pull' | 'now' | 'retry' | 'closing' | 'background';

export interface SyncSchedulerOptions<TReport> {
  /** Whether the engine is open and ready to run syncs. */
  readonly isReady: () => boolean;
  /** Whether there are unpushed local changes waiting in the engine. */
  readonly hasPending: () => boolean;
  /** Whether the host's current status phase is `'offline'` (triggers online-recovery sync). */
  readonly isOfflinePhase: () => boolean;
  /** True when the remote is local (`file://`, loopback, or on-device): network state is ignored. */
  readonly local: boolean;
  readonly pushDelayS: number;
  readonly pullEveryMin: number;
  /** Initial pull-timer enabled state (default `true`; Android tracks foreground `front`). */
  readonly pullEnabled?: boolean;
  /** Optional guard checked on each pull interval tick (Mac skips while `document.hidden`). */
  readonly canPullTick?: () => boolean;
  readonly now?: () => number;
  readonly syncLimitMs?: number;
  readonly closingSyncMs?: number;
  readonly onlineSettleMs?: number;
  /** Optional check replacing `navigator.onLine === false` (defaults to browser `navigator`). */
  readonly isBrowserOffline?: () => boolean;
  /** Optional preparation run inside the sync try/catch right before `run` (Mac adopts stored records). */
  readonly beforeSync?: () => Promise<void>;
  /** Executes one git sync pass bounded by `signal`. */
  readonly run: (signal: AbortSignal) => Promise<TReport>;
  /** Cancels any in-flight transport work when a sync or close times out. */
  readonly cancel: () => void | Promise<void>;
  /** Called immediately when a sync attempt begins, with its monotonic `generation`. */
  readonly onStart: (generation: number) => void;
  /** Called to deliver changes from a completed sync report (including late-landing timeouts). */
  readonly onDeliver: (report: TReport) => void | Promise<void>;
  /** Called after a failed (or late-failed) sync to deliver any fetched changes. */
  readonly onDeliverAfterFailure: () => void | Promise<void>;
  /** Called when a sync lands (either normally or late on the active generation). */
  readonly onLanded: (report: TReport) => void;
  /** Called when a sync fails, with the scheduled `nextRetryAt` timestamp. */
  readonly onFailed: (error: unknown, nextRetryAt: number) => void;
  /** Called when the scheduler reports an offline state without starting a transport call. */
  readonly onOffline: () => void;
  /** Optional extra work `settled()` should await after `syncing` (Mac's post-sync plugin read). */
  readonly waitExtraIdle?: () => Promise<void>;
  /** Whether extra idle work is currently active (paired with `waitExtraIdle`). */
  readonly isExtraBusy?: () => boolean;
  /** Optional close preparation run inside the closing deadline before checking pending (Mac adopts all). */
  readonly prepareClose?: () => Promise<void>;
  /** Optional notification when closing-push state toggles (Mac's `closing: true/false` banner). */
  readonly onClosingChange?: (closing: boolean) => void;
  /** Optional persistence hook called at the end of `beforeClose` when changes remain pending (Mac's `OWED_KEY`). */
  readonly onClosePending?: () => void | Promise<void>;
  /** Optional dispatch hook for internally triggered syncs (lets host adapters route through `host.syncNow`). */
  readonly trigger?: (reason: SyncReason, limitMs?: number) => Promise<void>;
}

const defaultBrowserOffline = (): boolean =>
  typeof navigator !== 'undefined' && navigator.onLine === false;

export class SyncScheduler<TReport> {
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private firstChangeAt: number | null = null;
  private pullTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private onlineTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private lastPullAt = -Infinity;
  private syncing: Promise<void> | null = null;
  private again = false;
  /** Sync now (or background run) asked during an active sync: the follow-up is asked too. */
  private againAsked = false;
  private stopped = false;
  private started = false;
  private generation = 0;
  private pushDelayS: number;
  private pullEveryMin: number;
  private pullEnabled: boolean;
  private closingRun: Promise<void> | null = null;
  /** Starts the running sync's limit again (`progress`); null: none runs, or its limit is fixed. */
  private renew: (() => void) | null = null;
  /** Sticky flag for `beforeClose`: a plain pause (`false`) never cancels, unless upgraded to `true`. */
  private closingCancels = false;
  private readonly now: () => number;
  private readonly isBrowserOffline: () => boolean;
  private readonly offs: Array<() => void> = [];

  constructor(private readonly options: SyncSchedulerOptions<TReport>) {
    this.now = options.now ?? Date.now;
    this.isBrowserOffline = options.isBrowserOffline ?? defaultBrowserOffline;
    this.pushDelayS = options.pushDelayS;
    this.pullEveryMin = options.pullEveryMin;
    this.pullEnabled = options.pullEnabled ?? true;
  }

  /** Monotonic counter of started sync attempts, for late-answer guards. */
  get currentGeneration(): number {
    return this.generation;
  }

  /** Whether a sync attempt is currently in flight. */
  get isSyncing(): boolean {
    return this.syncing !== null;
  }

  /** Whether the host currently considers the network offline (false for local remotes). */
  offlineNow(): boolean {
    if (this.options.local) return false;
    return this.isBrowserOffline();
  }

  /** Begins network listeners, periodic pulling, and the initial `'start'` sync. */
  start(): void {
    if (this.stopped || this.started) return;
    this.started = true;
    if (typeof window !== 'undefined') {
      const target = window;
      const onOffline = () => this.wentOffline();
      const onOnline = () => this.cameOnline();
      target.addEventListener('offline', onOffline);
      target.addEventListener('online', onOnline);
      this.offs.push(() => {
        target.removeEventListener('offline', onOffline);
        target.removeEventListener('online', onOnline);
      });
    }
    this.startPulling();
    void this.dispatch('start');
  }

  /** Updates push debounce and pull interval cadence live. */
  setCadence(pushDelayS: number, pullEveryMin: number): void {
    const pullChanged = pullEveryMin !== this.pullEveryMin;
    this.pushDelayS = pushDelayS;
    this.pullEveryMin = pullEveryMin;
    if (this.stopped || !this.started) return;
    if (pullChanged) this.startPulling();
    if (this.pushTimer) {
      this.firstChangeAt = null;
      this.schedulePush();
    }
  }

  /** Enables or disables periodic pulls (Android foreground/background); triggers a pull on foreground if stale. */
  setPullEnabled(enabled: boolean): void {
    this.pullEnabled = enabled;
    if (this.stopped || !this.started) return;
    this.startPulling();
    if (enabled) this.pullIfStale();
  }

  /** Pulls when returning to the front if at least `FRONT_PULL_GAP_MS` has elapsed since the last pull. */
  pullIfStale(): void {
    if (this.stopped || !this.started) return;
    if (this.now() - this.lastPullAt < FRONT_PULL_GAP_MS) return;
    void this.dispatch('pull');
  }

  /** Debounces a push after edits, capped at `MAX_PUSH_DELAYS` from the first unpushed edit. */
  schedulePush(): void {
    if (this.stopped) return;
    const delay = Math.max(1, this.pushDelayS) * 1000;
    this.firstChangeAt ??= this.now();
    const latest = this.firstChangeAt + delay * MAX_PUSH_DELAYS;
    const at = Math.min(this.now() + delay, latest);
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(
      () => {
        this.pushTimer = null;
        void this.dispatch('push');
      },
      Math.max(0, at - this.now()),
    );
  }

  /** Handles an explicit offline notification (also wired automatically to `window` `'offline'`). */
  wentOffline(): void {
    if (this.onlineTimer) clearTimeout(this.onlineTimer);
    this.onlineTimer = null;
    if (this.stopped || !this.started || this.options.local) return;
    if (!this.syncing) this.options.onOffline();
  }

  /** Handles an explicit online notification (also wired automatically to `window` `'online'`). */
  cameOnline(): void {
    if (this.stopped || !this.started) return;
    if (this.onlineTimer) clearTimeout(this.onlineTimer);
    this.onlineTimer = setTimeout(() => {
      this.onlineTimer = null;
      if (this.stopped || !this.started || !this.options.isReady() || this.offlineNow()) return;
      if (!this.options.isOfflinePhase() && !this.options.hasPending()) return;
      this.failures = 0;
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = null;
      void this.dispatch('retry');
    }, this.options.onlineSettleMs ?? ONLINE_SETTLE_MS);
  }

  /**
   * Runs one sync at a time; requests arriving mid-sync coalesce into one follow-up pass.
   * Never rejects: failures are handed to `onFailed` with exponential backoff.
   */
  syncNow(reason: SyncReason = 'now', limitMs?: number): Promise<void> {
    if (this.stopped && reason !== 'closing') return Promise.resolve();
    const asked = reason === 'now' || reason === 'background';
    if (this.syncing) {
      this.again = true;
      if (asked) this.againAsked = true;
      return this.syncing.then(() => this.syncing ?? undefined);
    }
    const limit =
      limitMs ??
      (reason === 'closing' ? this.closingMs() : (this.options.syncLimitMs ?? SYNC_LIMIT_MS));
    const renewable = limitMs === undefined && reason !== 'closing';
    this.syncing = this.runSync(limit, asked, renewable).finally(() => {
      this.syncing = null;
      if (this.again && !this.stopped) {
        const runAsked = this.againAsked;
        this.again = false;
        this.againAsked = false;
        void this.dispatch(runAsked ? 'now' : 'push');
      }
    });
    return this.syncing;
  }

  /**
   * The sync running got somewhere: its limit counts from now again (A859), so a first sync of a
   * big notebook, which takes minutes, is stopped only once the host goes quiet. A sync given a
   * limit of its own, or closing, keeps it.
   */
  progress(): void {
    this.renew?.();
  }

  /** Resolves once no sync (or follow-up sync, or extra idle work) is in flight. */
  async settled(): Promise<void> {
    while (this.syncing || this.options.isExtraBusy?.()) {
      await this.syncing;
      await this.options.waitExtraIdle?.();
    }
  }

  /**
   * Drains pending pushes within `closingSyncMs`. Concurrent callers share one closing run.
   * `cancelOnTimeout`: when `true` (Mac quit / Android real leave), an overdue push with pending
   * changes is cancelled; when `false` (Android plain pause), it is never cancelled unless a
   * concurrent or subsequent call upgrades `cancelOnTimeout` to `true`.
   */
  beforeClose(cancelOnTimeout = true): Promise<void> {
    this.closingCancels ||= cancelOnTimeout;
    this.closingRun ??= this.closeNow().finally(() => {
      this.closingRun = null;
      this.closingCancels = false;
    });
    return this.closingRun;
  }

  /** Stops all timers and listeners; future non-closing sync requests become no-ops. */
  stop(): void {
    this.stopped = true;
    for (const off of this.offs.splice(0)) off();
    if (this.pushTimer) clearTimeout(this.pushTimer);
    if (this.pullTimer) clearInterval(this.pullTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.onlineTimer) clearTimeout(this.onlineTimer);
    this.pushTimer = null;
    this.pullTimer = null;
    this.retryTimer = null;
    this.onlineTimer = null;
  }

  private dispatch(reason: SyncReason, limitMs?: number): Promise<void> {
    return this.options.trigger
      ? this.options.trigger(reason, limitMs)
      : this.syncNow(reason, limitMs);
  }

  private startPulling(): void {
    if (this.pullTimer) clearInterval(this.pullTimer);
    this.pullTimer = null;
    if (!this.pullEnabled) return;
    const every = Math.max(1, this.pullEveryMin) * 60_000;
    this.pullTimer = setInterval(() => {
      if (this.options.canPullTick && !this.options.canPullTick()) return;
      void this.dispatch('pull');
    }, every);
  }

  private closingMs(): number {
    return this.options.closingSyncMs ?? CLOSING_SYNC_MS;
  }

  private async runSync(limitMs: number, asked: boolean, renewable: boolean): Promise<void> {
    if (!this.options.isReady()) return;
    if (!asked && this.offlineNow()) {
      this.options.onOffline();
      return;
    }
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = null;
    this.firstChangeAt = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.lastPullAt = this.now();
    const generation = ++this.generation;
    this.options.onStart(generation);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sync: Promise<TReport> | null = null;
    const stop = new AbortController();
    try {
      if (this.options.beforeSync) await this.options.beforeSync();
      sync = this.options.run(stop.signal);
      const report = await Promise.race([
        sync,
        new Promise<never>((_, reject) => {
          const wait = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
              this.renew = null;
              stop.abort();
              void bestEffort(Promise.resolve(this.options.cancel())).then(() =>
                reject(new SyncTimeout(limitMs)),
              );
            }, limitMs);
          };
          wait();
          if (renewable) this.renew = wait;
        }),
      ]);
      this.renew = null;
      clearTimeout(timer);
      await this.options.onDeliver(report);
      this.finishLanded(report);
    } catch (error) {
      this.renew = null;
      clearTimeout(timer);
      if (error instanceof SyncTimeout && sync) {
        void sync.then(
          async (report) => {
            await this.options.onDeliver(report);
            if (this.generation === generation && !this.syncing) this.finishLanded(report);
          },
          () => this.options.onDeliverAfterFailure(),
        );
      } else {
        await this.options.onDeliverAfterFailure();
      }
      this.finishFailed(error);
    }
  }

  private finishLanded(report: TReport): void {
    if (!this.options.isReady()) return;
    this.failures = 0;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.options.onLanded(report);
    if (this.options.hasPending()) this.schedulePush();
  }

  private finishFailed(error: unknown): void {
    const delay = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** this.failures++);
    const nextRetryAt = this.now() + delay;
    if (!this.stopped) {
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.dispatch('retry');
      }, delay);
    }
    this.options.onFailed(error, nextRetryAt);
  }

  private async closeNow(): Promise<void> {
    if (!this.options.isReady()) return;
    if (!this.options.prepareClose && !this.options.hasPending()) {
      this.options.onClosingChange?.(false);
      return;
    }
    if (this.syncing && this.options.hasPending()) this.options.onClosingChange?.(true);
    let closeTimer: ReturnType<typeof setTimeout> | undefined;
    const timeUp = new Promise<boolean>((resolve) => {
      closeTimer = setTimeout(() => resolve(false), this.closingMs());
    });
    const within = (work: () => Promise<unknown>) =>
      Promise.race([
        work().then(
          () => true,
          () => true,
        ),
        timeUp,
      ]);
    let finished = true;
    try {
      if (this.options.prepareClose) {
        const prepareClose = this.options.prepareClose;
        finished = await within(async () => {
          await this.settled();
          await prepareClose();
        });
      }
      if (finished && !this.options.hasPending()) return;
      if (this.options.hasPending()) this.options.onClosingChange?.(true);
      if (finished) {
        finished = await within(async () => {
          await this.settled();
          if (this.options.hasPending()) await this.dispatch('closing');
          await this.settled();
        });
      }
      if (!finished && this.closingCancels && this.options.hasPending()) {
        await bestEffort(Promise.resolve(this.options.cancel()));
      }
    } finally {
      clearTimeout(closeTimer);
      if (this.options.hasPending()) await this.options.onClosePending?.();
      this.options.onClosingChange?.(false);
    }
  }
}
