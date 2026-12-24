import { expect, test } from '@playwright/test';
import { TITLE_BAR_INSET, TITLE_BAR_ROW } from '../../src/mac-window';
import {
  capturePage,
  gitNotebook,
  go,
  holdForProof,
  mainBounds,
  newNote,
  removeDataDirs,
  ULID,
} from './support';
import {
  answerDialog,
  chooseMenu,
  clicksEverywhere,
  closeOpened,
  compactNow,
  draggable,
  emit,
  openNoteWindow,
  openView,
  overLights,
  region,
  regionAt,
  runId,
  scrollAround,
  shownWindows,
  start,
  titleBarOf,
} from './mac-window-support';

// T47 compact title bar geometry, drag regions, and full screen (#110, D39, A722–A724, A1572, PEN-64).

const RUN = runId();

test.afterEach(() => closeOpened());
test.afterAll(() => removeDataDirs());

test('the compact title bar: room for the lights in every layout, rows that drag, none in full screen', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  const title = `Compact ${RUN}`;
  await newNote(page, title, `Under the lights ${RUN}.`);

  expect(await titleBarOf(app, 'main')).toBe('compact');
  expect(await compactNow(page)).toBe('compact');

  // The sidebar open: its header is the first row, as tall as the note's top bar.
  const head = page.locator('.sb-head');
  expect((await head.boundingBox())!.height).toBe(TITLE_BAR_ROW);
  // The note's top bar, its tab strip since PEN-140 (A1505): the row, and its 1 px border.
  expect((await page.locator('.tab-strip').boundingBox())!.height).toBe(TITLE_BAR_ROW + 1);
  expect((await page.locator('.sb-head .brand').boundingBox())!.x).toBeGreaterThanOrEqual(
    TITLE_BAR_INSET,
  );
  // Back and Forward start the first row, after the lights (T51, A943).
  expect((await page.getByTestId('app-back').boundingBox())!.x).toBeGreaterThanOrEqual(
    TITLE_BAR_INSET,
  );
  expect(await overLights(page)).toEqual([]);
  // The rows drag; every control in them still clicks.
  expect(await region(page, '.sb-head')).toBe('drag');
  expect(await region(page, '.tab-strip')).toBe('drag');
  // No strip behind the page: only the rows drag (A723).
  await expect(page.locator('.window-drag')).toHaveCount(0);
  await clicksEverywhere(page, 'main window');

  // At full width.
  await page.getByTestId('toggle-full-width').click();
  await expect(page.locator('.note')).toHaveAttribute('data-width', 'full');
  expect(await overLights(page)).toEqual([]);
  await page.getByTestId('toggle-full-width').click();

  // As a rail (T52): one button wide; the lights sit in the note's title row, which runs over the
  // rail's column, and the rail's buttons start below that row.
  await page.getByTestId('toggle-sidebar').click();
  await expect(page.getByTestId('app-root')).toHaveAttribute('data-sidebar', 'collapsed');
  const toggle = (await page.getByTestId('toggle-sidebar').boundingBox())!;
  expect(toggle.y).toBeGreaterThanOrEqual(TITLE_BAR_ROW);
  expect(toggle.width).toBe(34);
  // The rail is the button's width and its border, with no margin around the button.
  const rail = (await page.locator('.sidebar').boundingBox())!;
  expect(rail.x).toBe(0);
  expect(rail.width).toBe(toggle.width + 1);
  expect(toggle.x).toBe(0);
  // Settings and Send Feedback at the rail's foot (PEN-135 item 4).
  for (const id of ['sidebar-settings', 'sidebar-feedback']) {
    const button = (await page.getByTestId(id).boundingBox())!;
    expect(button.x, id).toBe(0);
    expect(button.width, id).toBe(toggle.width);
  }
  // Settings last, at the very bottom (Ryan's review of #192, finding 18).
  expect(
    (await page.getByTestId('sidebar-settings').boundingBox())!.y +
      (await page.getByTestId('sidebar-settings').boundingBox())!.height,
  ).toBeCloseTo(rail.y + rail.height, 0);
  // The tab strip (the note's title row before PEN-140) starts at the rail's edge, under the
  // lights (the row drags, as the sidebar's head does); what it holds starts after their inset:
  // Back, Forward and the pin, then the tabs (PEN-135 item 6). The rail keeps none of them.
  const top = (await page.locator('.tab-strip').boundingBox())!;
  expect(top.x).toBe(rail.width);
  expect(top.height).toBe(TITLE_BAR_ROW + 1);
  const back = (await page.locator('.tab-strip').getByTestId('app-back').boundingBox())!;
  const pin = (await page.locator('.tab-strip').getByTestId('keep-on-top').boundingBox())!;
  expect(back.x).toBeGreaterThanOrEqual(TITLE_BAR_INSET);
  expect(back.y).toBeLessThan(TITLE_BAR_ROW);
  expect(pin.x).toBeGreaterThan(back.x);
  await expect(page.locator('.sidebar').getByTestId('app-back')).toHaveCount(0);
  await expect(page.locator('.sidebar').getByTestId('keep-on-top')).toHaveCount(0);
  expect((await page.locator('.tab-strip .tab-list').boundingBox())!.x).toBeGreaterThan(
    pin.x + pin.width,
  );
  expect(await overLights(page)).toEqual([]);
  expect(await region(page, '.tab-strip')).toBe('drag');
  await clicksEverywhere(page, 'main window');
  // Home, Trash and the graph beside the rail: under the tab strip too since PEN-140, so Back,
  // Forward and the pin stay at its start, after the lights, and the rail keeps none of them.
  for (const [command, ready] of [
    ['app.home', '.home'],
    ['app.trash', '[data-testid="trash"]'],
    ['app.graph', '.graph-page'],
  ] as const) {
    await chooseMenu(app, command);
    await expect(page.locator(ready)).toBeVisible();
    const stripBack = (await page.locator('.tab-strip').getByTestId('app-back').boundingBox())!;
    expect(stripBack.x, command).toBeGreaterThanOrEqual(TITLE_BAR_INSET);
    expect(stripBack.y, command).toBeLessThan(TITLE_BAR_ROW);
    await expect(page.locator('.sidebar').getByTestId('app-back')).toHaveCount(0);
    expect(await overLights(page), command).toEqual([]);
    expect((await page.locator('.note-main').boundingBox())!.x, command).toBe(rail.width);
    await clicksEverywhere(page, command);
  }
  expect(await region(page, '.pm-graph-bar')).toBe('drag');
  // The graph's bar, under the strip: as tall as the strip, its controls after the lights' room.
  expect((await page.locator('.pm-graph-bar').boundingBox())!.height).toBeGreaterThanOrEqual(
    TITLE_BAR_ROW + 1,
  );
  expect((await page.locator('.pm-graph-bar > *').first().boundingBox())!.x).toBeGreaterThanOrEqual(
    TITLE_BAR_INSET,
  );
  await page.getByTestId('toggle-sidebar').click();
  await expect(page.getByTestId('app-root')).not.toHaveAttribute('data-sidebar', 'collapsed');

  // Settings: its bar is the first row.
  await chooseMenu(app, 'app.appearance');
  await expect(page.getByTestId('appearance-settings')).toBeVisible();
  expect(await overLights(page)).toEqual([]);
  expect(await region(page, '.settings-bar')).toBe('drag');
  await clicksEverywhere(page, 'main window');

  // A narrow window: the app bar, and the drawer over it.
  await mainBounds(app, { x: 0, y: 0, width: 600, height: 760 });
  await expect(page.locator('.settings-bar')).toBeVisible();
  expect(await overLights(page)).toEqual([]);
  // Notes goes back to the tabs as they were (PEN-140): the active tab still shows the graph.
  await page.locator('.settings-bar .back-link').click();
  await expect(page.getByTestId('app-bar')).toBeVisible();
  await expect(page.locator('.graph-page')).toBeVisible();
  expect(await overLights(page)).toEqual([]);
  expect(await region(page, '.app-bar')).toBe('drag');
  // As tall as the row the lights are centred on, and its 1 px border.
  expect((await page.getByTestId('app-bar').boundingBox())!.height).toBe(TITLE_BAR_ROW + 1);
  expect(await region(page, '.pm-graph-bar')).toBe('drag');
  const drawerOpen = async () => {
    await page.getByRole('button', { name: 'Open Navigation' }).click();
    await expect(page.locator('.notes-app')).toHaveAttribute('data-drawer', 'open');
    await page.waitForTimeout(300); // The drawer slides in.
    expect(await overLights(page)).toEqual([]);
  };
  // The drawer comes before the app bar in the DOM, so the app bar stops dragging under it, and
  // so does the graph's bar below it.
  await drawerOpen();
  await clicksEverywhere(page, 'narrow window, drawer open over the graph', {
    stopped: ['.app-bar', '.pm-graph-bar'],
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('.notes-app')).not.toHaveAttribute('data-drawer', 'open');
  // And so does the empty home, with no note open (Ryan's review of #192, finding 6).
  await chooseMenu(app, 'app.home');
  await expect(page.locator('.home')).toBeVisible();
  expect(await region(page, '.home')).toBe('drag');
  await drawerOpen();
  await clicksEverywhere(page, 'narrow window, drawer open over the home', {
    stopped: ['.app-bar', '.home'],
  });
  await page.keyboard.press('Escape');
  await mainBounds(app, { x: 0, y: 0, width: 1100, height: 760 });
  await expect(page.locator('.tab-strip')).toBeVisible();
  // The tab shows Home now (PEN-140 keeps the page each tab was on), so open the note in it
  // again: Open in New Window below opens the note the main window shows.
  await page.getByRole('treeitem', { name: new RegExp(title) }).click();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');

  // Full screen hides the lights, and the room for them goes too.
  await emit(app, 'main', 'enter-full-screen');
  await expect.poll(() => compactNow(page)).toBeNull();
  expect((await head.boundingBox())!.height).not.toBe(TITLE_BAR_ROW);
  expect((await page.getByTestId('app-back').boundingBox())!.x).toBeLessThan(TITLE_BAR_INSET);
  expect(await region(page, '.sb-head')).not.toBe('drag');
  await emit(app, 'main', 'leave-full-screen');
  await expect.poll(() => compactNow(page)).toBe('compact');

  // A note window: its top bar, with Back and Forward after the lights.
  const noteWindow = await openNoteWindow(app, title);
  expect(await compactNow(noteWindow)).toBe('compact');
  expect((await noteWindow.locator('.note-top').boundingBox())!.height).toBe(TITLE_BAR_ROW + 1);
  expect((await noteWindow.getByTestId('window-back').boundingBox())!.x).toBeGreaterThanOrEqual(
    TITLE_BAR_INSET,
  );
  expect(await overLights(noteWindow)).toEqual([]);
  expect(await region(noteWindow, '.note-top')).toBe('drag');
  await clicksEverywhere(noteWindow, 'note window');

  // The capture window is as it was: no title-bar layout, no window behaviours.
  const capture = await capturePage(app);
  expect(await compactNow(capture)).toBeNull();
  expect(await capture.evaluate(() => 'macWindow' in (window.penmossDesktop ?? {}))).toBe(false);
  expect(launched.errors).toEqual([]);
});

