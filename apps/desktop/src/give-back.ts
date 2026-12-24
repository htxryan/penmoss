/**
 * Gives back the memory a big piece of work leaves behind (A2061, PEN-443). V8 collects garbage as
 * a process allocates, so one that goes quiet keeps what its last work left: a minute after the
 * first sync of 50,000 notes the main process still held 0.8 GB and the window 0.3 GB more than it
 * used. Once a heap has grown by a good deal and then stopped changing, it is collected once.
 *
 * A collection holds its process while it runs, longer in a bigger heap, so a page waits until
 * nobody has touched it for a while. An everyday notebook never grows enough for one.
 */

import { bestEffort } from '@penmoss/core/best-effort';

/** Unused memory worth a collection (MB). */
export const WORTH_MB = 128;
/** A heap that moved less than this between two looks is at rest (MB). */
export const AT_REST_MB = 32;
/** How often to look (ms). */
export const LOOK_EVERY_MS = 20_000;
/** How long nobody has touched the page before it may be held (ms). */
export const UNTOUCHED_MS = 10_000;

export interface HeapToWatch {
  /** What the heap holds now, used or not (MB). */
  held(): number;
  /** Collects all garbage. */
  collect(): Promise<unknown>;
  /** Whether nobody would notice a pause now. Absent: always. */
  quiet?(): boolean;
}

/** Looks at the heap once in a while; `look` is what the timer calls. */
export class GiveBack {
  /** What was held after the last collection: that much is in use. */
  private inUse = 0;
  private last: number | null = null;
  private collecting = false;

  constructor(private readonly heap: HeapToWatch) {}

  async look(): Promise<void> {
    if (this.collecting) return;
    const held = this.heap.held();
    const atRest = this.last !== null && Math.abs(held - this.last) < AT_REST_MB;
    this.last = held;
    this.inUse = Math.min(this.inUse, held);
    if (!atRest || held - this.inUse < WORTH_MB || !(this.heap.quiet?.() ?? true)) return;
    this.collecting = true;
    try {
      await this.heap.collect();
    } finally {
      this.collecting = false;
      this.inUse = this.last = this.heap.held();
    }
  }
}

/** V8's own `gc`, there once `--expose-gc` is set. */
export type Collect = (options: { type: 'major'; execution: 'async' }) => Promise<void>;

/** Starts looking; the timer never keeps a process alive. */
export function giveBackMemory(heap: HeapToWatch): void {
  const giveBack = new GiveBack(heap);
  const timer: { unref?(): void } | number = setInterval(
    () => void bestEffort(giveBack.look()),
    LOOK_EVERY_MS,
  );
  if (typeof timer === 'object') timer.unref?.();
}
