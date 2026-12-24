import { describe, expect, it, vi } from 'vitest';
import { GiveBack } from '../../src/give-back';

/** A heap whose `held` the test sets, and what a collection leaves of it. */
function heap(after = 0) {
  const at = { held: 60, quiet: true };
  const collect = vi.fn(() => {
    at.held = after;
    return Promise.resolve();
  });
  const giveBack = new GiveBack({ held: () => at.held, collect, quiet: () => at.quiet });
  const look = async (held: number) => {
    at.held = held;
    await giveBack.look();
  };
  return { at, collect, look };
}

describe('giving back memory (A2061)', () => {
  it('collects once a grown heap is at rest, and not again until it grows', async () => {
    const { collect, look } = heap(200);
    await look(900);
    expect(collect).not.toHaveBeenCalled();
    await look(890);
    expect(collect).toHaveBeenCalledTimes(1);
    await look(205);
    await look(210);
    expect(collect).toHaveBeenCalledTimes(1);
    await look(500);
    await look(500);
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it('waits while the heap still changes', async () => {
    const { collect, look } = heap();
    for (const held of [300, 500, 420, 900]) await look(held);
    expect(collect).not.toHaveBeenCalled();
  });

  it('never holds an everyday notebook, which stays small', async () => {
    const { collect, look } = heap();
    for (const held of [60, 90, 100, 110, 120, 120]) await look(held);
    expect(collect).not.toHaveBeenCalled();
  });

  it('waits until nobody uses the page', async () => {
    const { at, collect, look } = heap(200);
    at.quiet = false;
    await look(900);
    await look(900);
    expect(collect).not.toHaveBeenCalled();
    at.quiet = true;
    await look(900);
    expect(collect).toHaveBeenCalledTimes(1);
  });
});