test('nothing that clicks drags the window: Version history, scrolled Settings and Trash, menus over the top', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  // Notes for Trash to list, then one to keep open.
  for (const n of [1, 2, 3, 4]) {
    await newNote(page, `Trashed ${n} ${RUN}`, `Gone ${n}.`);
    await chooseMenu(app, 'note.delete');
    await expect(page).not.toHaveURL(ULID);
  }
  await newNote(page, `Kept ${RUN}`, `Under the panel ${RUN}.`);

  // Version history: the History tab of the note's panel since T51 (A936). In an 1100 px window
  // with the sidebar open the note's pane is under 60rem, too narrow for the side panel beside
  // the text, so it lies over the text (T53 item 9, A985), below the lights' row; nothing in it
  // drags.
  await chooseMenu(app, 'note.history');
  const panel = page.getByTestId('history-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'History' })).toBeVisible();
  await expect(page.locator('.note-columns')).toHaveAttribute('data-over', '');
  await clicksEverywhere(page, 'version history');
  // The panel is in the note's columns, below the first row: its controls set no region of their
  // own (A1123), so none drags; the hit-test above checks that nothing in a row takes a click.
  expect(await region(page, '[role="tab"][data-tab="history"]')).not.toBe('drag');
  expect(await region(page, '[data-testid="note-panel-close"]')).not.toBe('drag');
  expect(await overLights(page)).toEqual([]);
  // In a narrower window still: nothing over the lights.
  await mainBounds(app, { x: 0, y: 0, width: 600, height: 760 });
  // The page has the new size before anything is measured: setBounds returns before it does.
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(600);
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(panel).toBeAttached();
  expect(await overLights(page)).toEqual([]);
  await clicksEverywhere(page, 'version history, narrow');
  await chooseMenu(app, 'note.history');
  await expect(panel).toHaveCount(0);
  await mainBounds(app, { x: 0, y: 0, width: 1100, height: 760 });

  // A long note scrolled (Quanta feedback 2, item 6; A1123): its title and text go up under its
  // top bar, and the bar's empty part still moves the window.
  await newNote(
    page,
    `Long ${RUN}`,
    Array.from({ length: 60 }, (_, n) => `Line ${n + 1} of a long note.`).join('\n'),
  );
  expect(await scrollAround(page, '.note-scroll', 900)).toBeGreaterThan(0);
  // The tab strip since PEN-140 (A1505), the note's buttons at its end.
  const bar = (await page.locator('.tab-strip').boundingBox())!;
  const actions = (await page.locator('.tab-strip-end .note-actions').boundingBox())!;
  const empty = { x: actions.x - 40, y: bar.y + bar.height / 2 };
  expect(await regionAt(page, empty.x, empty.y)).toBe('drag');
  // A tab clicks (where the breadcrumb's words dragged); a button in the bar still clicks.
  expect(await regionAt(page, bar.x + 30, empty.y)).toBe('no-drag');
  expect(await regionAt(page, actions.x + 10, empty.y)).toBe('no-drag');
  await clicksEverywhere(page, 'note scrolled');

  // Settings scrolled: only its content scrolls; the bar, the page's pinned header row and the
  // sections' list stay put (T51, A942, A1560).
  await chooseMenu(app, 'app.shortcuts');
  await expect(page.locator('.settings-content')).toBeVisible();
  const fixed = ['.settings-bar', '.settings-head-bar', '.settings-nav'];
  const tops = async () =>
    Promise.all(fixed.map(async (selector) => (await page.locator(selector).boundingBox())!.y));
  const before = await tops();
  expect(await scrollAround(page, '.settings-content', 900)).toBeGreaterThan(0);
  expect(
    await page.locator('.settings-content').evaluate((element) => element.scrollTop),
  ).toBeGreaterThan(0);
  expect(await tops()).toEqual(before);
  await clicksEverywhere(page, 'settings scrolled');

  // Trash scrolled, in a short window: Restore and Delete pass under the top.
  await mainBounds(app, { x: 0, y: 0, width: 1100, height: 420 });
  await chooseMenu(app, 'app.trash');
  await expect(page.getByTestId('trash')).toContainText(`Trashed 4 ${RUN}`);
  expect(await scrollAround(page, '[data-testid="trash"]', 400)).toBeGreaterThan(0);
  await clicksEverywhere(page, 'trash scrolled');

  // The sidebar's menu: flipped up from the bottom of a short window, and opened over the
  // first row. (A note's menu is about 124 px tall, so in the shortest window, 360 px, a flip
  // alone stops short of the first row; opened there, it covers it.)
  await mainBounds(app, { x: 0, y: 0, width: 1100, height: 360 });
  const row = page.getByRole('treeitem', { name: new RegExp(`Kept ${RUN}`) });
  // Beside the note, so a menu opened at the top reaches over its top bar.
  await row.click();
  await expect(page.locator('.tab-strip')).toBeVisible();
  const menuAt = (clientY: number) =>
    row.evaluate(
      (element, y) =>
        element.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: 120,
            clientY: y,
          }),
        ),
      clientY,
    );
  const menu = page.locator('.context-menu');
  await menuAt(340);
  await expect(menu).toBeVisible();
  expect((await menu.boundingBox())!.y).toBeLessThan(340 - 100);
  // The menu is in the sidebar, before the note's top bar in the DOM: that stops dragging.
  await clicksEverywhere(page, 'context menu flipped up', { stopped: ['.tab-strip'] });
  expect(await draggable(page, false), 'flipped menu').toEqual([]);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await menuAt(20);
  await expect(menu).toBeVisible();
  expect((await menu.boundingBox())!.y).toBeLessThan(TITLE_BAR_ROW);
  // Out of the sidebar and over the note's top bar too.
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.x + menuBox.width).toBeGreaterThan(
    (await page.locator('.tab-strip').boundingBox())!.x,
  );
  await clicksEverywhere(page, 'context menu over the first row', { stopped: ['.tab-strip'] });
  expect(await draggable(page, false), 'menu over the first row').toEqual([]);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  expect(await region(page, '.tab-strip')).toBe('drag');
  expect(launched.errors).toEqual([]);
});

