import { describe, expect, it } from 'vitest';
import { LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

describe('tasks in a git notebook (PEN-214)', () => {
  it('lists open, completed and filtered tasks across folders and toggles them in place', async () => {
    const nb = testNotebook();
    const device = await nb.open('A', { create: true });
    const work = device.ops.createFolder({ name: 'Work', parentId: null });
    const n1 = device.ops.createNote({
      title: 'Launch',
      folderId: work,
      markdown: '# Checklist\n\n- [ ] Ship relay\n- [x] Update tests\n\n1. ☐ ★ Verify Android',
    });
    device.ops.createNote({
      title: 'Home',
      folderId: null,
      markdown: '- [ ] Buy coffee',
    });

    const local = new LocalNotebook(device.ops);

    const open = local.listTasks();
    expect(open.total).toBe(3);
    expect(open.tasks.map((t) => [t.noteTitle, t.index, t.text, t.checked])).toEqual(
      expect.arrayContaining([
        ['Home', 0, 'Buy coffee', false],
        ['Launch', 0, 'Ship relay', false],
        ['Launch', 2, '★ Verify Android', false],
      ]),
    );

    const onlyWork = local.listTasks({ folderId: work, status: 'all' });
    expect(onlyWork.tasks.map((t) => [t.index, t.checked, t.text])).toEqual([
      [0, false, 'Ship relay'],
      [1, true, 'Update tests'],
      [2, false, '★ Verify Android'],
    ]);

    const toggled = local.toggleTask(n1, { index: 2, expectedText: '★ Verify Android' });
    expect(toggled.toggled).toBe(true);
    expect(toggled.checked).toBe(true);

    const after = local.listTasks({ folderId: work, status: 'open' });
    expect(after.tasks.map((t) => t.text)).toEqual(['Ship relay']);

    // Verify synced markdown reflects the ticked checkbox symbol cleanly.
    await device.engine.sync();
    const md = nb.rendered().get('Work/Launch.md') ?? '';
    expect(md).toContain('☑ ★ Verify Android');
    expect(md).toContain('- [ ] Ship relay');
  });
});
