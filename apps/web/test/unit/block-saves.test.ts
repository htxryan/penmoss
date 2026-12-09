import { describe, expect, it, vi } from 'vitest';
import { blockSavesSettled, trackBlockSave } from '../../src/blocks/saves';

// PEN-296 T5: a window closing while a block's Done saves waits for it to land in the note.
describe('block saves in flight', () => {
  it('lets a closing window go at once when nothing saves', async () => {
    await expect(blockSavesSettled(10_000)).resolves.toBeUndefined();
  });

  it('waits for a save to land, failed or not', async () => {
    let land: () => void = () => undefined;
    trackBlockSave(new Promise<void>((resolve) => (land = resolve)));
    trackBlockSave(Promise.reject(new Error('not stored')));
    let settled = false;
    const waiting = blockSavesSettled(10_000).then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    land();
    await waiting;
    expect(settled).toBe(true);
  });

  it('goes after its time when a save never lands', async () => {
    vi.useFakeTimers();
    try {
      trackBlockSave(new Promise(() => undefined));
      const waiting = blockSavesSettled(2_000);
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(waiting).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
