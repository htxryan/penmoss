import { describe, expect, it } from 'vitest';
import { freshened, type Freshness } from '../src/local/freshness';
import type { LocalToolOutcome } from '../src/local/outcome';

/** A copy that catches up after `pullsNeeded` pulls, on a clock the test moves. */
function copy(pullsNeeded: number, noteAt: (pulls: number) => string | null) {
  let pulls = 0;
  let now = Date.parse('2026-12-03T14:00:00Z');
  const fresh: Freshness = {
    pull: () => {
      pulls++;
      return Promise.resolve();
    },
    pulledAt: () => Promise.resolve(pulls > 0 ? now : null),
  };
  const once = (): Promise<LocalToolOutcome> => {
    const at = noteAt(Math.min(pulls, pullsNeeded));
    return Promise.resolve(
      at === null
        ? { error: 'No such note (not_found).', result: 'notFound' }
        : {
            data: { id: 'n', updatedAt: at, body: 'text' },
            text: [JSON.stringify({ id: 'n', updatedAt: at }), 'text'],
          },
    );
  };
  const options = {
    now: () => now,
    sleep: (ms: number) => {
      now += ms;
      return Promise.resolve();
    },
  };
  return { fresh, once, options, pulls: () => pulls };
}

describe('freshened (PEN-279)', () => {
  it('pulls once for a note this copy lacks', async () => {
    const c = copy(1, (pulls) => (pulls >= 1 ? '2026-12-03T13:59:00.000Z' : null));
    const out = await freshened('read_note', { id: 'n' }, c.once, c.fresh, c.options);
    expect('data' in out && out.data['id']).toBe('n');
    expect(c.pulls()).toBe(1);
  });

  it('pulls until a referenced note this copy lacks arrives', async () => {
    const c = copy(2, (pulls) => (pulls >= 2 ? '2026-12-03T13:59:00.000Z' : null));
    const out = await freshened(
      'read_note',
      { id: 'n', asOf: '2026-12-03T13:59:00Z' },
      c.once,
      c.fresh,
      c.options,
    );
    expect('data' in out && out.data['id']).toBe('n');
    expect(c.pulls()).toBe(2);
  });

  it('pulls until the note is as new as the reference’s asOf', async () => {
    const c = copy(1, (pulls) =>
      pulls >= 1 ? '2026-12-03T13:58:40.000Z' : '2026-12-02T04:05:00.000Z',
    );
    const out = await freshened(
      'read_note',
      { id: 'n', asOf: '2026-12-03T13:58:40.000Z' },
      c.once,
      c.fresh,
      c.options,
    );
    expect('data' in out && out.data['updatedAt']).toBe('2026-12-03T13:58:40.000Z');
    expect('data' in out && out.data['notice']).toBeUndefined();
    expect(c.pulls()).toBe(1);
  });

  it('pulls until a page is as new as its reference’s asOf, as read_page (PEN-335)', async () => {
    const c = copy(1, (pulls) =>
      pulls >= 1 ? '2026-12-03T13:58:40.000Z' : '2026-12-02T04:05:00.000Z',
    );
    const out = await freshened(
      'read_page',
      { id: 'n', asOf: '2026-12-03T13:58:40.000Z' },
      c.once,
      c.fresh,
      c.options,
    );
    expect('data' in out && out.data['updatedAt']).toBe('2026-12-03T13:58:40.000Z');
    expect(c.pulls()).toBe(1);
  });

  it('answers what it has, and says so, when the copy never catches up', async () => {
    const c = copy(0, () => '2026-12-02T04:05:00.000Z');
    const out = await freshened(
      'read_note',
      { id: 'n', asOf: '2026-12-03T13:58:40Z' },
      c.once,
      c.fresh,
      c.options,
    );
    if (!('data' in out)) throw new Error('expected the note');
    expect(out.data['body']).toBe('text');
    expect(String(out.data['notice'])).toContain('older than the reference');
    expect(String(out.data['notice'])).toContain('last pulled from its remote at');
    // The metadata line the agent reads says it too.
    expect(out.text?.[0]).toContain('older than the reference');
    expect(c.pulls()).toBeGreaterThan(1);
  });

  it('says when it last pulled on a note that never arrives, after one pull', async () => {
    const c = copy(0, () => null);
    const out = await freshened('read_note', { id: 'n' }, c.once, c.fresh, c.options);
    expect('error' in out && out.error).toContain('may not be pushed yet');
    expect(c.pulls()).toBe(1);
  });

  it('pulls first when the agent passes pull (A1784)', async () => {
    const c = copy(1, (pulls) =>
      pulls >= 1 ? '2026-12-03T13:59:00.000Z' : '2026-12-02T04:05:00.000Z',
    );
    const out = await freshened('read_note', { id: 'n', pull: true }, c.once, c.fresh, c.options);
    expect('data' in out && out.data['updatedAt']).toBe('2026-12-03T13:59:00.000Z');
    expect(c.pulls()).toBe(1);
  });

  it('pulls nothing for a fresh read, and gives a search when it last pulled', async () => {
    const c = copy(0, () => '2026-12-03T13:00:00.000Z');
    const read = await freshened('read_note', { id: 'n' }, c.once, c.fresh, c.options);
    expect('data' in read && read.data['notice']).toBeUndefined();
    expect(c.pulls()).toBe(0);
    const search = await freshened('search_notes', { query: 'x' }, c.once, c.fresh, c.options);
    expect('data' in search && search.data).toHaveProperty('pulledAt', null);
  });
});
