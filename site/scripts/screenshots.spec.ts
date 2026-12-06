/**
 * penmoss.app's demo notebook (T80.9, A1210, A1797): site/demo/ played into a git repository by
 * its three writers (the Mac, the Pixel and an agent), each at its own fixed time, for the Mac
 * and Android apps' screenshots (scripts/screenshots.mjs, scripts/android-shots.mjs). Nothing
 * here is random: the writers' ids, clocks and client ids are fixed, and git's dates are each
 * step's.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GitNotebookEngine,
  MemorySecrets,
  MemoryStorage,
  NotebookOps,
  type WriterKind,
} from '../../packages/git-notebook/src/index';
import { LocalNotebook } from '../../packages/git-notebook/src/local/index';
import { NodeGitTransport } from '../../packages/git-notebook/src/node/index';
import { test, type GitHost } from '../../apps/web/test/e2e/fixtures';

const DEMO = fileURLToPath(new URL('../demo/', import.meta.url));

interface DemoNote {
  readonly title: string;
  readonly folder: string;
  readonly file: string;
}
interface DemoStep {
  readonly at: string;
  readonly writer: string;
  readonly folders?: readonly string[];
  readonly notes?: readonly DemoNote[];
  readonly daily?: string;
  /** An edit through the local notes API: `append` a file's markdown, or `replace` text. */
  readonly edit?:
    | { readonly note: string; readonly op: 'append'; readonly file: string }
    | {
        readonly note: string;
        readonly op: 'replace';
        readonly find: string;
        readonly replace: string;
      };
}
interface Demo {
  readonly name: string;
  readonly timeZone: string;
  readonly now: string;
  readonly writers: Readonly<Record<string, { kind: WriterKind; label: string }>>;
  readonly steps: readonly DemoStep[];
}

const demo = JSON.parse(readFileSync(join(DEMO, 'notebook.json'), 'utf8')) as Demo;
const text = (file: string) => readFileSync(join(DEMO, file), 'utf8');

/** Crockford's base32, as ULIDs spell them. */
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulidAt(ms: number, n: number): string {
  let time = '';
  for (let i = 0, t = ms; i < 10; i++, t = Math.floor(t / 32)) time = B32[t % 32]! + time;
  let rest = '';
  for (let i = 0, k = n; i < 16; i++, k = Math.floor(k / 32)) rest = B32[k % 32]! + rest;
  return time + rest;
}

/** mulberry32: the writers' "random" numbers, the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Git's author and committer dates for what runs next (gitRunner reads process.env each time). */
function gitDate(iso: string): void {
  process.env['GIT_AUTHOR_DATE'] = iso;
  process.env['GIT_COMMITTER_DATE'] = iso;
}

/**
 * Plays the demo's steps into a new bare repository: each writer on its own clone (as the Mac,
 * the phone and an agent's local MCP each have one), syncing once per step at the step's time.
 * Returns the remote and the notes' ids by title.
 */
async function playDemo(host: GitHost): Promise<{ remote: string; ids: Map<string, string> }> {
  const remote = host.bare('demo');
  let now = Date.parse(demo.steps[0]!.at);
  let count = 0;
  const newId = () => ulidAt(now, ++count);
  const writers = new Map<
    string,
    { engine: GitNotebookEngine; ops: NotebookOps; local: LocalNotebook }
  >();
  const ids = new Map<string, string>();
  const folders = new Map<string, string>();
  let clientID = 1000;
  const writerOf = async (key: string) => {
    const known = writers.get(key);
    if (known) return known;
    const writer = demo.writers[key];
    if (!writer) throw new Error(`No writer ${key} in the demo.`);
    const dir = mkdtempSync(join(host.root, `demo-${key}-`));
    const transport = new NodeGitTransport({
      gitDir: join(dir, 'repo.git'),
      remote,
      branch: 'main',
      root: '',
      author: { name: writer.label, email: `${key}@example.invalid` },
      env: host.env,
      sign: false,
    });
    await transport.init();
    const engine = await GitNotebookEngine.open({
      transport,
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer,
      ...(writers.size === 0 ? { create: { id: newId(), name: demo.name } } : {}),
      clock: () => now,
      clientID: (clientID += 1000),
      random: seeded(clientID),
      newId,
    });
    const ops = new NotebookOps(engine, () => now, newId);
    const made = { engine, ops, local: new LocalNotebook(ops, () => now) };
    writers.set(key, made);
    return made;
  };
  const folderAt = (ops: NotebookOps, path: string): string => {
    const known = folders.get(path);
    if (known) return known;
    const cut = path.lastIndexOf('/');
    const parentId = cut < 0 ? null : folderAt(ops, path.slice(0, cut));
    const id = ops.createFolder({ name: path.slice(cut + 1), parentId });
    folders.set(path, id);
    return id;
  };

  for (const step of demo.steps) {
    now = Date.parse(step.at);
    gitDate(step.at);
    const { engine, ops, local } = await writerOf(step.writer);
    await engine.sync();
    if (writers.size === 1 && folders.size === 0) ops.setSetting('timeZone', demo.timeZone);
    for (const folder of step.folders ?? []) folderAt(ops, folder);
    for (const note of step.notes ?? []) {
      const id = ops.createNote({
        title: note.title,
        folderId: folderAt(ops, note.folder),
        markdown: text(note.file),
      });
      ids.set(note.title, id);
    }
    if (step.daily) {
      const day = ops.daily({ kind: 'daily', date: step.daily, create: true });
      ids.set(step.daily, day.id);
      // The template's headings, filled in.
      for (const section of text(`journal/${step.daily}.md`).split(/^## /m).slice(1)) {
        const cut = section.indexOf('\n');
        local.edit(
          day.id,
          {
            op: 'section',
            heading: section.slice(0, cut).trim(),
            markdown: section.slice(cut + 1).trim(),
            mode: 'replace',
          },
          null,
        );
      }
    }
    if (step.edit) {
      const id = ids.get(step.edit.note);
      if (!id) throw new Error(`No note ${step.edit.note} before this edit.`);
      local.edit(
        id,
        step.edit.op === 'replace'
          ? { op: 'replace', find: step.edit.find, replace: step.edit.replace, all: false }
          : { op: 'append', markdown: text(step.edit.file).trim() },
        null,
      );
    }
    await engine.save();
    const report = await engine.sync();
    if (!report.commit) throw new Error(`The step at ${step.at} made no commit.`);
  }
  return { remote, ids };
}

test.use({ seed: null });

/**
 * The demo notebook's repository alone, for the Android and Mac apps' shots (android-shots.mjs,
 * screenshots.mjs): played as here, then copied as a bare repository to `PENMOSS_DEMO_REPO`, with
 * its notes' ids by title in `<PENMOSS_DEMO_REPO>.ids.json`. Run by itself with
 * `--grep "demo repository"`; skipped otherwise.
 */
test('the demo repository', async ({ host }, info) => {
  const to = process.env['PENMOSS_DEMO_REPO'];
  test.skip(!to || info.project.name !== 'light', 'Only for android-shots.sh.');
  const { remote, ids } = await playDemo(host);
  rmSync(to!, { recursive: true, force: true });
  cpSync(fileURLToPath(remote), to!, { recursive: true });
  // The notes' ids by title, beside it, for the Mac's shots (screenshots.mjs).
  writeFileSync(`${to!}.ids.json`, JSON.stringify(Object.fromEntries(ids), null, 2));
});
