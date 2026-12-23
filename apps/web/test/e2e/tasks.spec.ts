/**
 * Tasks across notes (PEN-214): dedicated /tasks view listing open & completed GFM checklist
 * items and stacked checkbox line symbols, with inline conflict-safe Yjs toggling, status/search
 * filters, and jump-to-task highlighting.
 */
import { expect, seeded, test } from './fixtures';
import { collectErrors } from './support/app';

test.use({
  seed: {
    folders: ['Work'],
    notes: [
      {
        title: 'Sprint Plan',
        folder: 'Work',
        markdown: '# Launch\n\n- [ ] Ship relay links\n- [x] Update docs\n\n1. ☐ ★ Verify Android',
      },
      {
        title: 'Errands',
        markdown: '- [ ] Buy coffee',
      },
    ],
  },
});

test('Tasks view lists open tasks, toggles inline, filters by status/query, and jumps to the task (PEN-214)', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  seeded(notebook);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByTestId('open-tasks').click();
  await expect(page.getByTestId('tasks-page')).toBeVisible({ timeout: 30_000 });

  // Open tasks show across both notes, including stacked checkbox symbol (☐).
  await expect(page.getByTestId('task-row')).toHaveCount(3);
  await expect(page.getByTestId('tasks-count')).toHaveText('3 Open');
  await expect(page.getByTestId('tasks-groups')).toContainText('Ship relay links');
  await expect(page.getByTestId('tasks-groups')).toContainText('★ Verify Android');
  await expect(page.getByTestId('tasks-groups')).toContainText('Buy coffee');

  // Toggle "Ship relay links" inline -> disappears from Open, appears in Completed.
  const relayRow = page.getByTestId('task-row').filter({ hasText: 'Ship relay links' });
  await relayRow.getByTestId('task-checkbox').click();
  await expect(page.getByTestId('tasks-count')).toHaveText('2 Open');
  await expect(page.getByTestId('task-row')).toHaveCount(2);

  // A tick made by mistake is taken back from its toast; the second one stays.
  await expect(page.getByTestId('tasks-ticked-toast')).toContainText(
    'Completed “Ship relay links”',
  );
  await page.getByTestId('tasks-undo').click();
  await expect(page.getByTestId('tasks-count')).toHaveText('3 Open');
  await expect(page.getByTestId('tasks-ticked-toast')).toHaveCount(0);
  await relayRow.getByTestId('task-checkbox').click();
  await expect(page.getByTestId('tasks-count')).toHaveText('2 Open');

  await page.getByTestId('tasks-status-completed').click();
  await expect(page.getByTestId('tasks-count')).toHaveText('2 Completed');
  await expect(page.getByTestId('tasks-groups')).toContainText('Ship relay links');
  await expect(page.getByTestId('tasks-groups')).toContainText('Update docs');

  // Search filters tasks live across text and note titles.
  await page.getByTestId('tasks-status-open').click();
  await page.getByTestId('tasks-filter').fill('Android');
  await expect(page.getByTestId('task-row')).toHaveCount(1);
  await expect(page.getByTestId('task-row')).toContainText('★ Verify Android');

  // Clicking the task opens the note and highlights the target task line.
  await page.getByTestId('task-row').getByTestId('task-link').click();
  await expect(page).toHaveURL(/\/notes\/.*\?task=2$/);
  await expect(page.locator('.pm-heading-target')).toBeVisible({ timeout: 10_000 });
  expect(errors).toEqual([]);
});

test.describe('a notebook with hundreds of tasks', () => {
  const NOTES = 250;
  test.use({
    seed: {
      notes: Array.from({ length: NOTES }, (_, i) => ({
        title: `List ${String(i).padStart(3, '0')}`,
        markdown: `- [ ] Task ${i}`,
      })),
    },
  });

  test('Tasks draws the first notes, then the rest as it is scrolled', async ({
    page,
    notebook,
  }) => {
    seeded(notebook);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.getByTestId('open-tasks').click();
    // The count is of all of them.
    await expect(page.getByTestId('tasks-count')).toHaveText(`${NOTES} Open`, { timeout: 60_000 });
    const groups = page.getByTestId('tasks-group');
    expect(await groups.count()).toBeLessThan(NOTES);
    const last = await groups.last().getAttribute('data-note-id');
    await expect(async () => {
      await page
        .getByTestId('tasks-scroll')
        .evaluate((element) => element.scrollTo(0, element.scrollHeight));
      await expect(groups).toHaveCount(NOTES, { timeout: 500 });
    }).toPass({ timeout: 20_000 });
    expect(await groups.last().getAttribute('data-note-id')).not.toBe(last);
    // A filter starts from the top again, over every note.
    await page.getByTestId('tasks-filter').fill('Task 249');
    await expect(groups).toHaveCount(1);
  });
});
