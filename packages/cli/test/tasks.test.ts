import { describe, expect, it } from 'vitest';
import type { Io } from '../src/io';
import { run } from '../src/main';
import { memoryNotebook, memoryNotebooks, type MemoryNotebook } from './support/memory-notebooks';

async function penmoss(nb: MemoryNotebook, argv: string[]) {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    env: {},
    stdin: { isTTY: false, read: () => Promise.resolve('') },
    stdout: { isTTY: false, write: (text) => void (stdout += text) },
    stderr: { write: (text) => void (stderr += text) },
    openUrl: () => Promise.resolve(true),
    notebooks: memoryNotebooks([nb]).notebooks,
  };
  const code = await run(argv, io);
  return { code, stdout, stderr };
}

describe('penmoss tasks (PEN-214)', () => {
  it('lists open tasks, filters by status/query, and toggles a task in place', async () => {
    const nb = await memoryNotebook('notes');
    const created = nb.notebook.create({
      title: 'Sprint',
      markdown: '- [ ] Ship tasks\n- [x] Old item\n1. ☐ Call bank',
    });
    await nb.engine.sync();
    nb.tick();

    const open = await penmoss(nb, ['tasks', '--json']);
    expect(open.code).toBe(0);
    const parsedOpen = JSON.parse(open.stdout) as {
      tasks: Array<{ noteId: string; index: number; text: string; checked: boolean }>;
      total: number;
    };
    expect(parsedOpen.total).toBe(2);
    expect(parsedOpen.tasks.map((t) => [t.index, t.text])).toEqual([
      [0, 'Ship tasks'],
      [2, 'Call bank'],
    ]);

    const toggled = await penmoss(nb, [
      'tasks',
      'toggle',
      created.reply.id,
      '0',
      '--checked',
      '--json',
    ]);
    expect(toggled.code).toBe(0);
    const parsedToggle = JSON.parse(toggled.stdout) as { toggled: boolean; checked: boolean };
    expect(parsedToggle.toggled).toBe(true);
    expect(parsedToggle.checked).toBe(true);

    const remaining = await penmoss(nb, ['tasks', '--query', 'bank']);
    expect(remaining.code).toBe(0);
    expect(remaining.stdout).toContain('[ ] Call bank');
    expect(remaining.stdout).not.toContain('Ship tasks');
  });
});
