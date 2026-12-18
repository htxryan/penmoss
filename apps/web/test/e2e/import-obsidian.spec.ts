/**
 * File → Import Obsidian Vault… (PEN-208 T5, A1759): core's fixture vault chosen in the folder
 * picker, what it found, the import, its bases (PEN-273) and what stayed behind and why, the
 * folder in the sidebar, a note with its properties, picture and link, the base with its paths
 * made the notebook's and its Map view kept, their files in git, and a second run that finds
 * nothing new.
 */
import { join } from 'node:path';
import { expect, type Page, seeded, test } from './fixtures';
import { collectErrors, holdForProof, setPlugin } from './support/app';
import { remoteFiles, remoteMarkdown } from './support/remote';
import { syncNow } from './support/sync';

const VAULT = join(import.meta.dirname, '../../../../packages/core/test/fixtures/obsidian-vault');

async function runCommand(page: Page, title: string) {
  // The app is up: its sidebar's tree is drawn.
  await expect(page.getByRole('tree').first()).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox').fill(title);
  await expect(palette.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

async function chooseVault(page: Page) {
  await runCommand(page, 'Import Obsidian Vault…');
  const dialog = page.getByTestId('import-obsidian');
  await expect(dialog.getByRole('heading')).toHaveText('Import an Obsidian Vault');
  await expect(dialog.getByTestId('import-obsidian-choose')).toHaveText('Choose Vault…');
  await dialog.getByTestId('import-obsidian-folder').setInputFiles(VAULT);
  return dialog;
}

test('import obsidian vault: found, imported, left out listed, shown, and only new notes again', async ({
  page,
  host,
  notebook,
}) => {
  test.setTimeout(120_000);
  // Plot is a map: its tiles stay offline here.
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
  const errors = collectErrors(page, /tiles\.openfreemap\.org|net::ERR_FAILED|WebGL/);
  const { remote } = seeded(notebook);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Plot is drawn by Maps, off until it's turned on (A1953).
  await setPlugin(page, 'app.penmoss.maps', true);
  await page.goto('/');

  const dialog = await chooseVault(page);
  await expect(dialog.getByRole('heading')).toHaveText('Import “obsidian-vault”?');
  await expect(dialog.getByTestId('import-obsidian-found')).toContainText(
    /^Found 6 notes in 2 folders, 1 base, and \d+ pictures and files\.$/,
  );
  await expect(dialog).toContainText('The notes go in a folder named “obsidian-vault”.');
  await dialog.getByTestId('import-obsidian-confirm').click();

  await expect(dialog.getByRole('heading')).toHaveText('Imported 6 Notes and 1 Base', {
    timeout: 30_000,
  });
  await expect(dialog.getByTestId('import-obsidian-result')).toHaveText(
    /^They’re in “obsidian-vault”, in .+, with 2 pictures and files\.$/,
  );
  await expect(dialog).toContainText('1 link points at notes that weren’t in the vault');
  await expect(dialog.getByTestId('import-obsidian-bases')).toHaveText(
    'BasesSeeds: Seeds, Seeds 2, Plot',
  );
  const leftOut = dialog.getByTestId('import-obsidian-left-out');
  await leftOut.getByText(/^Left Out \(\d+\)$/).click();
  await expect(leftOut).toContainText('Beds.canvas: a canvas');
  await expect(leftOut).not.toContainText('Seeds.base');
  await expect(leftOut).toContainText('Unused.png: no note shows or links it');
  await expect(leftOut).toContainText('Home.md: “id” is one of Penmoss’s own fields');
  await holdForProof(page, 1500);

  // Show Folder: the vault's folder open in the sidebar.
  await dialog.getByTestId('import-obsidian-show').click();
  await expect(dialog).toBeHidden();
  const tree = page.getByRole('tree').first();
  await expect(tree.getByRole('treeitem', { name: 'obsidian-vault', exact: true })).toBeVisible();
  await tree.getByRole('treeitem', { name: 'Home', exact: true }).click();

  // The note: its properties, picture and links.
  const info = page.getByRole('complementary', { name: 'Metadata' });
  await expect(
    info.locator('[data-testid="property"][data-property="status"] [data-testid="property-value"]'),
  ).toHaveValue('reading');
  await expect(
    info.locator('[data-testid="property"][data-property="rating"] [data-testid="property-value"]'),
  ).toHaveValue('4.5');
  const body = page.locator('.ProseMirror').first();
  await expect(body.getByRole('img', { name: 'a tree' })).toBeVisible();
  await expect(body.getByText('The Overstory', { exact: false }).first()).toBeVisible();
  await holdForProof(page, 1500);

  const homeId = await page.evaluate(() => location.pathname.split('/').pop() ?? '');

  // The base: its folder filter now the notebook's, so it finds the book; Plot drawn by Maps.
  await tree.getByRole('treeitem', { name: 'Seeds', exact: true }).click();
  await expect(page.getByTestId('base-view-tab')).toHaveText(['Seeds', 'Seeds 2', 'Plot']);
  await expect(page.getByTestId('base-row')).toHaveCount(1);
  await expect(page.getByTestId('base-row').first()).toContainText('The Overstory');
  await holdForProof(page, 1500);
  await page.getByTestId('base-view-tab').nth(2).click();
  await expect(page.getByTestId('base-layout-frame')).toBeVisible();

  // In git: the vault's folder, its notes, and the files they show.
  await syncNow(page);
  await expect
    .poll(() => remoteFiles(host, remote).filter((path) => path.includes('obsidian-vault/')), {
      timeout: 40_000,
    })
    .toHaveLength(7);
  expect(remoteFiles(host, remote)).toContain('obsidian-vault/Seeds.base');
  const files = remoteFiles(host, remote);
  expect(files.filter((path) => /attachments\/[0-9a-f]{64}\.(png|pdf)$/.test(path))).toHaveLength(
    2,
  );
  expect(remoteMarkdown(host, remote, homeId)).toMatch(/\nstatus: reading\nrating: 4\.5\n/);

  // Again: nothing new.
  const again = await chooseVault(page);
  await again.getByTestId('import-obsidian-confirm').click();
  await expect(again.getByRole('heading')).toHaveText('Nothing New to Import', { timeout: 30_000 });
  await expect(again.getByTestId('import-obsidian-result')).toHaveText(
    'All 6 notes in “obsidian-vault” were brought in before.',
  );
  await again.getByTestId('import-obsidian-done').click();
  expect(errors).toEqual([]);
});

test('import obsidian vault: a folder with no notes says so', async ({ page }) => {
  await page.goto('/');
  await runCommand(page, 'Import Obsidian Vault…');
  const dialog = page.getByTestId('import-obsidian');
  await dialog.getByTestId('import-obsidian-folder').setInputFiles(join(VAULT, 'Attachments'));
  await expect(dialog.getByRole('alert')).toHaveText(
    '“Attachments” has no notes (.md files): is it an Obsidian vault?',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});
