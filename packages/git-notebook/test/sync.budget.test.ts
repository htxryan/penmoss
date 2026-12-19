/**
 * A sync on a big notebook does only what changed (A1791): 2,000 notes in 200 folders, each with
 * a heading, paragraphs and links, through system git, as the Mac syncs. A sync with nothing new,
 * and one after an edit, each a median of five. And making notes stays linear: the last 500 of
 * 2,000 cost no more than twice the first 500. A restart opens and syncs it from what it stored
 * without decoding a note (A1792), a median of five. A wall-clock budget (A1244): `task budgets` runs
 * it, never `task check`.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { budget } from '../../../scripts/budget.mjs';
import { join } from 'node:path';
import { NOTE_ROOT } from '@penmoss/model/replica';
import * as Y from '@y/y';
import { GitNotebookEngine, MemorySecrets, MemoryStorage, NotebookOps } from '../src';
import { NodeGitTransport } from '../src/node/transport';
import { ISOLATED, sandbox, type Sandbox } from './support/git';

const NOTES = 2000;
let box: Sandbox | null = null;
afterAll(() => box?.cleanup());

function body(i: number): string {
  const parts = [
    `# Note ${i}`,
    '',
    `About topic ${i % 97}, linking [[Note ${(i * 7) % NOTES}]].`,
    '',
  ];
  for (let p = 0; p < 2 + (i % 5); p++) {
    parts.push(
      `## Part ${p}`,
      '',
      `Paragraph ${p} of note ${i}, with *emphasis* and a [link](https://example.com/${i}).`,
      '',
    );
  }
  return parts.join('\n');
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

async function timed(run: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await run();
  return performance.now() - start;
}

describe(`a notebook of ${NOTES} notes`, () => {
  it('makes notes in linear time, and syncs only what changed', async () => {
    box = sandbox();
    const remote = box.bare('big');
    const transport = new NodeGitTransport({
      gitDir: join(box.dir, 'clone.git'),
      remote: remote.url,
      branch: 'main',
      root: '',
      author: { name: 'Penmoss', email: 'penmoss@example.invalid' },
      sign: false,
      env: { ...ISOLATED },
    });
    await transport.init();
    const storage = new MemoryStorage();
    const secrets = new MemorySecrets();
    const engine = await GitNotebookEngine.open({
      transport,
      storage,
      secrets,
      writer: { kind: 'device', label: 'Mac' },
      create: { id: '01JBNOTEBOOK00000000000001', name: 'Big' },
    });
    const ops = new NotebookOps(engine);
    const folders = Array.from({ length: 200 }, (_, f) =>
      ops.createFolder({ name: `Folder ${f}`, parentId: null }),
    );
    const quarters: number[] = [];
    const ids: string[] = [];
    for (let q = 0; q < 4; q++) {
      const start = performance.now();
      for (let i = q * (NOTES / 4); i < (q + 1) * (NOTES / 4); i++) {
        ids.push(
          ops.createNote({ title: `Note ${i}`, folderId: folders[i % 200]!, markdown: body(i) }),
        );
      }
      quarters.push(performance.now() - start);
    }
    await engine.sync();
    const id = ids[0]!;

    const idle: number[] = [];
    for (let n = 0; n < 6; n++) idle.push(await timed(() => engine.sync()));
    const edits: number[] = [];
    const doc = engine.replica.note(id)!;
    for (let n = 0; n < 6; n++) {
      doc.transact(() => {
        const paragraph = new Y.Node('paragraph');
        const root = doc.get(NOTE_ROOT);
        root.insert(root.length, [paragraph]);
        paragraph.insert(0, `Edit ${n}`);
      });
      edits.push(await timed(() => engine.sync()));
    }
    await engine.save();
    const restarts: number[] = [];
    for (let n = 0; n < 5; n++) {
      let decoded = -1;
      restarts.push(
        await timed(async () => {
          const again = await GitNotebookEngine.open({
            transport,
            storage,
            secrets,
            writer: { kind: 'device', label: 'Mac' },
          });
          await again.sync();
          decoded = again.replica.decodedCount;
        }),
      );
      expect(decoded).toBe(0);
    }
    // Linear: the last quarter of the notes takes under twice the first's.
    const first = budget(`git-notebook: make ${NOTES} notes, first quarter`, quarters[0]!, null);
    budget(`git-notebook: make ${NOTES} notes, last quarter`, quarters[3]!, first * 2);
    budget(`git-notebook: sync ${NOTES} notes, nothing new, median`, median(idle.slice(1)), 150);
    budget(`git-notebook: sync ${NOTES} notes, an edit, median`, median(edits.slice(1)), 400);
    budget(`git-notebook: sync ${NOTES} notes, a restart, median`, median(restarts), 600);
  }, 600_000);
});
