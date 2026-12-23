/**
 * A generated notebook of any size, for measuring (never a person's notes): prose of the synthetic
 * vault, filed in nested folders, with headings, tags, links, checklists and properties, pushed to
 * a bare repository as a Mac would push it. The same count always gives the same notes.
 */
import { setProperty } from '@penmoss/model/properties';
import { syntheticVault } from '@penmoss/test-kit/synthetic-vault';
import { emptyBase } from '@penmoss/core/bases';
import { GitNotebookEngine, MemorySecrets, MemoryStorage, NotebookOps } from '../src';
import { NodeGitTransport } from '../src/node/transport';
import { ISOLATED } from '../test/support/git';

export const SCALE_NOTES = Number(process.env['PENMOSS_SCALE_NOTES'] ?? 1000);
export const NOTEBOOK_ID = '01JBNOTEBOOK00000000000001';
const STATUSES = ['To Read', 'Reading', 'Finished', 'Abandoned'];

export function transportFor(gitDir: string, repo: string): NodeGitTransport {
  return new NodeGitTransport({
    gitDir,
    remote: `file://${repo}`,
    branch: 'main',
    root: '',
    author: { name: 'Penmoss', email: 'penmoss@example.invalid' },
    sign: false,
    env: { ...ISOLATED },
  });
}

/** Makes `count` notes and pushes them to the bare repository at `repo`. */
export async function seedNotebook(gitDir: string, repo: string, count: number): Promise<void> {
  const transport = transportFor(gitDir, repo);
  await transport.init();
  const engine = await GitNotebookEngine.open({
    transport,
    storage: new MemoryStorage(),
    secrets: new MemorySecrets(),
    writer: { kind: 'device', label: 'Seed' },
    create: { id: NOTEBOOK_ID, name: 'Scale' },
  });
  const ops = new NotebookOps(engine);
  // A folder per hundred notes, ten to a parent: 550 folders at 50,000 notes.
  const folders: string[] = [];
  for (let f = 0; f < Math.max(1, Math.ceil(count / 100)); f += 1) {
    const parentId = f % 10 === 0 ? null : folders[f - (f % 10)]!;
    folders.push(ops.createFolder({ name: `Folder ${f}`, parentId }));
  }
  const vault = syntheticVault(count);
  const title = (i: number) => `${vault[i]!.title} ${i}`;
  for (const [i, note] of vault.entries()) {
    const parts = note.body.split('\n').map((line) => (line.endsWith('.') ? line : `## ${line}`));
    parts.push(`See [[${title((i * 7 + 1) % count)}]] and [[${title((i * 13 + 5) % count)}]].`);
    if (i % 4 === 0) parts.push(`- [ ] Task of note ${i}\n- [x] Done in note ${i}`);
    if (note.tags.length > 0) parts.push(note.tags.map((tag) => `#${tag}`).join(' '));
    if (i % 1000 === 0) parts.push(`A rare word: quizzical${i / 1000}.`);
    const id = ops.createNote({
      title: title(i),
      markdown: parts.join('\n\n'),
      // One in fifty at the top level, as real notebooks have.
      folderId: i % 50 === 0 ? null : folders[i % folders.length]!,
    });
    if (i % 3 === 0) {
      const doc = engine.replica.note(id)!;
      setProperty(doc, 'status', STATUSES[i % 4]!);
      setProperty(doc, 'rating', i % 6);
    }
  }
  ops.createNote({
    title: 'Scale base',
    kind: 'base',
    folderId: null,
    base: { ...emptyBase('v1', { and: ['rating >= 2'] }) },
  });
  const report = await engine.sync();
  if (!report.commit) throw new Error('The seed made no commit.');
}
