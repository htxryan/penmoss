/** What the engine keeps for every note is stored whole once, then as what changed (A2014). */
import { describe, expect, it } from 'vitest';
import { type NotebookChange, EMPTY_META } from '../src/replica';
import { type EngineKv, EngineStorage } from '../src/host/engine-store';

function memoryKv() {
  const map = new Map<string, unknown>();
  const written: string[][] = [];
  const kv: EngineKv & { fail: boolean } = {
    fail: false,
    get: (key) => Promise.resolve(structuredClone(map.get(key))),
    entries: (prefix) =>
      Promise.resolve([...map].filter(([key]) => key.startsWith(prefix)).map((each) => [...each])),
    write: (puts, deletes = []) => {
      if (kv.fail) return Promise.reject(new Error('disk full'));
      written.push(puts.map(([key]) => key));
      for (const [key, value] of puts) map.set(key, structuredClone(value));
      for (const key of deletes) map.delete(key);
      return Promise.resolve();
    },
  };
  return { map, written, kv };
}

const change = (revs: Record<string, number>): NotebookChange => ({
  workspace: null,
  notes: new Map(),
  meta: { ...EMPTY_META, revs },
  summaries: new Map(),
});
const many = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`n${i}`, 1]));
const revsOf = async (kv: EngineKv) => (await new EngineStorage(kv).load())!.meta.revs;

describe('values kept for every note', () => {
  it('writes only the counters that changed, and reads them all back', async () => {
    const { map, written, kv } = memoryKv();
    const storage = new EngineStorage(kv);
    const revs: Record<string, number> = many(3_000);
    await storage.save(change(revs));
    expect(written.at(-1)).toContain('revs');
    revs['n7'] = 2;
    revs['new'] = 5;
    await storage.save(change(revs));
    expect(written.at(-1)).toEqual(['meta', 'revs:later', 'mdIds:later']);
    expect(map.get('revs:later')).toEqual({ n7: 2, new: 5 });
    expect(await revsOf(kv)).toEqual(revs);
    // A storage opened again goes on from there.
    const again = new EngineStorage(kv);
    await again.load();
    revs['n8'] = 3;
    await again.save(change(revs));
    expect(map.get('revs:later')).toEqual({ n7: 2, new: 5, n8: 3 });
    expect(await revsOf(kv)).toEqual(revs);
  });

  it('writes them whole again after a note goes, or many change', async () => {
    const { written, kv } = memoryKv();
    const storage = new EngineStorage(kv);
    const revs: Record<string, number> = many(3_000);
    await storage.save(change(revs));
    delete revs['n3'];
    await storage.save(change(revs));
    expect(written.at(-1)).toContain('revs');
    expect(await revsOf(kv)).toEqual(revs);
    for (let i = 10; i < 1_500; i += 1) revs[`n${i}`] = 9;
    await storage.save(change(revs));
    expect(written.at(-1)).toContain('revs');
    expect(await revsOf(kv)).toEqual(revs);
  });

  it('reads the counters an earlier build kept in meta', async () => {
    const { map, kv } = memoryKv();
    map.set('meta', { ...EMPTY_META, revs: { a: 4 } });
    const storage = new EngineStorage(kv);
    const loaded = (await storage.load())!;
    expect(loaded.meta.revs).toEqual({ a: 4 });
    await storage.save(change({ a: 5 }));
    expect(await revsOf(kv)).toEqual({ a: 5 });
  });

  it('keeps a file’s id by what it holds, and may keep one no file has now', async () => {
    const { map, written, kv } = memoryKv();
    map.set('meta', { ...EMPTY_META, mdIds: { blob1: 'a', blob2: 'b' } });
    const storage = new EngineStorage(kv);
    expect((await storage.load())!.meta.mdIds).toEqual({ blob1: 'a', blob2: 'b' });
    const save = (mdIds: Record<string, string>) =>
      storage.save({ ...change({}), meta: { ...EMPTY_META, mdIds } });
    await save({ blob1: 'a', blob2: 'b' });
    await save({ blob1: 'a', blob3: 'b' });
    expect(written.at(-1)).toEqual(['meta', 'revs:later', 'mdIds:later']);
    expect((await new EngineStorage(kv).load())!.meta.mdIds).toMatchObject({
      blob1: 'a',
      blob3: 'b',
    });
  });

  it('forgets nothing when a write fails', async () => {
    const { kv } = memoryKv();
    const storage = new EngineStorage(kv);
    kv.fail = true;
    await expect(storage.save(change({ a: 1 }))).rejects.toThrow('disk full');
    kv.fail = false;
    await storage.save(change({ a: 1, b: 1 }));
    expect(await revsOf(kv)).toEqual({ a: 1, b: 1 });
  });

  it('keeps which records were taken in the same way, an earlier build’s included', async () => {
    const { map, written, kv } = memoryKv();
    map.set('adopted', { a: 'r1', b: 'r1' });
    const storage = new EngineStorage(kv);
    const adopted = await storage.adopted();
    adopted.set('b', 'r2');
    await storage.setAdopted(adopted);
    expect(written).toEqual([['adopted:later']]);
    expect(await new EngineStorage(kv).adopted()).toEqual(
      new Map([
        ['a', 'r1'],
        ['b', 'r2'],
      ]),
    );
  });
});
