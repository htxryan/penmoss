// Temporary recording for the manual testing guide (not committed): split panes, workspaces, On Launch and Homepage.
import { expect, seeded, test, type Locator, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });

const panes = (page: Page) => page.getByTestId('note-pane');
const pane = (page: Page, n: number) => panes(page).nth(n);
const focused = (page: Page) => page.locator('[data-testid="note-pane"][data-focused]');
const tabsOf = (where: Locator) => where.getByRole('tablist', { name: 'Open Tabs' }).getByRole('tab');
const row = (page: Page, title: string) =>
  page.getByRole('tree', { name: 'Folders and notes' }).getByRole('treeitem', { name: title, exact: true });
const strip = (page: Page) => page.getByRole('tablist', { name: 'Open Tabs' }).first();
const dialog = (page: Page) => page.getByTestId('workspaces-dialog');

async function shows(where: Locator | Page, title: string) {
  await expect(where.getByTestId('note-view').first()).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
  await expect(where.getByTestId('note-title').first()).toHaveValue(title);
}

async function palette(page: Page, title: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const box = page.getByRole('dialog', { name: 'Command Palette' });
  await box.getByRole('combobox').fill(title);
  await expect(box.getByRole('option').first()).toContainText(title);
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

async function choose(page: Page, label: string) {
  await page.goto('/settings/note');
  const setting = page.getByTestId('on-launch-setting');
  await setting.scrollIntoViewIfNeeded();
  await setting.getByText(label, { exact: true }).click();
  await expect(setting.getByRole('radio', { name: label })).toBeChecked();
  await page.waitForTimeout(900);
}

test('record: Layout', async ({ page, notebook }) => {
  test.setTimeout(900_000);
  seeded(notebook);
  const step = stepper(page, 'layout', 'B');
  const relaunch = async () => {
    await caption(page, 'Relaunching (a reload, in the browser)…');
    await page.goto('/');
    await expect(row(page, 'Errands')).toBeVisible({ timeout: 40_000 });
    await page.waitForTimeout(800);
  };
  await page.goto('/');
  await expect(row(page, 'Errands')).toBeVisible({ timeout: 30_000 });
  await caption(page, 'Split panes, saved workspaces, On Launch and Homepage (PEN-368, 374, 372) · Browser');
  await page.waitForTimeout(2000);

  await step('w1', 'Split Right and Split Down, from the tab menu and the palette', async () => {
    await row(page, 'Errands').click();
    await shows(page, 'Errands');
    await tabsOf(pane(page, 0)).first().click({ button: 'right' });
    await page.waitForTimeout(700);
    await page.getByTestId('tab-menu-split-right').click();
    await expect(panes(page)).toHaveCount(2);
    await page.waitForTimeout(1000);
    await palette(page, 'Split Down');
    await expect(panes(page)).toHaveCount(3);
    await page.waitForTimeout(1200);
  });
  await step('w2', 'Each pane has its own tabs; Focus Next Pane and Close Pane work', async () => {
    await row(page, 'Shelf Notes').click();
    await shows(focused(page), 'Shelf Notes');
    await palette(page, 'Close Pane');
    await expect(panes(page)).toHaveCount(2);
    await palette(page, 'Focus Next Pane');
    await expect(pane(page, 0)).toHaveAttribute('data-focused', '');
    await row(page, 'Long Read').click();
    await shows(pane(page, 0), 'Long Read');
    await shows(pane(page, 1), 'Errands');
  });
  await step('w3', 'Dividers resize by keys; a pane can stack its tabs as spines', async () => {
    const divider = page.getByTestId('pane-divider');
    await divider.focus();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(300);
    }
    await expect(divider).toHaveAttribute('aria-valuenow', '65');
    await pane(page, 0).getByTestId('note-title').click();
    await row(page, 'Outline').click({ modifiers: ['ControlOrMeta', 'Shift'] });
    await page.waitForTimeout(800);
    await palette(page, 'Stack or Unstack Tabs');
    await expect(pane(page, 0).getByTestId('tab-stack-column')).toHaveCount(2);
    await page.waitForTimeout(1500);
    await palette(page, 'Stack or Unstack Tabs');
  });
  await step('w4', 'The same note in two panes: typing in one shows in the other', async () => {
    await pane(page, 0).getByTestId('note-title').click();
    await palette(page, 'Close Pane');
    await expect(panes(page)).toHaveCount(1);
    await shows(page, 'Errands');
    await tabsOf(pane(page, 0)).first().click({ button: 'right' });
    await page.getByTestId('tab-menu-split-right').click();
    await expect(panes(page)).toHaveCount(2);
    const left = pane(page, 0).getByTestId('note-body').locator('.ProseMirror');
    const right = pane(page, 1).getByTestId('note-body').locator('.ProseMirror');
    await right.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' typed on the right');
    await expect(left).toContainText('typed on the right');
  }, 1800);
  await step('w5', 'A narrow window shows only the focused pane', async () => {
    await page.setViewportSize({ width: 600, height: 900 });
    await expect(panes(page)).toHaveCount(0);
    await page.waitForTimeout(1800);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(panes(page)).toHaveCount(2);
  });
  await step('w6', 'A split closes the Info panel; in a half pane it lies over the text', async () => {
    const cols = pane(page, 1).locator('.note-columns');
    await expect(cols).toHaveAttribute('data-panel', 'closed');
    await pane(page, 1).getByTestId('note-tab-info').click();
    await expect(cols).toHaveAttribute('data-over', '');
    await page.waitForTimeout(1500);
    await pane(page, 1).getByTestId('note-tab-info').click();
  });
  await step('w7', 'Save Workspace…; Workspaces… opens one (with Undo), renames, deletes (asks first)', async () => {
    await palette(page, 'Save Workspace');
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.type('Two Up');
    await page.keyboard.press('Enter');
    const rows = dialog(page).getByTestId('workspace-row');
    await expect(rows.first()).toContainText('Two Up');
    await page.waitForTimeout(1000);
    await dialog(page).getByTestId('workspaces-done').click();
    await palette(page, 'Close Pane');
    await expect(panes(page)).toHaveCount(1);
    await palette(page, 'Workspaces');
    await dialog(page).getByTestId('workspace-open').first().click();
    await expect(panes(page)).toHaveCount(2);
    const toast = page.getByTestId('workspace-opened-toast');
    await expect(toast).toContainText('Opened “Two Up”.');
    await page.waitForTimeout(1200);
    await toast.getByTestId('workspace-undo').click();
    await expect(panes(page)).toHaveCount(1);
    await palette(page, 'Workspaces');
    await rows.first().getByTestId('workspace-rename').click();
    await dialog(page).getByTestId('workspace-rename-field').fill('Side by Side');
    await page.keyboard.press('Enter');
    await expect(rows.first()).toContainText('Side by Side');
    await page.waitForTimeout(900);
    await rows.first().getByTestId('workspace-delete').click();
    await expect(dialog(page).getByTestId('workspace-delete-ask')).toBeVisible();
    await page.waitForTimeout(1200);
    await dialog(page).getByTestId('workspace-delete-confirm').click();
    await expect(rows).toHaveCount(0);
    await page.keyboard.press('Escape');
  });
  await step('w8', 'Saving under a name already kept asks first', async () => {
    await palette(page, 'Save Workspace');
    await page.keyboard.type('Writing');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    await dialog(page).getByTestId('workspace-name').fill('Writing');
    await page.keyboard.press('Enter');
    const ask = page.getByTestId('workspace-replace-ask');
    await expect(ask.getByRole('heading')).toHaveText('Replace “Writing”?');
    await page.waitForTimeout(1500);
    await ask.getByTestId('workspace-replace-confirm').click();
    await page.keyboard.press('Escape');
  });
  await step('w10', 'Homepage: Choose… and Clear; Set as Homepage on a note; Go to Homepage', async () => {
    await page.goto('/settings/note');
    await page.getByTestId('homepage-choose').click();
    await page.keyboard.type('Shelf Notes');
    await expect(page.getByTestId('homepage-picker').getByRole('option').first()).toContainText('Shelf Notes');
    await page.waitForTimeout(800);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('homepage-title')).toHaveText('Shelf Notes');
    await page.waitForTimeout(1000);
    await page.getByTestId('homepage-clear').click();
    await expect(page.getByTestId('homepage-title')).toHaveText('None');
    await page.goto('/');
    await row(page, 'Stock Table').click();
    await shows(page, 'Stock Table');
    await page.getByRole('button', { name: 'Note Actions' }).first().click();
    await page.getByRole('menuitem', { name: 'Set as Homepage' }).click();
    await expect(page.getByTestId('homepage-set')).toContainText('This is your Homepage now');
    await page.waitForTimeout(1000);
    await row(page, 'Outline').click();
    await shows(page, 'Outline');
    await palette(page, 'Go to Homepage');
    await shows(page, 'Stock Table');
  });
  await step('w9', 'On Launch: Last Session, Today’s Note, Homepage and New Note each work on relaunch', async () => {
    await row(page, 'Errands').click();
    await shows(page, 'Errands');
    await choose(page, 'Last Session');
    await relaunch();
    await shows(page, 'Errands');
    await page.waitForTimeout(900);
    await choose(page, 'Homepage');
    await relaunch();
    await shows(page, 'Stock Table');
    await expect(strip(page).getByRole('tab', { selected: true })).toContainText('Stock Table');
    await page.waitForTimeout(900);
    await choose(page, 'Today’s Note');
    await relaunch();
    await expect(page.getByTestId('note-title').first()).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await page.waitForTimeout(900);
  });
  await step('w11', 'New Note at launch reuses last time’s blank note, in front of the old tabs', async () => {
    await choose(page, 'New Note');
    await relaunch();
    await expect(page.getByTestId('note-title').first()).toHaveValue('');
    const made = new URL(page.url()).pathname;
    await page.waitForTimeout(900);
    await relaunch();
    await expect(page.getByTestId('note-title').first()).toHaveValue('');
    expect(new URL(page.url()).pathname).toBe(made);
    await expect(strip(page).getByRole('tab', { name: /Errands/ })).toHaveCount(1);
    await choose(page, 'Last Session');
  });
  await caption(page, 'End of Layout · Browser');
  await page.waitForTimeout(1500);
});
