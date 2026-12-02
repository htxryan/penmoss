/**
 * One thing at a time on a notebook's copy (T18 of PEN-219): the relay's copy in its Durable
 * Object and the CLI's clone behind `penmoss mcp` both run their calls and syncs through one.
 * A call that may not wait long (a read across several notebooks, `busy`) is refused as busy
 * when it has not started within `busy.waitMs`, and then never runs.
 */
import { NotebookBusy } from './router';

export class SlotQueue {
  private tail: Promise<unknown> = Promise.resolve();

  /** `busy.name` is the notebook's, for the refusal. */
  run<T>(
    task: () => Promise<T>,
    busy?: { readonly waitMs: number; readonly name: string },
  ): Promise<T> {
    let started = false;
    let abandoned = false;
    const next = this.tail.then(() => {
      if (abandoned) return undefined as T;
      started = true;
      return task();
    });
    this.tail = next.catch(() => undefined);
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
  async idle(): Promise<void> {
    await this.tail;
  }
}
