import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { body, dataDir, launch, mainBounds, removeDataDirs, ULID, type Launched } from './support';

export const runId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
export const WINDOW = /^app:\/\/penmoss\/window\/notes\/[0-9A-HJKMNP-TV-Z]{26}$/;
export const mac = process.platform === 'darwin';
const NEW_NOTE = mac ? 'Meta+Alt+KeyN' : 'Alt+KeyN';
// The end of the note: ⌘↓ on a Mac, where ⌃End only scrolls (as the web suite's keys.ts).
export const DOC_END = mac ? 'Meta+ArrowDown' : 'Control+End';

export const opened: Launched[] = [];
export const hosts: Array<{ close(): Promise<void> }> = [];

let cliDir: string | null = null;
let cliBundle = '';

export function buildCliBundle(): void {
  cliDir = mkdtempSync(join(tmpdir(), 'penmoss-git-cli-'));
  cliBundle = join(cliDir, 'penmoss.js');
  const build = fileURLToPath(new URL('../../../../packages/cli/build.js', import.meta.url));
  execFileSync(process.execPath, [build, cliDir]);
}

export async function closeAll(): Promise<void> {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
  for (const host of hosts.splice(0)) await host.close();
}

export function cleanAll(): void {
  removeDataDirs();
  if (cliDir) {
    rmSync(cliDir, { recursive: true, force: true });
    cliDir = null;
  }
}

/** A bare repository on this machine, and a git config naming the committer. */
export function world() {
  const root = dataDir();
  const remote = join(root, 'notes.git');
  execFileSync('git', ['init', '--bare', '--quiet', '--initial-branch=main', remote]);
  const config = join(root, 'gitconfig');
  writeFileSync(
    config,
    [
      '[user]',
      '  name = Ryan on the Mac',
      '  email = ryan@example.invalid',
      '[commit]',
      '  gpgSign = false',
      '',
    ].join('\n'),
  );
  const home = join(root, 'cli-home');
  const env = {
    ...process.env,
    PENMOSS_HOME: home,
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: '1',
  };
  /** The CLI as another device on the same repository. */
  const cli = (args: readonly string[]) =>
    execFileSync(process.execPath, [cliBundle, ...args], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    });
  /** The rendered markdown files on the branch, as the repository has them. */
  const files = () =>
    execFileSync('git', ['-C', remote, 'ls-tree', '-r', '--name-only', 'main'], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean);
  const show = (path: string) =>
    execFileSync('git', ['-C', remote, 'show', `main:${path}`], { encoding: 'utf8' });
  return { root, remote, config, cli, files, show };
}

export async function start(config: string): Promise<Launched> {
  const launched = await launch({ env: { PENMOSS_TEST_GIT_CONFIG: config } });
  opened.push(launched);
  await mainBounds(launched.app, { x: 0, y: 0, width: 1200, height: 800 });
  return launched;
}

/** Chooses a menu item, once the page has put it in the menu (and it can be chosen). */
export async function chooseMenu(app: ElectronApplication, id: string) {
  await expect
    .poll(() =>
      app.evaluate(
        ({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.enabled ?? null,
        id,
      ),
    )
    .toBe(true);
  await app.evaluate(({ Menu }, itemId) => {
    (Menu.getApplicationMenu()?.getMenuItemById(itemId) as unknown as { click(): void }).click();
  }, id);
}

/** Closes the note window as ⌘W or its close button does: main asks it to store first (T29). */
export async function closeNoteWindow(app: ElectronApplication, window: Page) {
  await Promise.all([
    window.waitForEvent('close'),
    app.evaluate(() => {
      const [note] = (
        globalThis as unknown as { penmossDesktop: { noteWindows(): Electron.BrowserWindow[] } }
      ).penmossDesktop.noteWindows();
      note!.close();
    }),
  ]);
}

/** The main window in front again, as macOS tells it (xvfb has no window manager). */
export async function focusMain(app: ElectronApplication) {
  await app.evaluate(() => {
    (
      globalThis as unknown as { penmossDesktop: { mainWindow(): Electron.BrowserWindow } }
    ).penmossDesktop
      .mainWindow()
      .emit('focus');
  });
}

/** Every request and socket frame a window sends anywhere but the app itself, as text. */
export function recordOutsideTraffic(page: Page, into: string[]): void {
  page.on('request', (request) => {
    if (/^(app|blob|data):/.test(request.url())) return;
    into.push(`${request.method()} ${request.url()} ${request.postData() ?? ''}`);
  });
  page.on('websocket', (socket) => {
    into.push(`WS ${socket.url()}`);
    socket.on('framesent', (frame) => {
      const payload = frame.payload;
      into.push(typeof payload === 'string' ? payload : payload.toString('latin1'));
    });
  });
}

export async function newNote(page: Page, title: string, text: string): Promise<string> {
  const before = page.url();
  await page.keyboard.press(NEW_NOTE);
  await expect(page).not.toHaveURL(before);
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await page.keyboard.type(text);
  await expect(body(page)).toContainText(text);
  return ULID.exec(new URL(page.url()).pathname)![1]!;
}

export const section = (page: Page, name: string) =>
  page.getByTestId('source-section').filter({
    has: page.locator('.sb-section-name', { hasText: name }),
  });

/** The notebook's own page in Settings, from Notebooks' list (A1098). */
export async function notebookPage(page: Page, name: string) {
  await go(page, '/settings/git-notebooks');
  await page.getByTestId('git-notebook-row').filter({ hasText: name }).click();
  return page.getByTestId('git-notebook').filter({ hasText: name });
}

/** Sync now from the notebook's Settings page, then waits for "Synced" with nothing waiting. */
export async function syncNow(page: Page, name: string) {
  const card = await notebookPage(page, name);
  await card.getByTestId('git-sync-now').click();
  await expect(card.getByTestId('git-status')).toHaveAttribute('data-phase', 'synced', {
    timeout: 30_000,
  });
  await expect(card.getByTestId('git-status')).not.toContainText('waiting');
  return card;
}

export const gitNotebookCount = (app: ElectronApplication) =>
  app.evaluate(async () =>
    (
      globalThis as unknown as { penmossDesktop: { gitNotebooks(): Promise<unknown[]> } }
    ).penmossDesktop
      .gitNotebooks()
      .then((list) => list.length),
  );

export const go = (page: Page, path: string) =>
  page.evaluate((to) => {
    window.history.pushState(null, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
