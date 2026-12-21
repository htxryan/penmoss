/**
 * Shared lease-guarded background indexing scheduler for search by meaning (PEN-415, A1995;
 * follows A1350, A1590). Both the Mac app's embedding utility process (`MeaningService`) and the
 * CLI's MCP server (`SharedMeaning`) run their indexing slices through this single scheduler: it
 * owns the `LeaseKeeper`, verifies the lease before each slice, coalesces overlapping schedules,
 * backs off on slice errors, and drains any in-flight slice before `pause()` or `stop()` resolves.
 */
import { bestEffort } from '@penmoss/core/best-effort';
import { LEASE_RETRY_MS, LeaseKeeper, type HeldLease } from './lease-keeper';

/** Default per-slice embedding budget (ms), keeping search queries responsive (A1160). */
export const INDEX_SLICE_MS = 5_000;
/** Default chunks per embedding batch inside a slice. */
export const INDEX_BATCH = 2;
/** Default retry delay (ms) after an indexing slice throws. */
const INDEX_ERROR_RETRY_MS = 30_000;

export interface MeaningIndexerSliceContext {
  /** True once `pause()` or `stop()` has been requested: callers exit cleanly between units. */
  readonly isStopping: () => boolean;
}

export interface MeaningIndexerOptions {
  /** Attempts to acquire the machine-wide indexing lease once; undefined when held elsewhere. */
  readonly takeLease: () => Promise<HeldLease | undefined>;
  /** How often to try for or re-check the lease (ms, default 30 s). */
  readonly leaseRetryMs?: number;
  /** Retry delay after an unhandled error in `onSlice` (ms, default 30 s; null disables retry). */
  readonly errorRetryMs?: number | null;
  /** Called whenever the lease is gained (true) or lost (false). */
  readonly onLeaseChange?: (held: boolean) => void;
  /**
   * Executes one indexing slice while this process holds the lease. Return a non-negative delay
   * (ms) to schedule the next slice, or `null` / `undefined` when caught up.
   */
  readonly onSlice: (ctx: MeaningIndexerSliceContext) => Promise<number | null | void>;
  /** Called when `onSlice` throws. */
  readonly onError?: (error: unknown) => void;
  /** Optional logger for lease acquisition errors. */
  readonly log?: (text: string) => void;
}

export class MeaningIndexer {
  private readonly keeper: LeaseKeeper;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<void> | null = null;
  private running = false;
  /** Earliest requested next delay accumulated while a slice is running. */
  private runAgain: number | null = null;
  private paused = false;
  private stopped = false;

  constructor(private readonly options: MeaningIndexerOptions) {
    this.keeper = new LeaseKeeper(options.takeLease, {
      retryMs: options.leaseRetryMs ?? LEASE_RETRY_MS,
      onChange: (held) => {
        if (this.stopped) return;
        if (!held) this.cancel();
        this.options.onLeaseChange?.(held);
        if (held && !this.paused) this.schedule(0);
      },
      ...(options.log ? { log: options.log } : {}),
    });
  }

  /** Whether this process held the indexing lease when last checked. */
  get held(): boolean {
    return this.keeper.held;
  }

  /** Starts keeping the lease (tries immediately, then retries/re-checks on `leaseRetryMs`). */
  start(): Promise<boolean> {
    this.stopped = false;
    return this.keeper.start();
  }

  /** Immediately checks or tries for the lease once. */
  checkLease(): Promise<boolean> {
    return this.keeper.check();
  }

  /**
   * Schedules a slice after `delayMs` (default 0). While a slice is already running, records the
   * earliest requested delay and schedules it once the in-flight slice finishes.
   */
  schedule(delayMs = 0): void {
    if (this.stopped || this.paused || !this.keeper.held) return;
    const delay = Math.max(0, delayMs);
    if (this.running) {
      this.runAgain = this.runAgain === null ? delay : Math.min(this.runAgain, delay);
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.trigger();
    }, delay);
    this.timer.unref?.();
  }

  /** Cancels any pending slice timer without releasing the lease. */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.runAgain = null;
  }

  /** Pauses scheduling and waits for any in-flight slice to finish (e.g., Recreate/Delete Index). */
  async pause(): Promise<void> {
    this.paused = true;
    this.cancel();
    await bestEffort(this.inFlight);
    this.inFlight = null;
  }

  /** Resumes scheduling after `pause()`, optionally triggering an immediate slice. */
  resume(scheduleNow = false): void {
    this.paused = false;
    if (scheduleNow) this.schedule(0);
  }

  /** Stops scheduling, drains any in-flight slice, and releases the lease. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.cancel();
    await bestEffort(this.inFlight);
    this.inFlight = null;
    await this.keeper.stop();
  }

  private trigger(): void {
    if (this.running || this.stopped || this.paused || !this.keeper.held) return;
    this.inFlight = this.runSlice();
  }

  private async runSlice(): Promise<void> {
    this.running = true;
    this.runAgain = null;
    try {
      if (!(await this.keeper.check())) return;
      if (this.stopped || this.paused) return;
      const nextDelay = await this.options.onSlice({
        isStopping: () => this.stopped || this.paused,
      });
      if (!this.stopped && !this.paused && typeof nextDelay === 'number') {
        this.recordNext(nextDelay);
      }
    } catch (error) {
      this.options.onError?.(error);
      const retry =
        this.options.errorRetryMs === undefined ? INDEX_ERROR_RETRY_MS : this.options.errorRetryMs;
      if (!this.stopped && !this.paused && retry !== null) {
        this.recordNext(retry);
      }
    } finally {
      this.running = false;
      const again = this.runAgain;
      this.runAgain = null;
      if (again !== null && !this.stopped && !this.paused && this.keeper.held) {
        this.schedule(again);
      }
    }
  }

  private recordNext(delayMs: number): void {
    const delay = Math.max(0, delayMs);
    this.runAgain = this.runAgain === null ? delay : Math.min(this.runAgain, delay);
  }
}

/** Fair round-robin cursor over a dynamic ordered list of keys waiting for an indexing slice. */
export class RoundRobinQueue<K> {
  private readonly waiting = new Set<K>();
  private last: K | null = null;

  get size(): number {
    return this.waiting.size;
  }

  add(key: K): void {
    this.waiting.add(key);
  }

  delete(key: K): void {
    this.waiting.delete(key);
  }

  clear(): void {
    this.waiting.clear();
    this.last = null;
  }

  /** Marks `key` as the most recently serviced item for the next `next()` turn. */
  markServiced(key: K): void {
    this.last = key;
  }

  /** Returns the next waiting item from `ordered` strictly after the last serviced key, wrapping. */
  next<T>(ordered: readonly T[], keyOf: (item: T) => K): T | null {
    const ready = ordered.filter((item) => this.waiting.has(keyOf(item)));
    if (ready.length === 0) return null;
    const keys = ordered.map(keyOf);
    const after = this.last === null ? -1 : keys.indexOf(this.last);
    return ready.find((item) => keys.indexOf(keyOf(item)) > after) ?? ready[0] ?? null;
  }
}
