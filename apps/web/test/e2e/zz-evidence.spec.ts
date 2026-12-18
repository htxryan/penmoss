import { expect, test, type Page } from './fixtures';
import { body, newNote, setPlugin } from './support/app';
import { notebookAction } from './notebook-actions';

const DIR = '/private/tmp/claude-501/-Users-redhale-src-penmoss/63099650-6c60-5dff-8362-286d8b7236cb/scratchpad/evidence';
const shot = (page: Page, name: string) => page.screenshot({ path: `${DIR}/web-${name}.png` });

async function palette(page: Page, query: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  await page.getByRole('dialog', { name: 'Command Palette' }).getByRole('combobox').fill(query);
  await page.waitForTimeout(300);
}

test('evidence: each built-in plugin on and off', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  // Dad Jokes on: the empty window's joke.
  await expect(page.getByTestId('home-joke').or(page.locator('.home-joke'))).toHaveCount(1).catch(() => undefined);
  await shot(page, 'dad-jokes-on');
  // Line Symbols, Note Keys, Footnotes Tab on.
  await (await notebookAction(page, 'New Folder')).click();
  const input = page.getByRole('textbox', { name: 'New folder name' });
  await input.fill('Issues');
  await input.press('Enter');
  const folder = page.getByRole('treeitem', { name: 'Issues', exact: true });
  await folder.click({ button: 'right' });
  await page.getByTestId('folder-menu-keys').click();
  await page.getByTestId('folder-key-prefix').fill('GRD');
  await page.getByTestId('folder-keys-save').click();
  await folder.hover();
  await folder.getByTestId('folder-row-new').click();
  await page.getByTestId('folder-new-note').click();
  await expect(page.getByTestId('note-key-chip')).toHaveText('GRD-1');
  await page.getByTestId('note-title').fill('Beds');
  await body(page).click();
  await page.keyboard.type('★ Tomatoes in the north bed^[Six hours of sun.]');
  await page.getByTestId('note-tab-footnotes').click();
  await page.waitForTimeout(800);
  await shot(page, 'symbols-keys-footnotes-on');
  await palette(page, 'Workspace');
  await shot(page, 'workspaces-on-palette');
  await page.keyboard.press('Escape');
  await page.goto('/settings/note');
  await shot(page, 'homepage-on-settings');

  for (const id of ['line-symbols', 'note-keys', 'footnotes-tab', 'workspaces', 'homepage', 'dad-jokes', 'hover-previews'])
    await setPlugin(page, `app.penmoss.${id}`, false);
  await page.goto('/');
  await page.waitForTimeout(800);
  await shot(page, 'dad-jokes-off');
  await page.getByRole('treeitem', { name: 'Issues', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Beds' }).click();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await page.waitForTimeout(800);
  await shot(page, 'symbols-keys-footnotes-off');
  await palette(page, 'Workspace');
  await shot(page, 'workspaces-off-palette');
  await page.keyboard.press('Escape');
  await page.goto('/settings/note');
  await shot(page, 'homepage-off-settings');
  await page.goto('/settings/plugins');
  await page.screenshot({ path: `${DIR}/web-plugins-off-list.png`, fullPage: true });
});
