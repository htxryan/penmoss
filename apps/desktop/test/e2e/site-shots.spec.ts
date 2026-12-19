/**
 * penmoss.app's Mac screenshots (A1797): the real Mac app, built from this checkout, in the test
 * VM (never on this screen, W10), each shot its whole window as macOS draws it, title bar and
 * traffic lights included (`screencapture -l`, no shadow). The demo notebook is the one the web
 * and Android shots use, played by site/scripts/screenshots.spec.ts into
 * site/.mac-shots/demo.git (with its notes' ids beside it) by site/scripts/screenshots.mjs, which
 * runs this with `--config site-shots.config.ts` and makes the PNGs into site/public/img.
 *
 * Every shot is taken in light and dark, with the window at 1440 × 900 points (2880 × 1800
 * pixels on the VM's HiDPI screen), into test-results/site-shots/.
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { body, dataDir, DESKTOP, firstRunPasteUrl, go, launch, mainBounds } from './support';

const SITE = join(DESKTOP, '..', '..', 'site');
const REPO = join(SITE, '.mac-shots', 'demo.git');
const OUT = join(DESKTOP, 'test-results', 'site-shots');

interface Demo {
  readonly name: string;
  readonly timeZone: string;
  readonly now: string;
}
const demo = JSON.parse(readFileSync(join(SITE, 'demo', 'notebook.json'), 'utf8')) as Demo;

/** The window's id for `screencapture -l`: Electron's media source id is `window:<id>:0`. */
async function windowId(app: ElectronApplication): Promise<string> {
  const source = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((window) => window.isVisible())!
      .getMediaSourceId(),
  );
  return source.split(':')[1]!;
}

/** The app has drawn everything: fonts, diagrams, no transition running. */
async function still(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
}

/** The whole window, as macOS draws it, once two captures in a row are the same. */
async function shot(app: ElectronApplication, page: Page, name: string): Promise<void> {
  await still(page);
  mkdirSync(OUT, { recursive: true });
  const id = await windowId(app);
  const file = join(OUT, `${name}.png`);
  const next = join(OUT, `${name}.next.png`);
  execFileSync('screencapture', ['-x', '-o', `-l${id}`, file]);
  for (let tries = 0; ; tries++) {
    await page.waitForTimeout(300);
    execFileSync('screencapture', ['-x', '-o', `-l${id}`, next]);
    if (readFileSync(next).equals(readFileSync(file))) break;
    if (tries > 20) throw new Error(`${name} never settled.`);
    renameSync(next, file);
  }
  rmSync(next, { force: true });
}

const view = (page: Page) => page.getByTestId('note-view');

async function openNote(page: Page, id: string): Promise<void> {
  await go(page, `/notes/${id}`);
  await expect(view(page)).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.getByTestId('section-sync').first()).toHaveAttribute('data-state', 'synced', {
    timeout: 40_000,
  });
}

/** Closes the note's side panel (Metadata, History, …) when it is open. */
async function closePanel(page: Page): Promise<void> {
  const close = page.getByTestId('note-panel-close');
  if (await close.isVisible()) await close.click();
  await expect(close).toHaveCount(0);
}

