// Temporary recording for the manual testing guide (not committed): Penmoss links on the Mac.
import { expect, test, type Page } from '@playwright/test';
import { go, removeDataDirs, ULID } from './support';
import { openNote, start } from './_rec_mac';

test.afterAll(() => removeDataDirs());

const RELAY = 'http://localhost:8787';
const editor = (page: Page) => page.getByTestId('note-body').locator('.ProseMirror');

/** Pastes a link at the end of the open note, as copying it from a browser would. */
async function pasteLink(page: Page, label: string, href: string) {
  await editor(page).click();
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.press('Enter');
  await page.evaluate(
    ({ label, href }) => {
      const data = new DataTransfer();
      data.setData('text/html', `<a href="${href}">${label}</a>`);
      data.setData('text/plain', href);
      const el = document.querySelector<HTMLElement>('[data-testid="note-body"] .ProseMirror')!;
      el.focus();
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    { label, href },
  );
  await expect(editor(page).locator(`a[href="${href}"]`)).toBeVisible();
  await page.waitForTimeout(900);
}

async function setRelay(page: Page, value: string) {
  await go(page, '/settings/git-notebooks');
  const row = page.getByTestId('git-notebook-row').first();
  const input = page.getByTestId('notebook-relay-url');
  await expect(row.or(input).first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(600);
  // The row opens and closes its details: click it only while the field is hidden.
  if (!(await input.isVisible().catch(() => false))) await row.click();
  await input.scrollIntoViewIfNeeded();
  await input.fill(value);
  await page.waitForTimeout(700);
  await input.press('Enter');
  await page.waitForTimeout(900);
}

async function menuHasOpenInBrowser(page: Page, menu: string) {
  await page.getByTestId(menu).click();
  const item = page.getByRole('menuitem', { name: 'Open in Browser' });
  const shown = await item.isVisible().catch(() => false);
  await page.waitForTimeout(1100);
  await page.keyboard.press('Escape');
  return shown;
}

const idHere = (page: Page) => ULID.exec(new URL(page.url()).pathname)?.[1] ?? '';

test('record: Penmoss links', async ({}, testInfo) => {
  test.setTimeout(600_000);
  const s = await start('links', 'Penmoss links open in the app, and Open in Browser (PEN-351, 353, 354)', testInfo);
  const { page, step } = s;
  await openNote(page, 'Projects', 'Garden', 'Garden Plan');
  await expect(editor(page)).toBeVisible({ timeout: 30_000 });
  const garden = idHere(page);
  await step('l1', 'Settings → Notebooks: set the notebook’s Relay URL', async () => {
    await setRelay(page, RELAY);
    await expect(page.getByTestId('notebook-relay-url')).toHaveValue(RELAY);
  });
  await step('l2', 'Open in Browser in the ⋯ menu of a note, a base and a page; gone once cleared', async () => {
    const problems: string[] = [];
    await openNote(page, 'Projects', 'Garden', 'Garden Plan');
    await expect(editor(page)).toBeVisible();
    if (!(await menuHasOpenInBrowser(page, 'note-menu'))) problems.push('note');
    await openNote(page, 'Reading', 'Books');
    await expect(page.getByTestId('base-menu')).toBeVisible({ timeout: 15_000 });
    if (!(await menuHasOpenInBrowser(page, 'base-menu'))) problems.push('base');
    await openNote(page, 'Projects', 'Garden', 'Garden Dashboard');
    await expect(page.getByTestId('plugin-item-menu')).toBeVisible({ timeout: 15_000 });
    if (!(await menuHasOpenInBrowser(page, 'plugin-item-menu'))) problems.push('page');
    await setRelay(page, '');
    await openNote(page, 'Projects', 'Garden', 'Garden Plan');
    await expect(editor(page)).toBeVisible();
    if (await menuHasOpenInBrowser(page, 'note-menu')) problems.push('still shown after clearing');
    await setRelay(page, RELAY);
    if (problems.length) throw new Error(`Open in Browser missing: ${problems.join(', ')}`);
  });
  await step('l3', 'A relay /app/notes/<id> link in a note opens that note in Penmoss; ⌘-click opens a new tab', async () => {
    await openNote(page, 'Errands');
    const href = `${RELAY}/app/notes/${garden}`;
    await pasteLink(page, 'the garden plan', href);
    await editor(page).locator(`a[href="${href}"]`).click();
    await expect(page.getByText('Spring Planting').first()).toBeVisible({ timeout: 10_000 });
    expect(idHere(page)).toBe(garden);
    await page.waitForTimeout(1200);
    await openNote(page, 'Errands');
    const tabs = page.getByRole('tab');
    const before = await tabs.count();
    await editor(page).locator(`a[href="${href}"]`).click({ modifiers: ['Meta'] });
    await page.waitForTimeout(1500);
    expect(await tabs.count()).toBeGreaterThan(before);
  });
  await step('l4', 'A link with #heading lands on that heading', async () => {
    await openNote(page, 'Errands');
    const href = `${RELAY}/app/notes/${garden}#Watering`;
    await pasteLink(page, 'watering', href);
    await editor(page).locator(`a[href="${href}"]`).click();
    await expect(page.locator('.pm-heading-target')).toContainText('Watering', { timeout: 10_000 });
  }, 2200);
  await step('l5', 'A link to a note that is not anywhere says Note Not Found after one pull', async () => {
    await openNote(page, 'Errands');
    const href = `${RELAY}/app/notes/01ZZZZZZZZZZZZZZZZZZZZZZZZ`;
    await pasteLink(page, 'a note from elsewhere', href);
    await editor(page).locator(`a[href="${href}"]`).click();
    await expect(page.getByTestId('note-not-found')).toBeVisible({ timeout: 30_000 });
  }, 2200);
  await s.stop();
});
