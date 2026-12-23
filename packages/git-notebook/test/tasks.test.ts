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

  it('lists tasks by due date, those due by a day, and sets and removes a date (PEN-434)', async () => {
    const nb = testNotebook();
    const device = await nb.open('A', { create: true });
    const garden = device.ops.createNote({
      title: 'Garden',
      folderId: null,
      markdown:
        '- [ ] Clear the shed\n- [ ] Renew the lease 📅 2026-12-21\n- [x] Mow 📅 2026-12-01\n- [ ] Try `📅 2026-12-01`',
    });
    const house = device.ops.createNote({
      title: 'House',
      folderId: null,
      markdown: '- [ ] Call the plumber [due:: 2026-12-20]\n- [ ] Service the boiler 📅 2027-01-04',
    });
    const local = new LocalNotebook(device.ops);
    const listed = (input: Parameters<LocalNotebook['listTasks']>[0]) =>
      local.listTasks(input).tasks.map((task) => [task.text, task.due]);

    expect(listed({ sort: 'due' })).toEqual([
      ['Call the plumber [due:: 2026-12-20]', '2026-12-20'],
      ['Renew the lease 📅 2026-12-21', '2026-12-21'],
      ['Service the boiler 📅 2027-01-04', '2027-01-04'],
      ['Clear the shed', undefined],
      ['Try 📅 2026-12-01', undefined],
    ]);
    // A cut list keeps the soonest.
    expect(local.listTasks({ sort: 'due', limit: 1 })).toMatchObject({ total: 5, truncated: true });
    expect(listed({ sort: 'due', dueBy: '2026-12-21', limit: 9 })).toHaveLength(2);
    expect(() => local.listTasks({ dueBy: 'friday' })).toThrow('YYYY-MM-DD');

    expect(
      local.setTaskDue(house, {
        index: 1,
        due: '2026-12-24',
        expectedText: 'Service the boiler 📅 2027-01-04',
      }),
    ).toMatchObject({
      changed: true,
      previous: '2027-01-04',
      text: 'Service the boiler 📅 2026-12-24',
    });
    local.setTaskDue(garden, { index: 0, due: '2026-12-25' });
    local.setTaskDue(garden, { index: 1, due: null });
    expect(() => local.setTaskDue(garden, { index: 9, due: null })).toThrow('No matching task');
    expect(() => local.setTaskDue(garden, { index: 0, due: '2026-02-30' })).toThrow('YYYY-MM-DD');

    await device.engine.sync();
    expect(nb.rendered().get('Garden.md')).toContain(
      '- [ ] Clear the shed 📅 2026-12-25\n- [ ] Renew the lease\n- [x] Mow 📅 2026-12-01',
    );
  });
});
