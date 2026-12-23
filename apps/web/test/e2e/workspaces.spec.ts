import { expect, test, type Locator, type Page } from './fixtures';

// PEN-374: saved workspaces. Save Workspace… keeps the window's panes and tabs under a name;
// Workspaces… lists them and opens one in place of the window's, with Undo; a name kept already
// asks first, then is replaced; Rename in place; Delete asks first.

const RUN = `${Date.now().toString(36)}${100 + Math.floor(Math.random() * 900)}`;
const ALPHA = `Alpha ${RUN}`;
const BETA = `Beta ${RUN}`;
const GAMMA = `Gamma ${RUN}`;

test.use({
  seed: {
    name: 'Notes',
    notes: [
      { title: ALPHA, markdown: 'The first note.' },
      { title: BETA, markdown: 'The second note.' },
      { title: GAMMA, markdown: 'The third note.' },
    ],
  },
});

const panes = (page: Page) => page.getByTestId('note-pane');
const focused = (page: Page) => page.locator('[data-testid="note-pane"][data-focused]');
const row = (page: Page, title: string) =>
  page.getByTestId('note-list').getByRole('link', { name: title, exact: true });
const dialog = (page: Page) => page.getByTestId('workspaces-dialog');

async function shows(where: Locator, title: string): Promise<void> {
  await expect(where.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(where.getByTestId('note-title')).toHaveValue(title);
}

async function palette(page: Page, title: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const box = page.getByRole('dialog', { name: 'Command Palette' });
  await box.getByRole('combobox').fill(title);
  await expect(box.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

test('workspaces: save, open with Undo, replace, rename, delete', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1400, height: 860 });
  await page.goto('/');
  await expect(row(page, ALPHA)).toBeVisible({ timeout: 40_000 });

  // Alpha on the left, Beta on the right.
  await row(page, ALPHA).click();
  await shows(focused(page), ALPHA);
  await palette(page, 'Split Right');
  await expect(panes(page)).toHaveCount(2);
  await row(page, BETA).click();
  await shows(panes(page).nth(1), BETA);

  // Save Workspace… starts on the name; nothing is kept yet.
  await palette(page, 'Save Workspace');
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByTestId('workspaces-empty')).toHaveText('No Saved Workspaces');
  await expect(dialog(page).getByTestId('workspace-name')).toBeFocused();
  await expect(dialog(page).getByTestId('workspace-save')).toBeDisabled();
  await page.keyboard.type('Two Up');
  await page.keyboard.press('Enter');
  const rows = dialog(page).getByTestId('workspace-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Two Up');
  await expect(rows.first()).toContainText('2 panes · 2 tabs');
  await expect(dialog(page).getByTestId('workspace-name')).toHaveValue('');
  await dialog(page).getByTestId('workspaces-done').click();
  await expect(dialog(page)).toBeHidden();

  // Somewhere else: one pane, Gamma.
  await palette(page, 'Close Pane');
  await expect(panes(page)).toHaveCount(1);
  await row(page, GAMMA).click();
  await shows(focused(page), GAMMA);

  // Workspaces… opens it in place of the window's, with Undo.
  await palette(page, 'Workspaces');
  await expect(dialog(page).getByTestId('workspace-open').first()).toBeFocused();
  await dialog(page).getByTestId('workspace-open').first().click();
  await expect(dialog(page)).toBeHidden();
  await expect(panes(page)).toHaveCount(2);
  await shows(panes(page).nth(0), ALPHA);
  await shows(panes(page).nth(1), BETA);
  const toast = page.getByTestId('workspace-opened-toast');
  await expect(toast).toContainText('Opened “Two Up”.');
  await toast.getByTestId('workspace-undo').click();
  await expect(toast).toBeHidden();
  await expect(panes(page)).toHaveCount(1);
  await shows(focused(page), GAMMA);

  // Undo took that toast away under the pointer: the next one still goes by itself.
  await palette(page, 'Workspaces');
  await dialog(page).getByTestId('workspace-open').first().click();
  await expect(toast).toBeVisible();
  await page.mouse.move(5, 5);
  await expect(toast).toBeHidden({ timeout: 15_000 });
  await palette(page, 'Close Pane');
  await expect(panes(page)).toHaveCount(1);
  await row(page, GAMMA).click();
  await shows(focused(page), GAMMA);

  // A name already kept asks first, in a dialog of its own: Cancel keeps it, Replace replaces it.
  await palette(page, 'Save Workspace');
  await page.keyboard.type('two up');
  await expect(dialog(page).getByTestId('workspace-save')).toHaveText('Save Workspace');
  await page.keyboard.press('Enter');
  const replaceAsk = page.getByTestId('workspace-replace-ask');
  await expect(replaceAsk.getByRole('heading')).toHaveText('Replace “Two Up”?');
  await page.keyboard.press('Escape');
  await expect(replaceAsk).toBeHidden();
  await expect(dialog(page)).toBeVisible();
  await expect(rows.first()).toContainText('2 panes');
  await dialog(page).getByTestId('workspace-save').click();
  await replaceAsk.getByTestId('workspace-replace-confirm').click();
  await expect(replaceAsk).toBeHidden();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('two up');
  await expect(rows.first()).toContainText('1 pane · 1 tab');

  // Rename in place; another workspace's name is refused.
  await dialog(page).getByTestId('workspace-name').fill('Solo');
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(2);
  await rows.nth(1).getByTestId('workspace-rename').click();
  const field = dialog(page).getByTestId('workspace-rename-field');
  await expect(field).toBeFocused();
  await field.fill('solo');
  await expect(dialog(page).getByTestId('workspace-rename-save')).toBeDisabled();
  await expect(dialog(page).getByRole('alert')).toContainText('already a workspace called');
  await field.fill('Writing');
  await page.keyboard.press('Enter');
  await expect(rows.nth(1)).toContainText('Writing');

  // Delete asks first.
  await rows.nth(0).getByTestId('workspace-delete').click();
  const ask = dialog(page).getByTestId('workspace-delete-ask');
  await expect(ask).toContainText('Delete “Solo”?');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(rows).toHaveCount(2);
  await rows.nth(0).getByTestId('workspace-delete').click();
  await dialog(page).getByTestId('workspace-delete-confirm').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Writing');

  // Kept on this device: still there after a reload.
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await page.reload();
  await expect(row(page, ALPHA)).toBeVisible({ timeout: 40_000 });
  await palette(page, 'Workspaces');
  await expect(dialog(page).getByTestId('workspace-row')).toHaveCount(1);
  await expect(dialog(page).getByTestId('workspace-row').first()).toContainText('Writing');

  expect(errors).toEqual([]);
});
