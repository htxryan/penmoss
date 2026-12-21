import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { body, gitNotebook, newNote, removeDataDirs } from './support';
import {
  answerDialog,
  askedSoFar,
  boundsOf,
  chooseMenu,
  closeOpened,
  compactNow,
  type Hooks,
  mac,
  onTop,
  openNoteWindow,
  region,
  runId,
  shownWindows,
  stallSaves,
  start,
  titleBarOf,
  type Which,
  WINDOW,
  windowOf,
} from './mac-window-support';

// T47 compact title bar setting toggle, window reopen, and save guard (#110, D39).

const RUN = runId();

test.afterEach(() => closeOpened());
test.afterAll(() => removeDataDirs());

test('the setting asks first, then reopens the windows with the other title bar; Cancel leaves them', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  const title = `Reopened ${RUN}`;
  const id = await newNote(page, title, `Still here ${RUN}.`);
  const window = await openNoteWindow(app, title);
  await window.locator('.note-top').getByTestId('keep-on-top').click();
  await expect.poll(() => onTop(app, 0)).toBe(true);
  const noteBounds = await boundsOf(app, 0);
  const titleTop = (view: Page) =>
    view.getByTestId('note-title').evaluate((element) => element.getBoundingClientRect().top);
  const compactTitleTop = await titleTop(window);
  const contentOffset = async (which: Which) =>
    (await windowOf(app, which)).evaluate(
      (target) => target.getContentBounds().y - target.getBounds().y,
    );
  const compactOffset = await contentOffset(0);
  const captureId = await app.evaluate(
    () => (globalThis as unknown as Hooks).penmossDesktop.captureWindow()!.webContents.id,
  );

  // Settings → Appearance → Compact title bar: on by default, this Mac's own.
  await chooseMenu(app, 'app.appearance');
  const setting = page.getByTestId('compact-title-bar');
  await expect(setting).toBeChecked();

  // Cancel: nothing changes and no window reopens.
  // (A click: Cancel puts the box back, so `uncheck` can find it unchanged and throw.)
  await answerDialog(app, 1);
  await setting.click();
  await expect.poll(() => askedSoFar(app)).toEqual(['Use the Standard Title Bar?']);
  await expect(setting).toBeChecked();
  await expect(setting).toBeEnabled();
  expect(page.isClosed()).toBe(false);
  expect(window.isClosed()).toBe(false);

  // Reopen: every main and note window closes and opens again with macOS's title bar.
  // (A click: the page closes before `uncheck` could read the box again.)
  await answerDialog(app, 0);
  await setting.click();
  await expect.poll(() => page.isClosed()).toBe(true);
  await expect.poll(() => window.isClosed()).toBe(true);
  const reopened = await shownWindows(app, 2);
  const main = reopened.find((view) => !WINDOW.test(view.url()))!;
  const note = reopened.find((view) => WINDOW.test(view.url()))!;
  // Where they were: Settings in the main window, the note in its window, pinned and in place.
  await expect(main).toHaveURL(/\/settings\/appearance$/);
  await expect(note).toHaveURL(`app://penmoss/window/notes/${id}`);
  await expect(note.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  expect(await boundsOf(app, 0)).toEqual(noteBounds);
  expect(await onTop(app, 0)).toBe(true);
  await expect(note.locator('.note-top').getByTestId('keep-on-top')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Input is no longer held.
  expect(
    await app.evaluate(() => (globalThis as unknown as Hooks).penmossDesktop.holdingInput()),
  ).toBe(false);
  // The other title bar: nothing left for the lights.
  expect(await titleBarOf(app, 'main')).toBe('native');
  expect(await titleBarOf(app, 0)).toBe('native');
  expect(await compactNow(main)).toBeNull();
  expect(await compactNow(note)).toBeNull();
  expect(await region(note, '.note-top')).not.toBe('drag');
  await expect(main.getByTestId('compact-title-bar')).not.toBeChecked();
  // The note sits where it did inside the page: on a Mac the window's own title bar now comes
  // above it, so in a compact window it starts that much higher (A722). That bar is macOS's
  // height, not Penmoss's (28 px before macOS 26, 32 px since): measured on a plain window.
  expect(await titleTop(note)).toBe(compactTitleTop);
  if (mac) {
    const macTitleBar = await app.evaluate(({ BrowserWindow }) => {
      const probe = new BrowserWindow({ show: false, width: 400, height: 300 });
      const height = probe.getContentBounds().y - probe.getBounds().y;
      probe.destroy();
      return height;
    });
    expect(macTitleBar).toBeGreaterThanOrEqual(28);
    expect((await contentOffset(0)) - compactOffset).toBe(macTitleBar);
  } else expect(await contentOffset(0)).toBe(compactOffset);
  // Kept for this Mac only, beside the hotkey.
  const preferences = JSON.parse(
    readFileSync(join(launched.userData, 'preferences.json'), 'utf8'),
  ) as Record<string, unknown>;
  expect(preferences['compactTitleBar']).toBe(false);
  // The capture window is never reopened.
  expect(
    await app.evaluate(
      () => (globalThis as unknown as Hooks).penmossDesktop.captureWindow()!.webContents.id,
    ),
  ).toBe(captureId);

  // And back: compact again.
  await main.getByTestId('compact-title-bar').click();
  await expect.poll(() => main.isClosed()).toBe(true);
  const back = await shownWindows(app, 2);
  const mainAgain = back.find((view) => !WINDOW.test(view.url()))!;
  await expect.poll(() => compactNow(mainAgain)).toBe('compact');
  expect(await askedSoFar(app)).toEqual([
    'Use the Standard Title Bar?',
    'Use the Standard Title Bar?',
    'Use the Compact Title Bar?',
  ]);
});

test('reopening never loses what was just typed, and stops when a window cannot save', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  const title = `Typed then reopened ${RUN}`;
  const id = await newNote(page, title, `First ${RUN}.`);
  const window = await openNoteWindow(app, title);
  await chooseMenu(app, 'app.appearance');
  const setting = page.getByTestId('compact-title-bar');
  await expect(setting).toBeChecked();
  await answerDialog(app, 0);

  // A window whose save never answers: after 3 s nothing changes, and a dialog says why.
  await stallSaves(app, 0, true);
  await setting.uncheck();
  await expect
    .poll(() => askedSoFar(app), { timeout: 10_000 })
    .toEqual(['Use the Standard Title Bar?', 'The Title Bar Was Not Changed']);
  await expect(setting).toBeChecked();
  expect(window.isClosed()).toBe(false);
  expect(await titleBarOf(app, 0)).toBe('compact');
  expect(
    await app.evaluate(() => (globalThis as unknown as Hooks).penmossDesktop.holdingInput()),
  ).toBe(false);
  expect(() => readFileSync(join(launched.userData, 'preferences.json'), 'utf8')).not.toThrow();
  expect(
    (
      JSON.parse(readFileSync(join(launched.userData, 'preferences.json'), 'utf8')) as Record<
        string,
        unknown
      >
    )['compactTitleBar'],
  ).toBeUndefined();
  await stallSaves(app, 0, false);

  // Typing in the note window, then the setting at once: the words are there after it reopens.
  await body(window).click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type(` Typed just before ${RUN}.`);
  await setting.click();
  await expect.poll(() => window.isClosed()).toBe(true);
  const reopened = await shownWindows(app, 2);
  const note = reopened.find((view) => WINDOW.test(view.url()))!;
  await expect(note).toHaveURL(`app://penmoss/window/notes/${id}`);
  await expect(body(note)).toHaveText(`First ${RUN}. Typed just before ${RUN}.`);
  expect(await titleBarOf(app, 0)).toBe('native');
});
