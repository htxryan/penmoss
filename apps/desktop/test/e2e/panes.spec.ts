import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { TITLE_BAR_ROW } from '../../src/mac-window';
import {
  gitNotebook,
  launch,
  type Launched,
  mainBounds,
  newNote,
  removeDataDirs,
  turnOnPlugins,
} from './support';

// PEN-368, PEN-374 and PEN-372 in the Mac app: View → Split Right and Split Down, Close Pane;
// each pane's strip in the compact title bar, its empty part dragging the window; Window →
// Save Workspace… and Workspaces…; Set as Homepage (File) and Go to Homepage (Go); and a quit and
// relaunch that brings the panes back with On Launch's Homepage in front. The web suite
// (apps/web/test/e2e/panes.spec.ts, workspaces.spec.ts, on-launch.spec.ts) covers the rest.

const RUN = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

async function start(options: Parameters<typeof launch>[0] = {}): Promise<Launched> {
  const launched = await launch({ macWindow: true, ...options });
  opened.push(launched);
  await mainBounds(launched.app, { x: 0, y: 0, width: 1400, height: 860 });
  return launched;
}

/** Chooses a menu item, as a click on it would. */
const chooseMenu = (app: ElectronApplication, id: string) =>
  app.evaluate(({ Menu }, itemId) => {
    (Menu.getApplicationMenu()?.getMenuItemById(itemId) as unknown as { click(): void }).click();
  }, id);

/** A top menu's items' ids and labels. */
const menuItems = (app: ElectronApplication, label: string) =>
  app.evaluate(
    ({ Menu }, name) =>
      (
        Menu.getApplicationMenu()
          ?.items.find((item) => item.label === name)
          ?.submenu?.items.filter((item) => item.type !== 'separator') ?? []
      ).map((item) => ({ id: item.id, label: item.label })),
    label,
  );

/**
 * The window's region at a point, as Electron takes it: of the visible elements there that set
 * `-webkit-app-region`, the last in the DOM wins (mac-window.spec.ts's regionAt).
 */
const regionAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([px, py]) => {
      let won = 'none';
      for (const element of document.querySelectorAll<HTMLElement>('body *')) {
        const style = getComputedStyle(element);
        const value = style.getPropertyValue('-webkit-app-region');
        if (value !== 'drag' && value !== 'no-drag') continue;
        if (style.visibility !== 'visible') continue;
        const box = element.getBoundingClientRect();
        if (px >= box.left && px < box.right && py >= box.top && py < box.bottom) won = value;
      }
      return won;
    },
    [x, y] as const,
  );

const panes = (page: Page) => page.getByTestId('note-pane');