/** Runs a palette command by its title. */
async function runCommand(page: Page, title: string): Promise<void> {
  await page.keyboard.press('Meta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox').fill(title);
  await expect(palette.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

/** The pointer rests on the empty middle of the title bar, where it lights nothing up. */
const rest = (page: Page) => page.mouse.move(1100, 22);

for (const scheme of ['light', 'dark'] as const) {
  test(`the Mac's site screenshots, ${scheme}`, async () => {
    test.setTimeout(600_000);
    test.skip(!existsSync(REPO), 'Only for site/scripts/screenshots.mjs.');
    const ids = JSON.parse(readFileSync(`${REPO}.ids.json`, 'utf8')) as Record<string, string>;
    const id = (title: string) => {
      const found = ids[title];
      if (!found) throw new Error(`No note ${title} in the demo.`);
      return found;
    };
    const remote = join(dataDir(), 'demo.git');
    cpSync(REPO, remote, { recursive: true });

    // Scroll bars only while scrolling, as on a Mac with a trackpad.
    execFileSync('defaults', ['write', '-g', 'AppleShowScrollBars', '-string', 'WhenScrolling']);
    const launched = await launch({ macWindow: true, env: { TZ: demo.timeZone } });
    const { app, page } = launched;
    // The demo's clock, so "today" is its today.
    await app.context().clock.install({ time: new Date(demo.now) });
    await page.reload();
    await firstRunPasteUrl(page, `file://${remote}`);
    await expect(page.locator('#app-sidebar')).toBeVisible({ timeout: 60_000 });
    await mainBounds(app, { x: 80, y: 60, width: 1440, height: 900 });
    // The scheme, as Settings → Appearance → Mode sets it (title bar and all).
    await go(page, '/settings/appearance');
    await page
      .getByTestId('theme-mode')
      .getByText(scheme === 'dark' ? 'Dark' : 'Light', { exact: true })
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-mode', scheme);

    // Hero: the project note, with its table, diagram and checklist.
    await openNote(page, id('Driftwood 0.4'));
    await closePanel(page);
    await expect(
      body(page).locator('.pm-diagram-output img.pm-diagram-picture').first(),
    ).toBeVisible({
      timeout: 15_000,
    });
    await rest(page);
    await shot(app, page, `hero-${scheme}`);

    // Journal: today's note, with the calendar.
    await openNote(page, id('2026-11-06'));
    await closePanel(page);
    await rest(page);
    await shot(app, page, `journal-${scheme}`);

    // History: the release notes, with the agent's edit chosen and its diff.
    await openNote(page, id('Release notes 0.4'));
    await page.getByTestId('note-tab-history').click();
    const panel = page.getByTestId('history-panel');
    await panel
      .getByRole('list', { name: 'Versions' })
      .getByRole('button', { name: /Claude Code/ })
      .click();
    await expect(
      panel.getByTestId('history-diff').locator('[data-op="add"]').first(),
    ).toBeVisible();
    await rest(page);
    await shot(app, page, `history-${scheme}`);
    await closePanel(page);

    // Editor: the design note, with the slash menu open on a new line at its end.
    await openNote(page, id('Feed parser design'));
    await closePanel(page);
    const paragraph = body(page).locator('p', { hasText: 'Articles are sorted newest first' });
    await paragraph.click();
    await paragraph.evaluate((p) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      range.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    await expect(page.getByRole('listbox', { name: 'Insert block' })).toBeVisible();
    await rest(page);
    await shot(app, page, `editor-${scheme}`);
    await page.keyboard.press('Escape');

    // Capture: today's note, with Quick Capture open on a thought and a link.
    await openNote(page, id('2026-11-06'));
    await closePanel(page);
    await runCommand(page, 'Quick Capture…');
    await expect(page.getByTestId('capture-form')).toBeVisible();
    await page.keyboard.type('Ask Sam about the RSS edge cases https://example.com/feeds');
    await rest(page);
    await shot(app, page, `capture-${scheme}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('capture-form')).toBeHidden();

    // Search: the project note, with Search Notes open on "offline".
    await openNote(page, id('Driftwood 0.4'));
    await closePanel(page);
    await runCommand(page, 'Search Notes…');
    await page.keyboard.type('offline');
    await expect(page.getByText('3 results', { exact: false })).toBeVisible();
    await rest(page);
    await shot(app, page, `search-${scheme}`);
    await page.keyboard.press('Escape');

    // First version: the project note's History, on its first version.
    await openNote(page, id('Driftwood 0.4'));
    await page.getByTestId('note-tab-history').click();
    await expect(
      page
        .getByTestId('history-panel')
        .getByTestId('history-diff')
        .locator('[data-op="add"]')
        .first(),
    ).toBeVisible();
    await rest(page);
    await shot(app, page, `first-version-${scheme}`);
    await closePanel(page);

    // Appearance: Settings, with the themes.
    await go(page, '/settings/appearance');
    await expect(page.getByRole('heading', { name: 'Appearance', level: 1 })).toBeVisible();
    await rest(page);
    await shot(app, page, `appearance-${scheme}`);

    // Quick Access: two notes pinned.
    await openNote(page, id('Driftwood 0.4'));
    await runCommand(page, 'Pin or Unpin from Quick Access');
    await openNote(page, id('Ideas for 0.5'));
    await runCommand(page, 'Pin or Unpin from Quick Access');
    await closePanel(page);
    await rest(page);
    await shot(app, page, `quick-access-${scheme}`);
    await runCommand(page, 'Pin or Unpin from Quick Access');
    await openNote(page, id('Driftwood 0.4'));
    await runCommand(page, 'Pin or Unpin from Quick Access');

    // Themes: the project note in Rosé Pine, with Switch Theme open.
    await openNote(page, id('Driftwood 0.4'));
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await runCommand(page, 'Switch Theme…');
    const picker = page.getByRole('dialog', { name: 'Switch Theme' });
    await picker.locator('[role="option"][data-theme-id="rose-pine"]').click();
    await expect(picker).toBeHidden();
    await runCommand(page, 'Switch Theme…');
    await expect(picker).toBeVisible();
    await rest(page);
    await shot(app, page, `themes-${scheme}`);

    await app.close();
  });
}
