/**
 * `penmoss base` (PEN-272): bases listed, shown as YAML, queried, made and changed, over a
 * notebook in memory, with `--json` as agents parse it.
 */
import { describe, expect, it } from 'vitest';
import type { Io } from '../src/io';
import { run } from '../src/main';
import { memoryNotebook, memoryNotebooks, type MemoryNotebook } from './support/memory-notebooks';

const READING = '01JB8Y0V5TQ0QW8KZ9C7N3F2FB';

async function books() {
  const nb = await memoryNotebook('notes');
  nb.notebook.createFolder({ id: READING, name: 'Reading', parentId: null });
  for (const [title, status, rating] of [
    ['Dune', 'Reading', 5],
    ['Piranesi', 'Finished', 4],
    ['Overstory', 'To Read', 3],
  ] as const) {
    nb.notebook.create({ title, folderId: READING, properties: { status, rating } });
  }
  await nb.engine.sync();
  nb.tick();
  return nb;
}

async function penmoss(nb: MemoryNotebook, argv: string[], stdin = '') {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    env: {},
    stdin: { isTTY: false, read: () => Promise.resolve(stdin) },
    stdout: { isTTY: false, write: (text) => void (stdout += text) },
    stderr: { write: (text) => void (stderr += text) },
    openUrl: () => Promise.resolve(true),
    notebooks: memoryNotebooks([nb]).notebooks,
  };
  const code = await run(argv, io);
  return { code, stdout, stderr };
}

const json = async (nb: MemoryNotebook, argv: string[], stdin = '') => {
  const ran = await penmoss(nb, [...argv, '--json'], stdin);
  expect(ran.stderr).toBe('');
  expect(ran.code).toBe(0);
  return JSON.parse(ran.stdout) as Record<string, unknown>;
};

describe('penmoss base (PEN-272)', () => {
  it('makes a base, changes it, lists, shows and queries it', async () => {
    const nb = await books();
    const made = await json(nb, ['base', 'new', 'Books', '--folder', 'Reading']);
    expect(made).toMatchObject({ title: 'Books', folder: 'Reading', views: [{ name: 'Table' }] });

    const changed = await penmoss(nb, [
      'base',
      'set',
      'books',
      '--title',
      'Reading List',
      '--change',
      '{"op":"setView","view":"Table","key":"order","value":["file.name","status","rating"]}',
      '--change',
      '{"op":"setView","view":"Table","key":"sort","value":[{"property":"rating","direction":"DESC"}]}',
      '--change',
      '{"op":"addView","name":"By Status","layout":"kanban"}',
    ]);
    expect(changed.stderr).toBe('');
    expect(changed.stdout).toBe('Changed Reading/Reading List: Table (table), By Status (board)\n');

    const listed = await penmoss(nb, ['base', 'ls']);
    expect(listed.stdout).toBe(
      `${String(made['id'])}  Reading/Reading List  Table (table), By Status (board)\n`,
    );
    expect((await json(nb, ['base', 'ls', '--folder', '/']))['bases']).toEqual([]);

    const shown = await penmoss(nb, ['base', 'show', 'Reading List']);
    expect(shown.stdout).toContain('views:\n  - type: table\n    name: Table');

    const table = await penmoss(nb, ['base', 'query', 'Reading List']);
    expect(table.stdout).toBe(
      'Table: 3 notes\n| Name | status | rating |\n| --- | --- | --- |\n| Dune | Reading | 5 |\n| Piranesi | Finished | 4 |\n| Overstory | To Read | 3 |\n',
    );
    // The table shows one page too, and says where the next starts.
    const firstPage = await penmoss(nb, ['base', 'query', 'Reading List', '--limit', '2']);
    expect(firstPage.stdout).toBe(
      'Table: 3 notes, rows 1–2 shown\n| Name | status | rating |\n| --- | --- | --- |\n| Dune | Reading | 5 |\n| Piranesi | Finished | 4 |\nNext: --offset 2\n',
    );
    const lastPage = await penmoss(nb, ['base', 'query', 'Reading List', '--offset', '2']);
    expect(lastPage.stdout).toBe(
      'Table: 3 notes, row 3 shown\n| Name | status | rating |\n| --- | --- | --- |\n| Overstory | To Read | 3 |\n',
    );
    const page = await json(nb, ['base', 'query', 'Reading List', '--limit', '2']);
    expect(page).toMatchObject({ total: 3, next: 2 });
    expect((page['rows'] as { title: string }[]).map((row) => row.title)).toEqual([
      'Dune',
      'Piranesi',
    ]);
    const board = await json(nb, ['base', 'query', 'Reading List', '--view', 'By Status']);
    expect(board['view']).toMatchObject({ name: 'By Status', type: 'kanban' });
  });

  it('writes a base from YAML on stdin, and refuses what it can’t read', async () => {
    const nb = await books();
    const yaml = 'views:\n  - type: cards\n    name: Covers\n';
    const made = await json(nb, ['base', 'new', 'Shelf', '--yaml', '-'], yaml);
    expect(made['views']).toEqual([{ name: 'Covers', type: 'cards' }]);
    const bad = await penmoss(nb, ['base', 'set', 'Shelf', '--yaml', '-'], 'views: [');
    expect(bad.code).not.toBe(0);
    expect(bad.stderr).toContain('Can’t read this base');
    const usage = await penmoss(nb, ['base', 'set', 'Shelf']);
    expect(usage.code).toBe(2);
    const notJson = await penmoss(nb, ['base', 'set', 'Shelf', '--change', 'addView']);
    expect(notJson.code).toBe(2);
    const missing = await penmoss(nb, ['base', 'show', 'Nowhere']);
    expect(missing.code).toBe(4);
    expect(missing.stderr).toContain('No base titled “Nowhere”');
    const unknown = await penmoss(nb, ['base', 'drop', 'Shelf']);
    expect(unknown.code).toBe(2);
  });
});