test('panes, workspaces and the Homepage in the Mac app, and a relaunch', async () => {
  const testInfo = test.info();
  test.setTimeout(240_000);
  const first = await start();
  const { app, page } = first;
  await gitNotebook(first);
  // Saved Workspaces and Homepage are built-in plugins, off in a new notebook (PEN-389).
  await turnOnPlugins(page, ['app.penmoss.workspaces', 'app.penmoss.homepage']);
  const a = `Pane A ${RUN}`;
  const b = `Pane B ${RUN}`;
  await newNote(page, a, 'The left pane.');
  // B in a tab of its own: New Tab's first choice is New Note.
  await page.getByTestId('tab-new').first().click();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-strip').getByRole('tab')).toHaveCount(2);
  await expect(page.getByTestId('note-title')).toBeFocused();
  await page.keyboard.type(b);

  // The View menu has the panes' items, the Window menu the workspaces', File Set as Homepage
  // and Go Go to Homepage.
  const view = (await menuItems(app, 'View')).map((item) => item.label);
  for (const label of ['Split Right', 'Split Down', 'Focus Next Pane', 'Close Pane']) {
    expect(view).toContain(label);
  }
  const windowMenu = (await menuItems(app, 'Window')).map((item) => item.label);
  expect(windowMenu).toEqual(expect.arrayContaining(['Workspaces…', 'Save Workspace…']));
  expect((await menuItems(app, 'File')).map((item) => item.label)).toContain('Set as Homepage');
  expect((await menuItems(app, 'Go')).map((item) => item.label)).toContain('Go to Homepage');

  // Set as Homepage on B, then Split Right: B on both sides.
  await chooseMenu(app, 'note.setHomepage');
  await expect(page.getByTestId('homepage-set')).toBeVisible();
  await chooseMenu(app, 'pane.splitRight');
  await expect(panes(page)).toHaveCount(2);
  // The split closes the note's Info panel in both panes (Ryan, L7).
  for (const pane of await panes(page).all()) {
    await expect(pane.locator('.note-columns')).toHaveAttribute('data-panel', 'closed');
  }
  // Each pane's strip is the title bar's first row; its empty part drags the window.
  for (const pane of await panes(page).all()) {
    const strip = (await pane.getByTestId('tab-strip').boundingBox())!;
    expect(strip.y).toBe(0);
    expect(strip.height).toBe(TITLE_BAR_ROW + 1);
  }
  const right = (await panes(page).nth(1).getByTestId('tab-strip').boundingBox())!;
  const lastTab = (await panes(page)
    .nth(1)
    .getByTestId('tab-strip')
    .getByRole('tab')
    .last()
    .boundingBox())!;
  expect(
    await regionAt(page, (lastTab.x + lastTab.width + right.x + right.width) / 2, right.y + 20),
  ).toBe('drag');
  expect(await regionAt(page, lastTab.x + 20, lastTab.y + lastTab.height / 2)).toBe('no-drag');
  // The left pane shows A again.
  await panes(page)
    .nth(0)
    .getByRole('tab', { name: new RegExp(a) })
    .click();
  await expect(panes(page).nth(0).getByTestId('note-title')).toHaveValue(a);
  await page.screenshot({ path: testInfo.outputPath('mac-two-panes.png') });

  // Window → Save Workspace…
  await chooseMenu(app, 'workspace.save');
  const dialog = page.getByTestId('workspaces-dialog');
  await expect(dialog.getByTestId('workspace-name')).toBeFocused();
  await page.keyboard.type('Side by Side');
  await page.keyboard.press('Enter');
  await expect(dialog.getByTestId('workspace-row')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('mac-workspaces.png') });
  await dialog.getByTestId('workspaces-done').click();
  await expect(dialog).toBeHidden();

  // Close Pane, then Workspaces… brings both back.
  await chooseMenu(app, 'pane.close');
  await expect(panes(page)).toHaveCount(1);
  await chooseMenu(app, 'workspace.open');
  await dialog.getByTestId('workspace-open').first().click();
  await expect(panes(page)).toHaveCount(2);
  await expect(page.getByTestId('workspace-opened-toast')).toContainText('Side by Side');

  // On Launch: Homepage, then quit and relaunch. The panes come back, B in front.
  await page.evaluate(() => localStorage.setItem('penmoss.onLaunch', 'homepage'));
  await panes(page)
    .nth(0)
    .getByRole('tab', { name: new RegExp(a) })
    .click();
  await expect(panes(page).nth(0).getByTestId('note-title')).toHaveValue(a);
  expect(first.errors).toEqual([]);
  await page.waitForTimeout(800);
  opened.splice(opened.indexOf(first), 1);
  await app.close();

  const again = await start({ userData: first.userData });
  await expect(panes(again.page)).toHaveCount(2, { timeout: 30_000 });
  const focused = again.page.locator('[data-testid="note-pane"][data-focused]');
  await expect(focused.getByTestId('note-title')).toHaveValue(b, { timeout: 30_000 });
  await again.page.screenshot({ path: testInfo.outputPath('mac-relaunch-homepage.png') });
  // Go to Homepage from the other note goes back to it.
  const left = panes(again.page).nth(0);
  await left.getByRole('tab', { name: new RegExp(a) }).click();
  await expect(left.getByTestId('note-title')).toHaveValue(a);
  await chooseMenu(again.app, 'app.homepage');
  await expect(
    again.page.locator('[data-testid="note-pane"][data-focused]').getByTestId('note-title'),
  ).toHaveValue(b);
  expect(again.errors).toEqual([]);
});