test('View This Version: its head drags the window as the title bar does, its buttons click (A1572)', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  const id = await newNote(page, `Viewed ${RUN}`, `What it said ${RUN}.`);
  // A version: History's Sync Now.
  await chooseMenu(app, 'note.history');
  const history = page.getByTestId('history-panel');
  await history.getByTestId('history-now').getByRole('button', { name: 'Sync Now' }).click();
  await expect(
    history.getByRole('list', { name: 'Versions' }).locator('.history-entry'),
  ).not.toHaveCount(0, { timeout: 40_000 });
  await chooseMenu(app, 'note.history');
  await expect(history).toHaveCount(0);

  // The compact title bar: the modal covers the rows beside the panel, so its head is the row.
  await openView(app, page);
  expect(await compactNow(page)).toBe('compact');
  const head = page.locator('.history-view-head');
  const box = (await head.boundingBox())!;
  expect(box.y).toBe(0);
  expect(box.height).toBe(TITLE_BAR_ROW);
  const middle = box.y + box.height / 2;
  expect(await region(page, '.history-view-head')).toBe('drag');
  // Its empty stretch, and beside the time, drag; past the lights' room.
  const restore = (await head.getByRole('button', { name: 'Restore This Version' }).boundingBox())!;
  expect(await regionAt(page, restore.x - 12, middle)).toBe('drag');
  const when = (await head.locator('.history-view-when').boundingBox())!;
  expect(when.x).toBeGreaterThanOrEqual(TITLE_BAR_INSET);
  expect(await regionAt(page, when.x + when.width / 2, middle)).toBe('drag');
  // Its buttons click.
  for (const name of ['Restore This Version', 'Copy Text', 'Close Version']) {
    const button = (await head.getByRole('button', { name, exact: true }).boundingBox())!;
    expect(await regionAt(page, button.x + button.width / 2, middle), name).toBe('no-drag');
  }
  // Above History's panel, the cap over the tab strip leaves the strip's own regions: its empty
  // part still drags.
  const panel = (await page.locator('.note-side').boundingBox())!;
  const above: string[] = [];
  for (let x = panel.x + 4; x < panel.x + panel.width; x += 8) {
    above.push(await regionAt(page, x, middle));
  }
  expect(above).toContain('drag');
  expect(await overLights(page)).toEqual([]);
  await clicksEverywhere(page, 'view this version');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('history-view')).toHaveCount(0);

  // The standard title bar (Settings → Appearance, the windows reopen): the window's own frame
  // drags, above the page, and nothing in the page sets a region.
  await chooseMenu(app, 'app.appearance');
  await answerDialog(app, 0);
  await page.getByTestId('compact-title-bar').click();
  await expect.poll(() => page.isClosed()).toBe(true);
  const [main] = await shownWindows(app, 1);
  expect(await titleBarOf(app, 'main')).toBe('native');
  await go(main!, `/notes/${id}`);
  await expect(main!.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await openView(app, main!);
  expect(await compactNow(main!)).toBeNull();
  expect(await region(main!, '.history-view-head')).not.toBe('drag');
  const standardHead = (await main!.locator('.history-view-head').boundingBox())!;
  expect(await regionAt(main!, standardHead.x + standardHead.width / 2, standardHead.y + 10)).toBe(
    'none',
  );
  expect(launched.errors).toEqual([]);
});

