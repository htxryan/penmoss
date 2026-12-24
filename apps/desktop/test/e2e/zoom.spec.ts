import { expect, test, type ElectronApplication, type JSHandle, type Page } from '@playwright/test';
import { TITLE_BAR_INSET } from '../../src/mac-window';
import { capturePage, gitNotebook, newNote, removeDataDirs } from './support';
import { chooseMenu, closeOpened, openNoteWindow, quit, runId, start } from './mac-window-support';

// View → Zoom In, Zoom Out and Actual Size (A2056): every window, kept for the next launch, with
// the room for the traffic lights as wide as they are.

const RUN = runId();

test.afterEach(() => closeOpened());
test.afterAll(() => removeDataDirs());

/** How large the page is drawn, as the main process and the page have it. */
const zoomOf = async (app: ElectronApplication, page: Page) => {
  const window = (await app.browserWindow(page)) as JSHandle<Electron.BrowserWindow>;
  return window.evaluate((it) => it.webContents.getZoomFactor());
};

/** The room left of Back in the window's own points: the lights do not zoom. */
const roomForLights = async (app: ElectronApplication, page: Page) => {
  const left = await page
    .getByTestId('app-back')
    .evaluate((element) => element.getBoundingClientRect().left);
  return left * (await zoomOf(app, page));
};

test('Zoom In and Zoom Out change every window, and the next launch keeps the size', async () => {
  const launched = await start();
  const { app, page, userData } = launched;
  await gitNotebook(launched);
  const title = `Zoomed ${RUN}`;
  await newNote(page, title, 'Larger words.');
  const note = await openNoteWindow(app, title);
  const wide = await page.evaluate(() => window.innerWidth);

  await chooseMenu(app, 'view.zoom.in');
  await chooseMenu(app, 'view.zoom.in');
  await expect.poll(() => zoomOf(app, page)).toBeCloseTo(1.25);
  await expect.poll(() => zoomOf(app, note)).toBeCloseTo(1.25);
  await expect
    .poll(() => page.evaluate(() => window.innerWidth))
    .toBeLessThanOrEqual(Math.ceil(wide / 1.25));
  await expect.poll(() => roomForLights(app, page)).toBeGreaterThanOrEqual(TITLE_BAR_INSET - 1);
  await expect.poll(() => roomForLights(app, page)).toBeLessThan(TITLE_BAR_INSET + 30);

  // The capture window's page grows, and its window with it.
  const captured = await capturePage(app);
  const capture = (await app.browserWindow(captured)) as JSHandle<Electron.BrowserWindow>;
  expect(await capture.evaluate((window) => window.getSize())).toEqual([700, 375]);
  expect(await zoomOf(app, captured)).toBeCloseTo(1.25);

  // Closed and opened again at the same size.
  await quit(launched);
  const again = await start({ userData });
  await expect(again.page.getByTestId('app-back')).toBeVisible();
  await expect.poll(() => zoomOf(again.app, again.page)).toBeCloseTo(1.25);
  await expect.poll(() => roomForLights(again.app, again.page)).toBeLessThan(TITLE_BAR_INSET + 30);

  // Smaller than the actual size, the lights still have their room; Actual Size comes back.
  for (let step = 0; step < 6; step += 1) await chooseMenu(again.app, 'view.zoom.out');
  await expect.poll(() => zoomOf(again.app, again.page)).toBeCloseTo(0.8);
  await expect
    .poll(() => roomForLights(again.app, again.page))
    .toBeGreaterThanOrEqual(TITLE_BAR_INSET - 1);
  await chooseMenu(again.app, 'view.zoom.reset');
  await expect.poll(() => zoomOf(again.app, again.page)).toBeCloseTo(1);
  await expect.poll(() => again.page.evaluate(() => window.innerWidth)).toBe(wide);
  expect([...launched.errors, ...again.errors]).toEqual([]);
});
