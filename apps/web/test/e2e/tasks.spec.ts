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

/** `2026-12-24` some days from today, in the notebook's time zone (the browser's own here). */
const inDays = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};

test.describe('due dates (PEN-434)', () => {
  test.use({
    seed: {
      notes: [
        {
          title: 'Garden',
          markdown: [
            `- [ ] Order seeds 📅 ${inDays(0)}`,
            `- [ ] Renew the [[Allotment]] lease 📅 ${inDays(-3)}`,
            '- [ ] Mend the gate',
            `- [x] Dig the beds 📅 ${inDays(-9)}`,
          ].join('\n'),
        },
        { title: 'Allotment', markdown: `- [ ] Pay the rent [due:: ${inDays(20)}]` },
      ],
    },
  });

  for (const width of [1280, 390]) {
    test(`the Tasks page sorts by due date and sets, changes and removes one at ${width} px`, async ({
      page,
      notebook,
    }) => {
      test.setTimeout(120_000);
      const errors = collectErrors(page);
      seeded(notebook);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/tasks');
      const rows = page.getByTestId('task-row');
      await expect(rows).toHaveCount(4, { timeout: 60_000 });
      const row = (words: string) => rows.filter({ hasText: words });
      const headings = page.locator('.tasks-group-name');
      const picker = page.getByTestId('due-picker');

      // The date is beside the words, not in them.
      await expect(row('Order seeds').getByTestId('task-link')).toHaveText('Order seeds');
      await expect(row('Order seeds').getByTestId('task-due')).toHaveText('Today');

      await page.getByTestId('tasks-sort').selectOption('due');
      await expect(headings).toHaveText(['Overdue', 'Today', 'Later', 'No Due Date']);
      await expect(row('Pay the rent').getByTestId('task-note')).toHaveText('Allotment');

      // Set one from its row: it moves under its heading, with the focus.
      await row('Mend the gate').getByTestId('task-due').click();
      await expect(picker).toBeVisible();
      await picker.getByRole('button', { name: /^Tomorrow/ }).click();
      await expect(headings).toHaveText(['Overdue', 'Today', 'Tomorrow', 'Later']);
      await expect(row('Mend the gate').getByTestId('task-due')).toBeFocused();
      await expect(page.getByTestId('tasks-due-toast')).toContainText(
        '“Mend the gate” is due tomorrow.',
      );

      // Undo takes it away again.
      await page.getByTestId('tasks-undo').click();
      await expect(headings).toHaveText(['Overdue', 'Today', 'Later', 'No Due Date']);
      await expect(row('Mend the gate').getByTestId('task-due')).toBeFocused();

      // Removed by the keyboard alone, from a task with a link in it.
      await row('Renew the').getByTestId('task-due').press('Enter');
      await picker.getByRole('button', { name: 'Remove Date' }).press('Enter');
      await expect(headings).toHaveText(['Today', 'Later', 'No Due Date']);
      await expect(page.getByTestId('tasks-due-toast')).toContainText('has no due date.');

      // A done task is Earlier, never Overdue.
      await page.getByTestId('tasks-status-all').click();
      await expect(headings).toHaveText(['Earlier', 'Today', 'Later', 'No Due Date']);

      // This device keeps the sort.
      await page.reload();
      await expect(page.getByTestId('tasks-sort')).toHaveValue('due', { timeout: 60_000 });
      await expect(headings).toHaveText(['Today', 'Later', 'No Due Date']);

      // The page never scrolls sideways.
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      expect(errors).toEqual([]);
    });
  }

  test('a task with a link in it is ticked from the page', async ({ page, notebook }) => {
    seeded(notebook);
    await page.goto('/tasks');
    const rows = page.getByTestId('task-row');
    await expect(rows).toHaveCount(4, { timeout: 60_000 });
    await rows.filter({ hasText: 'Renew the' }).getByTestId('task-checkbox').click();
    await expect(rows).toHaveCount(3);
  });

  test('a note shows its tasks’ dates, and changes one from its chip and the slash menu', async ({
    page,
    notebook,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    seeded(notebook);
    await page.goto('/tasks');
    await page
      .getByTestId('task-row')
      .filter({ hasText: 'Mend the gate' })
      .getByTestId('task-link')
      .click();
    const chips = page.locator('.pm-due');
    await expect(chips).toHaveCount(3, { timeout: 30_000 });
    await expect(chips.nth(0)).toHaveAttribute('data-due', 'today');
    await expect(chips.nth(1)).toHaveAttribute('data-due', 'late');
    await expect(chips.nth(2)).not.toHaveAttribute('data-due');

    const picker = page.getByTestId('due-picker');
    await chips.nth(1).click();
    await picker.getByRole('button', { name: /^Next Week/ }).click();
    await expect(chips.nth(1)).not.toHaveAttribute('data-due');

    await page.getByText('Mend the gate', { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' /due');
    await page.keyboard.press('Enter');
    await expect(picker).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(chips).toHaveCount(4);
    await expect(chips.nth(2)).toHaveText(`📅 ${inDays(0)}`);
    // The caret is in the line still.
    await page.keyboard.press('ControlOrMeta+Shift+D');
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    expect(errors).toEqual([]);
  });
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
