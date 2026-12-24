import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { createPrinting } from '../../src/printing';

// A2054: File → Print… asks the page to get ready, and prints when it says it is.

type Done = (printed: boolean, reason: string) => void;

function setup() {
  const print = vi.fn<(options: object, done: Done) => void>();
  const page = { print } as unknown as WebContents;
  const askPage = vi.fn();
  const log = vi.fn();
  const answer: Done = (printed, reason) => print.mock.lastCall![1](printed, reason);
  return { page, print, askPage, log, answer, printing: createPrinting({ askPage, log }) };
}

describe('File → Print… (A2054)', () => {
  it('prints once the page it asked is ready, and once only', async () => {
    const { page, print, askPage, answer, printing } = setup();
    printing.ask(page);
    expect(askPage).toHaveBeenCalledExactlyOnceWith(page);
    expect(print).not.toHaveBeenCalled();
    const done = printing.print(page);
    answer(true, '');
    expect(await done).toBe(true);
    expect(await printing.print(page)).toBe(false);
    expect(print).toHaveBeenCalledOnce();
  });

  it('never prints for a page nobody asked', async () => {
    const { page, print, printing } = setup();
    expect(await printing.print(page)).toBe(false);
    expect(print).not.toHaveBeenCalled();
  });

  it('logs a failure, and not a cancelled panel', async () => {
    const { page, log, answer, printing } = setup();
    for (const reason of ['Print job canceled', 'Invalid printer settings']) {
      printing.ask(page);
      const done = printing.print(page);
      answer(false, reason);
      expect(await done).toBe(false);
    }
    expect(log).toHaveBeenCalledExactlyOnceWith('could not print: Invalid printer settings');
  });
});
