import { expect, test } from './fixtures';
import { body, collectErrors, holdForProof, newNote } from './support/app';

// PEN-364: editing a table: Enter to the cell below, rows and columns moved by their grips and
// the toolbar, column alignment, and column widths kept on this device.

const TAG = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test('PEN-364: Enter fills a column, grips drag rows and columns, and alignment is saved', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Tables ${TAG}`, 'Beds');
  const editor = body(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('| Bed | Crop |');
  await page.keyboard.press('Enter');
  // Enter goes down the column, adding a row from the last one; Shift+Enter breaks the line.
  for (const bed of ['North', 'South', 'Pots']) {
    await page.keyboard.type(bed);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Backspace');
  const table = editor.locator('.pm-table');
  const firstColumn = table.locator('tr td:first-child');
  await expect(firstColumn).toHaveText(['North', 'South', 'Pots', '']);
  await table.locator('tr').nth(1).locator('td').nth(1).click();
  await page.keyboard.type('Tomatoes');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Sungold');
  await expect(table.locator('tr').nth(1).locator('td').nth(1).locator('br')).toHaveCount(1);

  // Drag the third body row's grip above the first body row.
  const grips = table.locator('.pm-table-grip-row');
  await expect(grips).toHaveCount(4);
  const pots = (await grips.nth(2).boundingBox())!;
  const north = (await table.locator('tr').nth(1).boundingBox())!;
  await page.mouse.move(pots.x + pots.width / 2, pots.y + pots.height / 2);
  await page.mouse.down();
  await page.mouse.move(pots.x + pots.width / 2, north.y + 4, { steps: 6 });
  await expect(table.locator('.pm-table-drop')).toBeVisible();
  await holdForProof(page, 600);
  await page.mouse.up();
  await expect(firstColumn).toHaveText(['Pots', 'North', 'South', '']);
  // The header row never moves: it has no grip.
  await expect(table.locator('tr').first().locator('th').first()).toHaveText('Bed');

  // Drag the second column's grip to the front.
  const columnGrips = table.locator('.pm-table-grip-column');
  await expect(columnGrips).toHaveCount(2);
  const crop = (await columnGrips.nth(1).boundingBox())!;
  const bed = (await columnGrips.nth(0).boundingBox())!;
  await page.mouse.move(crop.x + crop.width / 2, crop.y + crop.height / 2);
  await page.mouse.down();
  await page.mouse.move(bed.x + 4, crop.y + crop.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(table.locator('tr').first().locator('th')).toHaveText(['Crop', 'Bed']);

  // Align the Crop column right from the toolbar: on, and saved as GFM.
  await table.locator('tr').nth(1).locator('td').first().click();
  await table.getByRole('button', { name: 'Align Right' }).click();
  await expect(table.getByRole('button', { name: 'Align Right' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(table.locator('tr').nth(1).locator('td').first()).toHaveCSS('text-align', 'right');
  // Move Row Down from the toolbar, then the markdown.
  // Bed is now the second column; Pots goes below North.
  await table.getByRole('button', { name: 'Move Row Down' }).click();
  await expect(table.locator('tr td:nth-child(2)')).toHaveText(['North', 'Pots', 'South', '']);
  await holdForProof(page, 600);
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  const markdown = page.getByTestId('note-markdown');
  await expect(markdown).toContainText('| Crop | Bed |');
  await expect(markdown).toContainText('| -: | - |');
  await expect(markdown).toContainText('| Tomatoes<br>Sungold | North |');
  expect(errors).toEqual([]);
});

test('PEN-364: a column dragged wider stays so after a reload, and a double-click resets it', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Widths ${TAG}`, 'Plan');
  const editor = body(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('| Task | Owner |');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Water');
  const table = editor.locator('.pm-table');
  const handle = table.locator('.pm-table-grip-resize').first();
  await expect(handle).toBeAttached();
  const header = table.locator('th').first();
  const before = (await header.boundingBox())!.width;
  const edge = (await handle.boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height - 4);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 120, edge.y + edge.height - 4, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await header.boundingBox())!.width).toBeGreaterThan(before + 80);
  const widened = (await header.boundingBox())!.width;
  await holdForProof(page, 600);

  // This device keeps it, never the note.
  await page.reload();
  await expect(table).toBeVisible();
  await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(widened, -1);
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(page.getByTestId('note-markdown')).toContainText('| Task | Owner |');
  await expect(page.getByTestId('note-markdown')).not.toContainText('width');
  await page.keyboard.press('ControlOrMeta+Shift+KeyM');

  // A double-click on the edge gives the column its own width again.
  await table.locator('td').first().click();
  await table.locator('.pm-table-grip-resize').first().dblclick();
  await expect.poll(async () => (await header.boundingBox())!.width).toBeLessThan(widened - 40);
  expect(errors).toEqual([]);
});

test('PEN-364: on a phone the table toolbar wraps, so every button stays on screen', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await newNote(page, `Phone ${TAG}`, 'Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('| Task | Owner |');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Water');
  // Made at the usual size (New Note is in the sidebar), then seen at a phone's width.
  await page.setViewportSize({ width: 375, height: 800 });
  await body(page).locator('td').first().click();
  const toolbar = body(page).locator('.pm-table-toolbar');
  await expect(toolbar).toBeVisible();
  const buttons = toolbar.getByRole('button');
  await expect(buttons).toHaveCount(14);
  for (const button of await buttons.all()) {
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  }
  await expect(toolbar.getByRole('button', { name: 'Delete Table' })).toBeInViewport();
  await holdForProof(page, 600);
  expect(errors).toEqual([]);
});
