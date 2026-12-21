import { bestEffort } from '@penmoss/core/best-effort';
/**
 * Runs async work strictly one at a time in FIFO order: a rejection does not wedge later callers,
 * and `idle()` resolves once everything currently queued has settled.
 */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = bestEffort(next);
    return next;
  }

  /** Once everything queued now has finished, however it ended. */
  async idle(): Promise<void> {
    await this.tail;
  }
}
