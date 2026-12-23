/** Writers lent to browsers on shared computers (PEN-199): one to a session, never one to two. */
import { describe, expect, it } from 'vitest';
import { BrowserWriters } from '../src/browser-writers';
import { MemoryBlobs } from '../src/storage';

const secret = (n: number) => String(n).repeat(64);

describe('the pool of writers', () => {
  it('lends two sessions that ask at once a writer each', async () => {
    const live = new Set(['old-1', 'old-2']);
    const writers = new BrowserWriters(new MemoryBlobs(), async (session) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return live.has(session);
    });
    const as = (session: string) => ({ kind: 'shared' as const, session });
    await writers.call('nb', as('old-1'), { action: 'set', secret: secret(1) });
    await writers.call('nb', as('old-2'), { action: 'set', secret: secret(2) });
    live.clear();
    const answers = await Promise.all(
      ['new-1', 'new-2', 'new-3'].map((session) => {
        live.add(session);
        return writers.call('nb', as(session), { action: 'get' });
      }),
    );
    const given = answers.map((answer) => (answer.ok ? answer.value : 'refused'));
    expect(given.sort()).toEqual([secret(1), secret(2), null].sort());
    // Each still has its own.
    await writers.call('nb', as('new-1'), { action: 'set', secret: secret(3) });
    expect(await writers.call('nb', as('new-2'), { action: 'get' })).not.toMatchObject({
      value: secret(3),
    });
  });
});
