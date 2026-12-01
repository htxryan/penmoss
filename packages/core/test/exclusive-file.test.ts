import { mkdtempSync } from 'node:fs';
import { readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createExclusive,
  processAlive,
  readStamp,
  removeIfUnchanged,
  withTakeoverGuard,
} from '../src/node/exclusive-file';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'penmoss-exclusive-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('the exclusive file (A839, A1157)', () => {
  it('is made once', async () => {
    const path = join(dir, 'lock');
    expect(await createExclusive(path, 'first')).toBe(true);
    expect(await createExclusive(path, 'second')).toBe(false);
    expect(await readFile(path, 'utf8')).toBe('first');
  });

  it('is removed only while it is still the one judged', async () => {
    const path = join(dir, 'lock');
    await createExclusive(path, 'old');
    const seen = (await readStamp(path))!;
    // Another process replaced it since: it stays, and nothing is left aside.
    await rm(path);
    await createExclusive(path, 'new');
    expect(await removeIfUnchanged(path, seen)).toBe(false);
    expect(await readFile(path, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['lock']);
    expect(await removeIfUnchanged(path, (await readStamp(path))!)).toBe(true);
    expect(await readdir(dir)).toEqual([]);
  });

  it('lets one taker at a time hold the takeover guard, and clears one left by a dead taker', async () => {
    const path = join(dir, 'lock');
    let inner: unknown;
    const outer = await withTakeoverGuard(
      path,
      async () => {
        inner = await withTakeoverGuard(path, () => Promise.resolve('never'), { staleMs: 60_000 });
        return 'ran';
      },
      { staleMs: 60_000 },
    );
    expect(outer).toEqual({ ran: true, value: 'ran' });
    expect(inner).toEqual({ ran: false, busy: true });
    expect(await readdir(dir)).toEqual([]);
    // A guard a minute old: cleared, so the next try runs.
    await writeFile(`${path}.takeover`, '{"pid":1}');
    const old = new Date(Date.now() - 120_000);
    await utimes(`${path}.takeover`, old, old);
    expect(await withTakeoverGuard(path, () => Promise.resolve('x'), { staleMs: 60_000 })).toEqual({
      ran: false,
      busy: false,
    });
    expect(await withTakeoverGuard(path, () => Promise.resolve('x'), { staleMs: 60_000 })).toEqual({
      ran: true,
      value: 'x',
    });
  });

  it('knows this process runs', () => {
    expect(processAlive(process.pid)).toBe(true);
  });
});
