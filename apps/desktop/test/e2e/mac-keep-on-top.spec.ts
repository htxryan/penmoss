import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitNotebook, newNote, removeDataDirs } from './support';
import {
  chooseMenu,
  closeOpened,
  focus,
  fromPalette,
  type Hooks,
  onTop,
  openNoteWindow,
  quit,
  runId,
  start,
  ticked,
  windowOf,
} from './mac-window-support';

// T46 keep on top (#109, D38, A720, A721).

const RUN = runId();

test.afterEach(() => closeOpened());
test.afterAll(() => removeDataDirs());

test('keep on top: the menu, the command and the pin stay in step per window; the main window remembers it', async () => {
  const launched = await start();
  const { app, page } = launched;
  await gitNotebook(launched);
  const title = `Pinned ${RUN}`;
  await newNote(page, title, `Keep me in sight ${RUN}.`);

  // The pin is in the main window's sidebar header; nothing is pinned yet.
  const pin = page.locator('.sb-head').getByTestId('keep-on-top');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  expect(await onTop(app, 'main')).toBe(false);
  await expect.poll(() => ticked(app)).toBe(false);

  // The pin button.
  await pin.click();
  await expect.poll(() => onTop(app, 'main')).toBe(true);
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => ticked(app)).toBe(true);
  // View → Keep on top.
  await chooseMenu(app, 'window.keepOnTop');
  await expect.poll(() => onTop(app, 'main')).toBe(false);
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => ticked(app)).toBe(false);
  // The command, from the palette.
  await fromPalette(page, 'keep on top', 'Keep on Top');
  await expect.poll(() => onTop(app, 'main')).toBe(true);
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => ticked(app)).toBe(true);

  // A note window starts unpinned, with its own pin in its top bar (A721).
  const window = await openNoteWindow(app, title);
  const windowPin = window.locator('.note-top').getByTestId('keep-on-top');
  await expect(windowPin).toHaveAttribute('aria-pressed', 'false');
  expect(await onTop(app, 0)).toBe(false);
  // The menu's tick is the window in front's.
  await focus(app, 0);
  await expect.poll(() => ticked(app)).toBe(false);
  await windowPin.click();
  await expect.poll(() => onTop(app, 0)).toBe(true);
  await expect(windowPin).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => ticked(app)).toBe(true);
  // View → Keep on top acts on the window in front, not the main window.
  await chooseMenu(app, 'window.keepOnTop');
  await expect.poll(() => onTop(app, 0)).toBe(false);
  await expect(windowPin).toHaveAttribute('aria-pressed', 'false');
  expect(await onTop(app, 'main')).toBe(true);
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await focus(app, 'main');
  await expect.poll(() => ticked(app)).toBe(true);
  // A narrow note window hides its top bar: the pin is in its app bar.
  await (await windowOf(app, 0)).evaluate((target) => target.setBounds({ width: 600 }));
  const narrowPin = window.locator('.app-bar').getByTestId('keep-on-top');
  await expect(narrowPin).toBeVisible();
  await expect(narrowPin).toHaveAttribute('aria-pressed', 'false');
  // Pinned again before quitting: note windows are never restored, pinned or not.
  await focus(app, 0);
  await narrowPin.click();
  await expect.poll(() => onTop(app, 0)).toBe(true);
  await expect(narrowPin).toHaveAttribute('aria-pressed', 'true');

  // The main window's pin is in window-state.json, and survives a relaunch (A721).
  const state = JSON.parse(
    readFileSync(join(launched.userData, 'window-state.json'), 'utf8'),
  ) as Record<string, unknown>;
  expect(state['keepOnTop']).toBe(true);
  expect(launched.errors).toEqual([]);
  await quit(launched);

  const again = await start({ userData: launched.userData });
  await expect(again.page.locator('.sb-head').getByTestId('keep-on-top')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await onTop(again.app, 'main')).toBe(true);
  expect(
    await again.app.evaluate(
      () => (globalThis as unknown as Hooks).penmossDesktop.noteWindows().length,
    ),
  ).toBe(0);
  // Unpinned, it stays unpinned after the next relaunch.
  await again.page.locator('.sb-head').getByTestId('keep-on-top').click();
  await expect.poll(() => onTop(again.app, 'main')).toBe(false);
  await quit(again);
  const third = await start({ userData: launched.userData });
  await expect(third.page.locator('.sb-head').getByTestId('keep-on-top')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(await onTop(third.app, 'main')).toBe(false);
});
