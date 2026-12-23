/** A big commit's logs are read off the main thread, and here when they are small or that fails (A2045). */
import { EventEmitter } from 'node:events';
import { Layout } from '@penmoss/git-notebook/layout';
import { weighCommit, type CommitWeight } from '@penmoss/git-notebook/purge-check';
import { describe, expect, it, vi } from 'vitest';
import { weighOffMain, type CheckWorker } from '../../src/commit-check';

const NOTE = '01JBNOTE00000000000000AAAA';
const WRITER = '01JBWRITER000000000000AAAA';

/** A commit that removes a note's log no one deleted for good, beside `size` bytes of another. */
const weight = (size: number): CommitWeight => ({
  root: '',
  changes: new Map([[new Layout('').note(NOTE, WRITER), null]]),
  head: new Map([[new Layout('').workspace(WRITER), new Uint8Array(size)]]),
  notesAtHead: new Set([NOTE]),
});

const worker = (run: (events: EventEmitter) => void) => {
  const events = new EventEmitter();
  queueMicrotask(() => run(events));
  return events as CheckWorker;
};

describe('weighOffMain', () => {
  it('starts no thread for a small commit', async () => {
    const start = vi.fn();
    const small = weight(10);
    await expect(weighOffMain(small, start, vi.fn())).resolves.toEqual(weighCommit(small));
    expect(start).not.toHaveBeenCalled();
  });

  it('gives a big one to the worker, and takes its answer', async () => {
    const big = weight(600_000);
    const answer = { ...weighCommit(big), added: ['told by the worker'] };
    const start = vi.fn(() => worker((events) => events.emit('message', answer)));
    await expect(weighOffMain(big, start, vi.fn())).resolves.toEqual(answer);
    expect(start).toHaveBeenCalledExactlyOnceWith(big);
  });

  it.each([
    ['fails', (events: EventEmitter) => events.emit('error', new Error('no memory'))],
    ['ends without an answer', (events: EventEmitter) => events.emit('exit', 1)],
  ])('checks it here when the worker %s: a commit is never let through unread', async (_, run) => {
    const big = weight(600_000);
    const log = vi.fn();
    const checked = await weighOffMain(big, () => worker(run), log);
    expect(checked.stray).toEqual([NOTE]);
    expect(log).toHaveBeenCalledOnce();
  });
});
