import { expect, type Page, test } from './fixtures';
import { notebookAction } from './notebook-actions';
import { body, collectErrors, ULID } from './support/app';

const treeOf = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });
const item = (page: Page, name: string) =>
  treeOf(page).getByRole('treeitem', { name, exact: true });

async function newFolder(page: Page, name: string) {
  await (await notebookAction(page, 'New Folder')).click();
  const input = page.getByRole('textbox', { name: 'New folder name' });
  await expect(input).toBeFocused();
  await input.fill(name);
  await input.press('Enter');
  const row = item(page, name);
  await expect(row).toBeVisible();
  return row;
}

test.describe('auto-incrementing keys and cross-note auto-links', () => {
  test('folder counter, bare-key auto-links, manual conflict resolution, and opt-in migration', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.goto('/');

    // 1. Create top-level folders "Issues" and "ADRs", and configure Key Counter on "Issues".
    const adr = await newFolder(page, 'ADRs');
    const issues = await newFolder(page, 'Issues');
    await issues.click({ button: 'right' });
    await page.getByTestId('folder-menu-keys').click();
    await expect(page.getByTestId('folder-keys-dialog')).toBeVisible();
    await page.getByTestId('folder-key-prefix').fill('PEN');
    await expect(page.getByTestId('folder-keys-preview')).toContainText('PEN-1');
    await page.getByTestId('folder-keys-save').click();
    await expect(page.getByTestId('folder-keys-dialog')).toBeHidden();
    await expect(issues.getByTestId('folder-key-prefix')).toHaveText('PEN');

    // 2. Create two notes inside Issues -> PEN-1 and PEN-2.
    await issues.hover();
    await issues.getByTestId('folder-row-new').click();
    await page.getByTestId('folder-new-note').click();
    await expect(page).toHaveURL(ULID);
    await expect(page.getByTestId('note-key-chip')).toHaveText('PEN-1');
    await page.getByTestId('note-title').fill('Login flow');

    await issues.hover();
    await issues.getByTestId('folder-row-new').click();
    await page.getByTestId('folder-new-note').click();
    await expect(page).toHaveURL(ULID);
    await expect(page.getByTestId('note-key-chip')).toHaveText('PEN-2');
    await page.getByTestId('note-title').fill('Follow-up');

    // 3. Bare key mention PEN-1 auto-links in prose; plain click opens Login flow.
    const editor = body(page);
    await editor.click();
    await page.keyboard.type('Depends on PEN-1 for auth.');
    const autoLink = editor.locator('.pm-key-link[data-key="PEN-1"]');
    await expect(autoLink).toBeVisible();
    await autoLink.click();
    await expect(page.getByTestId('note-title')).toHaveValue('Login flow');
    await expect(page.getByTestId('note-key-chip')).toHaveText('PEN-1');

    // 4. Create a duplicate key via Metadata panel -> Always Manual Resolution banner + Reassign.
    await item(page, 'Follow-up').click();
    await expect(page.getByTestId('note-key-chip')).toHaveText('PEN-2');
    const infoTab = page.getByRole('tab', { name: 'Metadata' });
    if ((await infoTab.getAttribute('aria-selected')) !== 'true') await infoTab.click();
    await page.getByTestId('info-key-edit').click();
    await page.getByTestId('info-key-input').fill('PEN-1');
    await page.getByTestId('info-key-save').click();

    await expect(page.getByTestId('note-key-conflict')).toBeVisible();
    await expect(page.getByTestId('note-key-conflict')).toContainText('Duplicate key PEN-1');
    await expect(page.getByTestId('tree-key-conflicts')).toBeVisible();

    await page.getByTestId('note-key-conflict-reassign').click();
    await expect(page.getByTestId('note-key-chip')).toHaveText('PEN-3');
    await expect(page.getByTestId('note-key-conflict')).toBeHidden();
    await expect(page.getByTestId('tree-key-conflicts')).toBeHidden();

    // 5. Opt-in migration of legacy titled note in an unkeyed folder.
    await adr.hover();
    await adr.getByTestId('folder-row-new').click();
    await page.getByTestId('folder-new-note').click();
    await expect(page).toHaveURL(ULID);
    await page.getByTestId('note-title').fill('ADR-7: Adopt key field');

    await adr.click({ button: 'right' });
    await page.getByTestId('folder-menu-migrate-keys').click();
    await expect(page.getByTestId('migrate-keys-dialog')).toBeVisible();
    await expect(page.getByTestId('migrate-keys-summary')).toContainText('1 note');
    await expect(page.getByTestId('migrate-keys-list')).toContainText('ADR-7');
    await expect(page.getByTestId('migrate-keys-list')).toContainText('Adopt key field');
    await page.getByTestId('migrate-keys-apply').click();
    await expect(page.getByTestId('migrate-keys-dialog')).toBeHidden();
    await expect(page.getByTestId('note-key-chip')).toHaveText('ADR-7');
    await expect(page.getByTestId('note-title')).toHaveValue('Adopt key field');

    expect(errors).toEqual([]);
  });
});
