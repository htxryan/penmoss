import { describe, expect, it } from 'vitest';
import { NotebookBusy, SlotQueue } from '../src/local';

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('one thing at a time on a copy (T18 of PEN-219)', () => {
  it('runs each task after the one before, whether it threw or not', async () => {
    const queue = new SlotQueue();
    const order: string[] = [];
    const first = queue.run(async () => {
      await later(20);
      order.push('first');
      throw new Error('no');
    });
    const second = queue.run(() => {
      order.push('second');
      return Promise.resolve(2);
    });
    await expect(first).rejects.toThrow('no');
    await expect(second).resolves.toBe(2);
    await queue.idle();
    expect(order).toEqual(['first', 'second']);
  });

  it('refuses a call as busy when it has not started in time, and never runs it', async () => {
    const queue = new SlotQueue();
    let ran = false;
    const long = queue.run(() => later(60));
    const hurried = queue.run(
      () => {
        ran = true;
        return Promise.resolve();
      },
      { waitMs: 10, name: 'Garden' },
    );
    await expect(hurried).rejects.toEqual(new NotebookBusy('Garden'));
    await long;
    await queue.idle();
    expect(ran).toBe(false);
  });

  it('lets a hurried call finish once it has started, however long it takes', async () => {
    const queue = new SlotQueue();
    await expect(
      queue.run(() => later(30).then(() => 'done'), { waitMs: 10, name: 'Garden' }),
    ).resolves.toBe('done');
  });
});
