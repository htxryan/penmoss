// Temporary recording for the manual testing guide (not committed): Tasks across notes on the Mac.
import { expect, test } from '@playwright/test';
import { go, removeDataDirs } from './support';
import { closeTerminal, start, terminal } from './_rec_mac';

test.afterAll(() => removeDataDirs());

test('record: Tasks across notes', async ({}, testInfo) => {
  test.setTimeout(600_000);
  const s = await start('tasks', 'Tasks across notes (PEN-214)', testInfo);
  const { page, step } = s;
  const rows = page.getByTestId('task-row');
  await step('t1', 'Open Tasks from the sidebar', async () => {
    await page.getByTestId('open-tasks').click();
    await expect(page.getByTestId('tasks-page')).toBeVisible({ timeout: 30_000 });
  });
  await step('t2', 'Open tasks from several notes, each with its note and heading', async () => {
    for (const t of ['Ship relay links', 'Buy coffee', 'Sprint Plan', 'Errands', 'Launch'])
      await expect(page.getByTestId('tasks-groups')).toContainText(t);
  });
  await step('t3', 'The ☐ checkbox symbol is a task too', async () => {
    await expect(rows.filter({ hasText: 'Verify Android' })).toHaveCount(1);
  });
  await step('t4', 'Filter by status, by search text and by notebook', async () => {
    await page.getByTestId('tasks-status-completed').click();
    await expect(page.getByTestId('tasks-groups')).toContainText('Update docs');
    await page.waitForTimeout(1200);
    await page.getByTestId('tasks-status-open').click();
    await page.getByTestId('tasks-filter').fill('coffee');
    await expect(rows).toHaveCount(1);
    await page.waitForTimeout(1200);
    await page.getByTestId('tasks-filter').fill('');
    const nb = page.getByTestId('tasks-notebook');
    if (await nb.count()) await nb.selectOption({ label: 'Personal' });
    await expect(rows.first()).toBeVisible();
  });
  await step('t5', 'Tick a task in the view, then untick it in its note', async () => {
    await rows.filter({ hasText: 'Buy coffee' }).getByTestId('task-checkbox').click();
    await expect(rows.filter({ hasText: 'Buy coffee' })).toHaveCount(0);
    await page.getByTestId('tasks-status-completed').click();
    await rows.filter({ hasText: 'Buy coffee' }).getByTestId('task-link').click();
    const item = page.locator('li[data-checked="true"]', { hasText: 'Buy coffee' });
    await expect(item).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1200);
    await item.locator('input[type="checkbox"], label').first().click();
    await expect(page.locator('li[data-checked="false"]', { hasText: 'Buy coffee' })).toBeVisible();
    await page.getByTestId('open-tasks').click();
    await page.getByTestId('tasks-status-open').click();
    await expect(rows.filter({ hasText: 'Buy coffee' })).toHaveCount(1);
  });
  await step('t6', 'Click a task: its note opens with that task highlighted', async () => {
    await rows.filter({ hasText: 'Verify Android' }).getByTestId('task-link').click();
    await expect(page.locator('.pm-heading-target')).toBeVisible({ timeout: 10_000 });
  }, 2200);
  await step('t7', 'Hide the Tasks shortcut in Settings, then bring it back', async () => {
    await go(page, '/settings/sidebar');
    const sw = page.getByRole('switch', { name: 'Tasks' });
    await sw.click();
    await expect(sw).not.toBeChecked();
    await page.waitForTimeout(1000);
    await go(page, '/');
    await expect(page.getByTestId('open-tasks')).toHaveCount(0);
    await page.waitForTimeout(1500);
    await go(page, '/settings/sidebar');
    await page.getByRole('switch', { name: 'Tasks' }).click();
    await go(page, '/');
    await expect(page.getByTestId('open-tasks')).toBeVisible({ timeout: 15_000 });
  });
  await step('t8', 'Search task-todo: also finds ☐ symbols', async () => {
    await page.getByTestId('open-search').click();
    await page.getByTestId('search').getByRole('combobox', { name: 'Search notes' }).fill('task-todo:Verify');
    await expect(page.getByTestId('search')).toContainText('Sprint Plan', { timeout: 15_000 });
    await page.keyboard.press('Escape');
  }, 2000);
  await step('t9', 'Terminal: penmoss tasks ls', async () => {
    await terminal(s, ['tasks', 'ls'], /Ship relay links/);
  }, 3500);
  await closeTerminal(page);
  await s.stop();
});
