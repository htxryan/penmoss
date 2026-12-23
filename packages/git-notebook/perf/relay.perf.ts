/**
 * What a big notebook costs a browser on a relay (A2016), on the notebook `seed.perf.ts` made: the
 * engine over `ArchiveTransport`, with system git in the relay's place. As GitHub does past about
 * 70,000 files, it lists nothing and gives a commit's tarball. The network and the relay itself
 * are not in these numbers.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, expect, it } from 'vitest';
import { budget, median } from '../../../scripts/budget.mjs';
import {
  ArchiveTransport,
  GitNotebookEngine,
  GitTransportError,
  MemorySecrets,
  NotebookOps,
  type GitTransport,
} from '../src';
import { differing } from '../src/archive-transport';
import { KvListings, memoryEngineKv } from '../src/host';
import { FileStorage } from '../src/node/storage';
import { SCALE_NOTES, transportFor } from './scale-notebook';

const dir = mkdtempSync(join(tmpdir(), 'penmoss-scale-relay-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const record = (name: string, value: number, unit?: string) =>
  budget(`scale ${SCALE_NOTES}: relay, ${name}`, value, null, unit ? { unit } : undefined);

async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  const start = performance.now();
  await run();
  record(name, performance.now() - start);
}

it(`opens a notebook of ${SCALE_NOTES} notes in a browser on a relay`, async () => {
  const repo = process.env['PENMOSS_SCALE_REPO'];
  if (!repo) throw new Error('PENMOSS_SCALE_REPO names the bare repository to read');
  const git = transportFor(join(dir, 'clone.git'), repo);
  await git.init();
  const relay: GitTransport = {
    root: '',
    fetch: () => git.fetch(),
    list: () => Promise.reject(new GitTransportError('unlisted', 'Too many files.')),
    changed: (from, to) => git.changed(from, to),
    changedFiles: async (from, to) => {
      const [before, after] = [await git.list(from), await git.list(to)];
      return new Map(differing(before, after).map((path) => [path, after.get(path) ?? null]));
    },
    read: (head, paths) => git.read(head, paths),
    commit: (head, changes, message) => git.commit(head, changes, message),
    push: (commit) => git.push(commit),
    log: (options) => git.log(options),
  };
  let downloads = 0;
  let bytes = 0;
  const download = (head: string): Promise<ReadableStream<Uint8Array>> => {
    downloads += 1;
    const args = ['--git-dir', repo, 'archive', '--format=tar.gz', '--prefix=top/', head];
    const child = spawn('git', args, { stdio: ['ignore', 'pipe', 'inherit'] });
    child.stdout.on('data', (chunk: Buffer) => (bytes += chunk.byteLength));
    return Promise.resolve(Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>);
  };
  const kv = memoryEngineKv();
  const storage = new FileStorage(join(dir, 'state'));
  const secrets = new MemorySecrets();
  const visit = () =>
    GitNotebookEngine.open({
      transport: new ArchiveTransport(relay, download, new KvListings(kv)),
      storage,
      secrets,
      writer: { kind: 'device', label: 'Chrome' },
    });

  let engine = await visit();
  await step('first sync', () => engine.sync());
  (globalThis as { gc?: () => void }).gc?.();
  record('heap after the first sync', process.memoryUsage().heapUsed / 1e6, 'MB');
  record('the download', bytes / 1e6, 'MB');
  expect(downloads).toBe(1);
  await engine.save();
  // The first one settles what the first sync left; a page syncs like the rest all day.
  const idle: number[] = [];
  for (let n = 0; n < 6; n += 1) {
    const start = performance.now();
    await engine.sync();
    idle.push(performance.now() - start);
  }
  record('the sync after the first', idle[0]!);
  record('sync, nothing new', median(idle.slice(1)));

  engine = await visit();
  await step('the next visit’s first sync', () => engine.sync());
  new NotebookOps(engine).createNote({ title: 'Made in a browser', markdown: 'New.' });
  await step('sync after making a note', () => engine.sync());
  // The list is the commit's own, and nothing after the first sync took another download.
  const head = (await git.fetch())!;
  expect(await engine.sync()).toMatchObject({ commit: null });
  expect(downloads).toBe(1);
  const kept = await new KvListings(kv).load();
  expect(kept?.head).toBe(head);
  expect(differing(kept!.files, await git.list(head))).toEqual([]);
});
