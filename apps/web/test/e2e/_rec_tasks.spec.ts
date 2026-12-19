// Temporary recording for the manual testing guide (not committed): Tasks across notes, PEN-214.
import { expect, seeded, test } from './fixtures';
import { caption, stepper } from './_rec';

test.use({
  viewport: { width: 1440, height: 900 },
  video: { mode: 'on', size: { width: 1440, height: 900 } },
  seed: {
    name: 'Personal',
    folders: ['Work'],
    notes: [
      {
        title: 'Sprint Plan',
        folder: 'Work',
        markdown:
          '# Launch\n\n- [ ] Ship relay links\n- [x] Update docs\n\n## Mobile\n\n1. ☐ ★ Verify Android\n2. ☑ Test the emulator\n',
      },
      { title: 'Errands', markdown: '# Saturday\n\n- [ ] Buy coffee\n- [ ] Post the parcel\n' },
    ],
  },
});

test('record: Tasks across notes', async ({ page, notebook }) => {
  test.setTimeout(420_000);
  seeded(notebook);
  const step = stepper(page, 'tasks', 'B');
  const rows = page.getByTestId('task-row');
  await page.goto('/');
  await caption(page, 'Tasks across notes (PEN-214) · Browser');
  await page.waitForTimeout(2000);

  await step('t1', 'Open Tasks from the sidebar', async () => {
    await page.getByTestId('open-tasks').click();
    await expect(page.getByTestId('tasks-page')).toBeVisible({ timeout: 30_000 });
  });
  await step('t2', 'Open tasks from both notes, each with its note and heading', async () => {
    await expect(page.getByTestId('tasks-groups')).toContainText('Ship relay links');
    await expect(page.getByTestId('tasks-groups')).toContainText('Buy coffee');
    await expect(page.getByTestId('tasks-groups')).toContainText('Sprint Plan');
    await expect(page.getByTestId('tasks-groups')).toContainText('Errands');
    await expect(page.getByTestId('tasks-groups')).toContainText('Launch');
  });
  await step('t3', 'The ☐ checkbox symbol is a task too', async () => {
    await expect(rows.filter({ hasText: 'Verify Android' })).toHaveCount(1);
  });
  await step('t4', 'Filter by status, by search text and by notebook', async () => {
    await page.getByTestId('tasks-status-completed').click();
    await expect(page.getByTestId('tasks-groups')).toContainText('Update docs');
    await expect(page.getByTestId('tasks-groups')).toContainText('Test the emulator');
    await page.waitForTimeout(1200);
    await page.getByTestId('tasks-status-open').click();
    await page.getByTestId('tasks-filter').fill('coffee');
    await expect(rows).toHaveCount(1);
    await page.waitForTimeout(1200);
    await page.getByTestId('tasks-filter').fill('');
    const nb = page.getByTestId('tasks-notebook');
    if (await nb.count()) {
      await nb.selectOption({ label: 'Personal' });
      await expect(rows.first()).toBeVisible();
    }
  });
  await step('t5', 'Tick a task in the view, then see it ticked in its note', async () => {
    await rows.filter({ hasText: 'Buy coffee' }).getByTestId('task-checkbox').click();
    await expect(rows.filter({ hasText: 'Buy coffee' })).toHaveCount(0);
    await page.waitForTimeout(1000);
    await page.getByTestId('tasks-status-completed').click();
    await rows.filter({ hasText: 'Buy coffee' }).getByTestId('task-link').click();
    const item = page.locator('li[data-checked="true"]', { hasText: 'Buy coffee' });
    await expect(item).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1200);
    // And back: untick it in the note, and the view shows it open again.
    await item.locator('input[type="checkbox"], label').first().click();
    await expect(page.locator('li[data-checked="false"]', { hasText: 'Buy coffee' })).toBeVisible();
    await page.getByTestId('open-tasks').click();
    await page.getByTestId('tasks-status-open').click();
    await expect(rows.filter({ hasText: 'Buy coffee' })).toHaveCount(1);
  });
  await step('t6', 'Click a task: its note opens with that task highlighted', async () => {
    await rows.filter({ hasText: 'Verify Android' }).getByTestId('task-link').click();
    await expect(page).toHaveURL(/\?task=\d+$/);
    await expect(page.locator('.pm-heading-target')).toBeVisible({ timeout: 10_000 });
  }, 2200);
  await step('t7', 'Hide the Tasks shortcut in Settings, then bring it back', async () => {
    await page.goto('/settings/sidebar');
    const sw = page.getByRole('switch', { name: 'Tasks' });
    await expect(sw).toBeVisible({ timeout: 15_000 });
    await sw.click();
    await expect(sw).not.toBeChecked();
    await page.waitForTimeout(1000);
    await page.goto('/');
    await expect(page.getByTestId('sidebar-shortcuts')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('open-tasks')).toHaveCount(0);
    await page.waitForTimeout(1500);
    await page.goto('/settings/sidebar');
    await sw.click();
    await expect(sw).toBeChecked();
    await page.goto('/');
    await expect(page.getByTestId('open-tasks')).toBeVisible({ timeout: 15_000 });
  });
  await step('t8', 'Search task-todo: also finds ☐ symbols', async () => {
    await page.getByTestId('open-search').click();
    const box = page.getByTestId('search').getByRole('combobox', { name: 'Search notes' });
    await box.fill('task-todo:Verify');
    await expect(
      page.getByTestId('search').getByRole('listbox', { name: 'Search results' }).getByRole('option'),
    ).toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByTestId('search')).toContainText('Sprint Plan');
  }, 2200);
  await caption(page, 'End of Tasks · Browser');
  await page.waitForTimeout(1500);
});
