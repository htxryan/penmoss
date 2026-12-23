/**
 * What a big notebook costs the engine and the notes API (the Mac's window, the CLI, the MCP
 * server and Android's engine page all run them): a new device's first sync, syncs after it, a
 * restart, and every list and search, on the notebook `seed.perf.ts` made.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { budget, median } from '../../../scripts/budget.mjs';
import { GitNotebookEngine, MemorySecrets, NotebookOps } from '../src';
import { LocalNotebook } from '../src/local';
import { FileStorage } from '../src/node/storage';
import { SCALE_NOTES, transportFor } from './scale-notebook';

const dir = mkdtempSync(join(tmpdir(), 'penmoss-scale-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const failed: string[] = [];
const record = (name: string, ms: number) => budget(`scale ${SCALE_NOTES}: ${name}`, ms, null);
const heap = (name: string) => {
  (globalThis as { gc?: () => void }).gc?.();
  budget(`scale ${SCALE_NOTES}: heap, ${name}`, process.memoryUsage().heapUsed / 1e6, null, {
    unit: 'MB',
  });
};

/** `$PENMOSS_SCALE_PROFILES`: each step's CPU profile goes there, to see where its time went. */
const profiles = process.env['PENMOSS_SCALE_PROFILES'];
const session = new Session();
if (profiles) session.connect();

async function profiled(name: string, run: () => Promise<void>): Promise<void> {
  if (!profiles) return run();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 1000 });
  await session.post('Profiler.start');
  try {
    await run();
  } finally {
    const { profile } = await session.post('Profiler.stop');
    mkdirSync(profiles, { recursive: true });
    const file = `engine-${name.replace(/\W+/g, '-')}.cpuprofile`;
    writeFileSync(join(profiles, file), JSON.stringify(profile));
  }
}

/** Runs `run` `times` times and records the median; a step that throws is noted, not the end. */
async function step(name: string, run: (n: number) => unknown, times = 5): Promise<void> {
  try {
    const samples: number[] = [];
    await profiled(name, async () => {
      for (let n = 0; n < times; n += 1) {
        const start = performance.now();
        await run(n);
        samples.push(performance.now() - start);
      }
    });
    record(name, median(samples));
  } catch (error) {
    failed.push(`${name}: ${String(error)}`);
    console.log(`[scale] FAILED ${name}: ${String(error)}`);
  }
}

it(`measures a notebook of ${SCALE_NOTES} notes`, async () => {
  const repo = process.env['PENMOSS_SCALE_REPO'];
  if (!repo) throw new Error('PENMOSS_SCALE_REPO names the bare repository to read');
  const transport = transportFor(join(dir, 'clone.git'), repo);
  const storage = new FileStorage(join(dir, 'state'));
  const secrets = new MemorySecrets();
  const writer = { kind: 'device', label: 'Mac' } as const;
  await transport.init();

  let engine = await GitNotebookEngine.open({ transport, storage, secrets, writer });
  await step('first sync on a new device', () => engine.sync(), 1);
  await step('first save to files', () => engine.save(), 1);
  heap('after the first sync');
  await step('sync, nothing new', () => engine.sync());

  await step(
    'restart: open',
    async () => {
      engine = await GitNotebookEngine.open({ transport, storage, secrets, writer });
    },
    3,
  );
  await step('restart: first sync', () => engine.sync(), 1);
  budget(`scale ${SCALE_NOTES}: notes decoded by a restart`, engine.replica.decodedCount, null, {
    unit: 'notes',
  });
  heap('after a restart');

  const ops = new NotebookOps(engine);
  const notebook = new LocalNotebook(ops);
  await step('first list (reads every note)', () => notebook.listNotes({ limit: 50 }), 1);
  heap('with every note read');
  await step('list the latest 50', () => notebook.listNotes({ limit: 50 }));
  const ids = notebook.listNotes({ limit: 50 }).notes.map((note) => note.id);
  const find = (q: string, extra = {}) =>
    notebook.search({ q, mode: 'full-text', limit: 20, ...extra });
  await step('first word search (builds the index)', () => find('ba'), 1);
  heap('with the word index');
  await step('word search, a common word', () => find('ba'));
  await step('word search, a rare word', () => find('quizzical0'));
  await step('word search, three words', () => find('ba be quizzical0'));
  await step('word search, a phrase', () => find('"ba be"'));
  await step('word search, in a folder', () =>
    find('ba', { folderId: notebook.listFolder({}).folders[0]!.id }),
  );
  await step('word search, every match', async () => {
    const all = await find('ba', { every: true });
    if (SCALE_NOTES > 20_000 && all.results.length === 20_000)
      console.log('[scale] every match stops at 20,000');
  });
  await step('word search after an edit', async (n) => {
    notebook.edit(ids[n]!, { op: 'append', markdown: `fresh${n}` }, null);
    expect((await find(`fresh${n}`)).results).toHaveLength(1);
  });
  await step('edit a note', (n) =>
    notebook.edit(ids[n + 5]!, { op: 'append', markdown: 'More text.' }, null),
  );
  await step('read a note', (n) => notebook.view(ids[n]!, {}));
  await step('list the top level', () => notebook.listFolder({}));
  await step('backlinks', (n) => notebook.backlinks(ids[n]!));
  await step('tags', () => notebook.tags());
  await step('notes with a tag', () => notebook.tagged('t1'));
  await step('open tasks', () => notebook.listTasks({ limit: 100 }));
  await step('properties', () => notebook.listProperties());
  await step('graph extras', () => notebook.graphExtras());
  const base = notebook.listBases()[0]!.id;
  await step('a base over every note', () => notebook.queryBase({ id: base, limit: 100 }));
  const made: string[] = [];
  await step('make a note', (n) => {
    made.push(ops.createNote({ title: `Made ${n}`, markdown: 'New.', folderId: null }));
  });
  await step('list after making a note', (n) => {
    made.push(ops.createNote({ title: `Listed ${n}`, markdown: 'New.', folderId: null }));
    notebook.listNotes({ limit: 50 });
  });
  await step('trash a note', (n) => notebook.trash(made[n]!));
  await step('sync after ten new notes', () => engine.sync(), 1);
  await step('sync after an edit', async (n) => {
    notebook.edit(ids[n + 10]!, { op: 'append', markdown: `Synced ${n}.` }, null);
    await engine.sync();
  });
  heap('at the end');
  expect(failed).toEqual([]);
});
