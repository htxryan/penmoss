/**
 * Every storage keeps the notes' summaries beside their docs (A1792): the app's IndexedDB (the Mac
 * and Android), the CLI's files, memory. A restart from each opens and syncs without decoding a
 * note, a note deleted for good takes its summary with it, and a summary file that cannot be read
 * costs only decoding.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EngineStorage, memoryEngineKv } from '../src/host';
import { FileStorage } from '../src/node/storage';
import { MemoryStorage, type NotebookStorage } from '../src';
import { testNotebook } from './support/notebooks';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fileDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'penmoss-summaries-'));
  dirs.push(dir);
  return dir;
}

/** Each storage, and how to open the same store again as another process would. */
const storages: Array<[string, () => { make: () => NotebookStorage }]> = [
  [
    'IndexedDB (the engine store)',
    () => {
      const kv = memoryEngineKv();
      return { make: () => new EngineStorage(kv) };
    },
  ],
  [
    'files (the CLI)',
    () => {
      const dir = fileDir();
      return { make: () => new FileStorage(dir) };
    },
  ],
  [
    'memory',
    () => {
      const storage = new MemoryStorage();
      return { make: () => storage };
    },
  ],
];

describe.each(storages)('summaries in %s', (_name, store) => {
  it('a restart opens and syncs without decoding a note, and a purge takes its summary', async () => {
    const { make } = store();
    const nb = testNotebook();
    const a = await nb.open('A', { create: true, storage: make() as MemoryStorage });
    const ids = Array.from({ length: 12 }, (_, i) =>
      a.ops.createNote({ title: `Note ${i}`, markdown: `Body ${i}.` }),
    );
    await a.engine.sync();
    await a.engine.save();
    const loaded = await make().load();
    expect(loaded!.summaries!.size).toBe(ids.length);

    const again = await nb.open('A', { storage: make() as MemoryStorage, secrets: a.secrets });
    await again.engine.sync();
    expect(again.engine.replica.decodedCount).toBe(0);

    // Deleted for good, before it was ever decoded here.
    again.ops.trash(ids[3]!);
    again.ops.purge(ids[3]!);
    await again.engine.sync();
    await again.engine.save();
    const after = await make().load();
    expect(after!.notes.has(ids[3]!)).toBe(false);
    expect(after!.summaries!.has(ids[3]!)).toBe(false);
    expect(after!.summaries!.size).toBe(ids.length - 1);
  });
});

describe('the CLI’s summaries file', () => {
  it('when it cannot be read, the notes are decoded and it is written again', async () => {
    const dir = fileDir();
    const nb = testNotebook();
    const a = await nb.open('A', { create: true, storage: new FileStorage(dir) as never });
    for (let i = 0; i < 5; i++) a.ops.createNote({ title: `Note ${i}`, markdown: `Body ${i}.` });
    await a.engine.sync();
    await a.engine.save();
    const files = nb.rendered();
    for (const damage of ['{ not json', '[1, 2]', 'null', '']) {
      writeFileSync(join(dir, 'state', 'summaries.json'), damage);
      const again = await nb.open('A', {
        storage: new FileStorage(dir) as never,
        secrets: a.secrets,
      });
      await again.engine.sync();
      expect(again.engine.replica.decodedCount, damage).toBe(5);
      expect(nb.rendered(), damage).toEqual(files);
      await again.engine.save();
      const written = JSON.parse(
        readFileSync(join(dir, 'state', 'summaries.json'), 'utf8'),
      ) as object;
      expect(Object.keys(written), damage).toHaveLength(5);
    }
  });
});
