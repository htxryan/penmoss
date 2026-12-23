import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostGit } from '../src';
import { IpcGitTransport } from '../src/ipc-transport';

/** Main, answering each call when the test says so. */
function slowGit() {
  let answer: (value: unknown) => void = () => undefined;
  const git = {
    op: () =>
      new Promise((resolve) => {
        answer = (value) => resolve({ ok: true, value });
      }),
  } as unknown as HostGit;
  return {
    transport: new IpcGitTransport(git, 'nb', ''),
    answer: (value: unknown) => answer(value),
  };
}

describe('IpcGitTransport', () => {
  afterEach(() => vi.useRealTimers());

  it('says a big commit and its push are still going on, so the sync is not stopped', async () => {
    vi.useFakeTimers();
    const { transport, answer } = slowGit();
    const tell = vi.fn();
    transport.reportTo(tell);

    const commit = transport.commit(null, new Map([['a.md', new Uint8Array(1)]]), 'Penmoss');
    await vi.advanceTimersByTimeAsync(85_000);
    expect(tell).toHaveBeenCalledTimes(4);
    answer('c1');
    expect(await commit).toBe('c1');

    const push = transport.push('c1');
    await vi.advanceTimersByTimeAsync(45_000);
    expect(tell).toHaveBeenCalledTimes(6);
    answer('pushed');
    expect(await push).toBe('pushed');

    // The files of a big notebook, which main fetches in many parts.
    const sizes = transport.sizes('c1', ['a.md']);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(tell).toHaveBeenCalledTimes(8);
    answer([['a.md', 1]]);
    expect(await sizes).toEqual(new Map([['a.md', 1]]));

    // Nothing more once they ended.
    await vi.advanceTimersByTimeAsync(200_000);
    expect(tell).toHaveBeenCalledTimes(8);
  });

  it('says nothing for a call that may never answer, such as a fetch', async () => {
    vi.useFakeTimers();
    const { transport, answer } = slowGit();
    const tell = vi.fn();
    transport.reportTo(tell);
    const fetched = transport.fetch();
    await vi.advanceTimersByTimeAsync(85_000);
    expect(tell).not.toHaveBeenCalled();
    answer(null);
    expect(await fetched).toBeNull();
  });
});
