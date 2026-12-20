/**
 * One thing at a time on a notebook's copy (T18 of PEN-219): the relay's copy in its Durable
 * Object and the CLI's clone behind `penmoss mcp` both run their calls and syncs through one.
 * A call that may not wait long (a read across several notebooks, `busy`) is refused as busy
 * when it has not started within `busy.waitMs`, and then never runs.
 */
import { SerialQueue } from '../serial-queue';
import { NotebookBusy } from './router';

export class SlotQueue {
  private readonly queue = new SerialQueue();

  /** `busy.name` is the notebook's, for the refusal. */
  run<T>(
    task: () => Promise<T>,
    busy?: { readonly waitMs: number; readonly name: string },
  ): Promise<T> {
    let started = false;
    let abandoned = false;
    const next = this.queue.run(() => {
      if (abandoned) return Promise.resolve(undefined as T);
      started = true;
      return task();
    });
    if (!busy) return next;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        if (started) return;
        abandoned = true;
        reject(new NotebookBusy(busy.name));
      }, busy.waitMs);
    });
    return Promise.race([next, late]).finally(() => clearTimeout(timer));
  }

  /** Once everything queued now has finished, however it ended. */
  idle(): Promise<void> {
    return this.queue.idle();
  }
}