test('the Tags page: its title and filter drag the window, and its tables scroll under them (R2-4, R2-8)', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  await mainBounds(app, { x: 0, y: 0, width: 1100, height: 520 });
  const tags = Array.from({ length: 30 }, (_, n) => `#topic${String(n).padStart(2, '0')}`);
  await newNote(page, `Tagged ${RUN}`, `${tags.join(' ')} `);
  await go(page, '/tags');
  // This note's 30, and the sample Garden Plan's #garden the first run's notebook starts with (PEN-211).
  await expect(page.locator('.tags-row[data-tag^="topic"]')).toHaveCount(30, { timeout: 30_000 });
  await expect(page.locator('.tags-row[data-tag]')).toHaveCount(31);

  // The page's top drags, as a page's title bar does, beside the sidebar and clear of its
  // resize strip (A1147); the filter in it still types.
  const top = page.getByTestId('tags-page-top');
  expect(await region(page, '.tags-page-top')).toBe('drag');
  const box = (await top.boundingBox())!;
  const strip = (await page.locator('.sidebar > .pane-resizer').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(strip.x + strip.width);
  const heading = (await top.getByRole('heading', { name: 'Tags' }).boundingBox())!;
  const empty = { x: box.x + box.width - 40, y: heading.y + heading.height / 2 };
  expect(await regionAt(page, empty.x, empty.y)).toBe('drag');
  expect(await regionAt(page, box.x + 10, box.y + 10)).toBe('drag');
  const filter = (await page.getByTestId('tags-filter').boundingBox())!;
  expect(await regionAt(page, filter.x + 20, filter.y + filter.height / 2)).toBe('no-drag');
  expect(await overLights(page)).toEqual([]);
  await clicksEverywhere(page, 'tags page');

  // Only the tables scroll: the top stays, and still drags over controls scrolled up past it
  // (Electron counts them where they would be, PEN-65; they set no region, UNDER_ROWS).
  expect(await scrollAround(page, '.tags-row[data-tag]', 400)).toBeGreaterThan(0);
  expect(await page.locator('.note-main').evaluate((element) => element.scrollTop)).toBe(0);
  expect((await top.boundingBox())!.y).toBe(box.y);
  expect(await regionAt(page, empty.x, empty.y)).toBe('drag');
  // The selection's buttons stay in view in the notebook's heading row, and click.
  await page.locator('.tags-row[data-tag="topic20"]').getByRole('checkbox').check();
  await expect(
    page.getByTestId('tags-page').getByRole('button', { name: 'Delete…' }),
  ).toBeInViewport();
  await clicksEverywhere(page, 'tags page scrolled');

  // A narrow window: the app bar is the first row, the top drags under it, and neither does
  // under the drawer, which comes before them in the DOM.
  await mainBounds(app, { x: 0, y: 0, width: 600, height: 760 });
  await expect(page.getByTestId('app-bar')).toBeVisible();
  expect(await region(page, '.tags-page-top')).toBe('drag');
  await clicksEverywhere(page, 'tags page, narrow');
  await page.getByRole('button', { name: 'Open Navigation' }).click();
  await expect(page.locator('.notes-app')).toHaveAttribute('data-drawer', 'open');
  await clicksEverywhere(page, 'tags page, drawer open', {
    stopped: ['.app-bar', '.tags-page-top'],
  });
  await page.keyboard.press('Escape');
  expect(launched.errors).toEqual([]);
});

test('Settings: Search Settings keeps the page gutter, in line with Back and the sections (PEN-64)', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  await mainBounds(app, { x: 0, y: 0, width: 1280, height: 720 });
  await chooseMenu(app, 'app.shortcuts');
  // The column's first row since the Settings title went (A1560): Search Settings.
  const heading = page.locator('.settings-search');
  await expect(heading).toBeVisible();
  await expect(page.locator('.settings-nav a').first()).toBeVisible();
  const leftOf = async (selector: string) =>
    (await page.locator(selector).first().boundingBox())!.x;
  // Search starts at the sections' gutter, clear of the window's edge and the lights.
  const headingLeft = await leftOf('.settings-search');
  expect(headingLeft).toBeGreaterThan(TITLE_BAR_INSET - 1);
  expect(Math.abs(headingLeft - (await leftOf('.settings-nav')))).toBeLessThanOrEqual(1);
  // Held on screen, so the proof's recording shows the heading in line.
  await holdForProof(page);
  await expect(heading).toBeInViewport();
});
