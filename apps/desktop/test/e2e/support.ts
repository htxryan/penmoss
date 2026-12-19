/**
 * Launching the Mac app under Playwright (`_electron`) (T29, T59). There is no Penmoss server:
 * notes live in git notebooks, on bare repositories on this machine (`gitNotebook`). Each launch
 * gets its own data directory unless one is passed, so a test can quit and launch again on the
 * same replica.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
// The page's `window.penmossDesktop` (types only).
import type {} from '../../../web/src/desktop/bridge';
import { refuseOnMacHost } from './host-guard';

export const DESKTOP = fileURLToPath(new URL('../..', import.meta.url));
export const ULID = /\/notes\/([0-9A-HJKMNP-TV-Z]{26})$/;

/**
 * No network at all, from the first request: every connection goes to a
 * proxy nobody listens on (loopback included), and no name resolves.
 */
const OFFLINE_ARGS = [
  '--proxy-server=http://127.0.0.1:9',
  '--proxy-bypass-list=<-loopback>',
  '--host-resolver-rules=MAP * ~NOTFOUND',
];

const dirs: string[] = [];
let sharedGitConfig: string | null = null;

/** A git config for the app's git: a committer, and no signing (written once per run). */
function gitConfig(): string {
  if (sharedGitConfig) return sharedGitConfig;
  const file = join(mkdtempSync(join(tmpdir(), 'penmoss-gitconfig-')), 'gitconfig');
  writeFileSync(
    file,
    [
      '[user]',
      '  name = Ryan on the Mac',
      '  email = ryan@example.invalid',
      '[commit]',
      '  gpgSign = false',
      '',
    ].join('\n'),
  );
  sharedGitConfig = file;
  return file;
}

export function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'penmoss-desktop-'));
  dirs.push(dir);
  return dir;
}

/** Removes the data directories this run made (/tmp is RAM-backed on the worker). */
export function removeDataDirs(): void {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export interface Launched {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly userData: string;
  readonly errors: string[];
  /** Where the stand-in owner check reads its answer and logs its reasons (`answerChecks`). */
  readonly authDir: string;
  /**
   * The launch's `~/.penmoss` (`PENMOSS_HOME`): usage analytics' answer (`analytics.json`) and
   * record (`analytics/events.db`), shared with the CLI a spec runs with the same home (PEN-137).
   */
  readonly home: string;
  /** The launch's log folder (`PENMOSS_LOG_DIR`): `penmoss.log` and its rotated files. */
  readonly logDir: string;
}

/**
 * Usage analytics' answer as a launch starts (PEN-137): `ask` leaves none, so the first run's last
 * step (or, with a notebook, the one-time dialog) asks; `yes` and `no` answer before the launch.
 * Every launch but the ones that ask is answered No, so no spec meets the question unasked.
 */
export type AnalyticsAnswer = 'ask' | 'yes' | 'no';

/** A stand-in endpoint nobody listens on: without a spec's own, nothing is ever sent anywhere. */
const NO_ANALYTICS_ENDPOINT = 'http://127.0.0.1:9';

/** Writes `home`'s analytics.json with `answer`, unless it has one (a launch again keeps it). */
export function answerAnalytics(home: string, answer: AnalyticsAnswer): void {
  const file = join(home, 'analytics.json');
  if (answer === 'ask' || existsSync(file)) return;
  mkdirSync(home, { recursive: true });
  const now = Date.now();
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        v: 1,
        consent: answer,
        install: randomBytes(16).toString('hex'),
        answeredAt: now,
        askedVersion: null,
        sharingSince: answer === 'yes' ? now : null,
        limits: {},
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
}

/** Writes `userData`'s ai-keys.json saying the first run asked, unless it has one. */
function answerAiQuestion(userData: string): void {
  const file = join(userData, 'ai-keys.json');
  if (existsSync(file)) return;
  mkdirSync(userData, { recursive: true });
  writeFileSync(file, `${JSON.stringify({ asked: true })}\n`, { mode: 0o600 });
}

export async function launch(
  options: {
    userData?: string;
    offline?: boolean;
    args?: readonly string[];
    /**
     * xvfb has no keyring, so safeStorage falls back to Linux's fixed-key basic_text backend,
     * which the app refuses (sealing.ts). Tests let this unpackaged build accept it, so a git
     * notebook's token is kept; false shows the refusal.
     */
    basicTextStorage?: boolean;
    /**
     * The Mac's window behaviours (T46, T47; A725): keep on top and the compact title bar's
     * layout, as on a Mac. The window keeps Linux's frame under xvfb.
     */
    macWindow?: boolean;
    /**
     * Usage analytics' answer before the launch (PEN-137): `no` unless a spec says, so the
     * question only shows where a spec asks for it (`ask`). A stand-in endpoint goes in `env`
     * as `PENMOSS_ANALYTICS_URL` (an http origin on loopback); without one nothing is sent.
     */
    analytics?: AnalyticsAnswer;
    /**
     * AI Descriptions' first-run question (PEN-161): answered before the launch unless a spec
     * says `ask`, so no spec meets it unasked.
     */
    aiQuestion?: 'ask' | 'answered';
    /** More of the app's environment (another git config, T50; the fake GitHub, T57). */
    env?: Readonly<Record<string, string>>;
    /**
     * Proof mode records the window unless this is false: a launch that only sets the stage for
     * the one a proof is about (a notebook made before the build under test), so the recording
     * is that launch's.
     */
    record?: boolean;
  } = {},
): Promise<Launched> {
  refuseOnMacHost('Launching the Mac app for a test');
  const userData = options.userData ?? dataDir();
  const authDir = dataDir();
  // Each launch's own ~/.penmoss and log folder, beside its data, so a launch again with the same
  // data keeps them; this Mac's own are never touched (PEN-137).
  const home = options.env?.['PENMOSS_HOME'] ?? join(userData, 'penmoss-home');
  const logDir = options.env?.['PENMOSS_LOG_DIR'] ?? join(userData, 'logs');
  answerAnalytics(home, options.analytics ?? 'no');
  if (options.aiQuestion !== 'ask') answerAiQuestion(userData);
  // Proof mode (`task proof:mac`): the main window is recorded.
  const proof = process.env['PENMOSS_PROOF'] === '1' && options.record !== false;
  const app = await _electron.launch({
    args: [DESKTOP, ...(options.offline ? OFFLINE_ARGS : []), ...(options.args ?? [])],
    env: {
      ...process.env,
      PENMOSS_USER_DATA: userData,
      // Who git notebooks commit as, isolated from this machine's own git config (T50, A853).
      PENMOSS_TEST_GIT_CONFIG: gitConfig(),
      // The Mac's owner check needs macOS: a script stands in for it, run the same way (A504).
      PENMOSS_TEST_AUTH_HELPER: join(DESKTOP, 'test', 'e2e', 'fake-owner-check.sh'),
      PENMOSS_TEST_AUTH_DIR: authDir,
      ...(options.basicTextStorage === false ? {} : { PENMOSS_TEST_BASIC_TEXT_STORAGE: '1' }),
      ...(options.macWindow ? { PENMOSS_TEST_MAC_WINDOW: '1' } : {}),
      // Search by meaning's service (T76) only where a spec asks for it (meaning.spec.ts), so no
      // launch downloads the model or indexes in this Mac's ~/.penmoss.
      PENMOSS_TEST_MEANING: 'off',
      PENMOSS_HOME: home,
      PENMOSS_LOG_DIR: logDir,
      PENMOSS_ANALYTICS_URL: NO_ANALYTICS_ENDPOINT,
      ...options.env,
    },
  });
  const page = await mainPage(app);
  if (proof) await recordWindow(app, page);
  const errors = collectErrors(page, options.offline ?? false);
  return { app, page, userData, errors, authDir, home, logDir };
}

/**
 * Proof mode: records the main window through Chromium's screencast, frames as JPEGs, and when
 * the app closes or quits attaches a last screenshot and the frames, under the names the proof
 * reads from Playwright's report (it makes the frames into the video). Not `recordVideo`: in the
 * test VM that keeps the window from ever loading.
 */
async function recordWindow(app: ElectronApplication, page: Page): Promise<void> {
  const info = test.info();
  const dir = info.outputPath(`frames-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  const frames: { file: string; at: number }[] = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = `${String(frames.length).padStart(5, '0')}.jpg`;
    writeFileSync(join(dir, file), Buffer.from(data, 'base64'));
    frames.push({ file, at: metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80 });
  let attached = false;
  const attach = async () => {
    if (attached || frames.length === 0) return;
    attached = true;
    await info
      .attach('video-frames', {
        body: JSON.stringify({ dir, frames }),
        contentType: 'application/json',
      })
      .catch(() => undefined);
  };
  // A test that quits with ⌘Q closes the window without app.close.
  page.on('close', () => void attach());
  const close = app.close.bind(app);
  app.close = async () => {
    if (!page.isClosed()) {
      const shot = info.outputPath('screenshot.png');
      await page.screenshot({ path: shot }).catch(() => undefined);
      await info
        .attach('screenshot', { path: shot, contentType: 'image/png' })
        .catch(() => undefined);
      await cdp.send('Page.stopScreencast').catch(() => undefined);
    }
    await attach();
    await close();
  };
}

/**
 * Holds what is on screen for a Mac proof's recording (`task proof:mac`, F7), so its video shows
 * it. A routine run waits for nothing: no assertion may depend on this wait. One that does (a
 * check that something didn't happen) keeps its own `waitForTimeout` (A1520).
 */
export async function holdForProof(page: Page, ms = 2_000): Promise<void> {
  if (process.env['PENMOSS_PROOF'] === '1') await page.waitForTimeout(ms);
}

/** How the stand-in owner check answers from now on: as the owner confirming, or not. */
export function answerChecks(
  { authDir }: Pick<Launched, 'authDir'>,
  answer: 'confirm' | 'refuse' | 'unavailable',
): void {
  writeFileSync(join(authDir, 'answer'), { confirm: '0', refuse: '1', unavailable: '2' }[answer]);
}

/** The reasons the owner check was asked with, in order (macOS shows “Penmoss is trying to …”). */
export function checksAsked({ authDir }: Pick<Launched, 'authDir'>): string[] {
  try {
    return readFileSync(join(authDir, 'asked'), 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** Console errors and page errors, except refused requests while offline. */
export function collectErrors(page: Page, offline: boolean): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (offline && /net::|WebSocket|Failed to fetch|ERR_/.test(message.text())) return;
    // Chromium's "Failed to load resource" names no address: add it, so a failure says which
    // request it was (T39 pass 3).
    const at = message.location().url;
    errors.push(
      /^Failed to load resource/.test(message.text()) && at
        ? `${message.text()} (${at})`
        : message.text(),
    );
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function windowAt(app: ElectronApplication, capture: boolean): Promise<Page> {
  // A window has no URL until it starts loading (sooner seen while recording video, F7): skip it.
  const find = () =>
    app
      .windows()
      .find(
        (page) =>
          !['', 'about:blank'].includes(page.url()) && page.url().endsWith('/capture') === capture,
      ) ?? null;
  await expect.poll(() => find() !== null, { timeout: 20_000 }).toBe(true);
  return find()!;
}

const mainPage = (app: ElectronApplication) => windowAt(app, false);
export const capturePage = (app: ElectronApplication) => windowAt(app, true);

/** The main process's test hooks (main.ts, `penmossDesktop`). */
interface MainHooks {
  penmossDesktop: { mainWindow(): Electron.BrowserWindow | null };
}

/**
 * Runs `code` in the main window's page as a page script would, with or
 * without a user gesture behind it (`executeJavaScript`). The main window is
 * found through the main process, not by title: pages set their own titles.
 */
export function runInMainPage(
  app: ElectronApplication,
  code: string,
  gesture: boolean,
): Promise<unknown> {
  return app.evaluate(
    (_electron, [script, withGesture]) =>
      (globalThis as unknown as MainHooks).penmossDesktop
        .mainWindow()!
        .webContents.executeJavaScript(script, withGesture) as Promise<unknown>,
    [code, gesture] as const,
  );
}

/**
 * The main window's bounds (or sets them). Set only once the app has shown the window: it opens
 * hidden and shows on `ready-to-show`, and macOS fits a window to its screen as it first shows, so
 * bounds set before then could be undone (on the test VM's old 1024 × 768 screen, 1280 wide went
 * back to 1024 about half the time, and the note's column was narrower than the test expected).
 * A size the screen cannot hold fails here, not later as a narrower layout.
 */
export async function mainBounds(
  app: ElectronApplication,
  set?: { x: number; y: number; width: number; height: number },
): Promise<Electron.Rectangle> {
  const { bounds, workArea } = await app.evaluate(async ({ screen }, wanted) => {
    const window = (globalThis as unknown as MainHooks).penmossDesktop.mainWindow()!;
    if (wanted) {
      if (!window.isVisible())
        await new Promise<void>((shown) => window.once('show', () => shown()));
      window.setBounds(wanted);
    }
    const bounds = window.getBounds();
    return { bounds, workArea: screen.getDisplayMatching(bounds).workArea };
  }, set);
  // The position may move below the menu bar; the size must be what was asked for.
  if (set && (bounds.width !== set.width || bounds.height !== set.height)) {
    throw new Error(
      `The main window is ${bounds.width} × ${bounds.height}, not the ${set.width} × ${set.height} ` +
        `asked for: its screen's work area is ${workArea.width} × ${workArea.height} ` +
        '(the test VM: PENMOSS_VM_DISPLAY, docs/ci.md §8).',
    );
  }
  return bounds;
}

export const body = (page: Page) => page.getByTestId('note-body').locator('.ProseMirror');

/** New Note's shortcut: ⌥⌘N on a Mac, Alt+N elsewhere. */
export const NEW_NOTE = process.platform === 'darwin' ? 'Meta+Alt+KeyN' : 'Alt+KeyN';

/**
 * Makes a note with New Note's shortcut and types its title, then `text` (each line a paragraph)
 * when given, and waits until the body shows its last line. Gives the note's id.
 */
export async function newNote(page: Page, title: string, text?: string): Promise<string> {
  const before = ULID.exec(new URL(page.url()).pathname)?.[1];
  await expect(page.locator('button[data-command="note.new"]').first()).toBeVisible();
  await page.keyboard.press(NEW_NOTE);
  if (before) await expect(page).not.toHaveURL(new RegExp(before));
  await expect(page).toHaveURL(ULID);
  const titleField = page.getByTestId('note-title');
  await expect(titleField).toBeFocused();
  await expect(titleField).toHaveValue('');
  await page.keyboard.type(title);
  await expect(titleField).toHaveValue(title);
  if (text !== undefined) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(text);
    await expect(body(page)).toContainText(text.split('\n').at(-1) ?? '');
  }
  return ULID.exec(new URL(page.url()).pathname)?.[1] ?? '';
}

/** Goes to a path inside the app, as a link does (no reload). */
export const go = (page: Page, path: string) =>
  page.evaluate((to) => {
    window.history.pushState(null, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);

/**
 * Turns on Penmoss's own plugins in Settings → Plugins, each asking first: a notebook made here
 * has every one off until it's turned on (A1953). Comes back to Home.
 */
export async function turnOnPlugins(page: Page, ids: readonly string[]): Promise<void> {
  await go(page, '/settings/plugins');
  for (const id of ids) {
    const toggle = page.getByTestId(`plugin-row-${id}`).getByTestId('plugin-switch');
    await expect(toggle).toBeVisible({ timeout: 30_000 });
    if (!(await toggle.isChecked())) {
      await toggle.click();
      await page.getByRole('dialog').getByRole('button', { name: 'Turn On' }).click();
    }
    await expect(toggle).toBeChecked();
  }
  await go(page, '/');
}

/** A bare repository on this machine, standing in for a private GitHub repository. */
export function bareRepository(): string {
  const remote = join(dataDir(), 'notes.git');
  execFileSync('git', ['init', '--bare', '--quiet', '--initial-branch=main', remote]);
  return remote;
}

export interface GitNotebook {
  readonly name: string;
  readonly remote: string;
}

/**
 * Makes a git notebook on a new bare repository, as Ryan does in Settings → Notebooks (one on
 * this machine syncs without a check, D51), and waits until it has synced; then goes back to the
 * app's start. The notes the test makes are in it (T59: there is no other source).
 */
export async function gitNotebook(
  launched: Pick<Launched, 'page' | 'authDir'>,
  name = 'Notes',
): Promise<GitNotebook> {
  const { page } = launched;
  const remote = bareRepository();
  // With no notebook yet the app shows only the first-run screen and its Add form (T59, A1030);
  // after that, the form is in Settings.
  await go(page, '/');
  const firstRun = page.getByTestId('first-run');
  await expect(firstRun.or(page.locator('#app-sidebar')).first()).toBeVisible({ timeout: 30_000 });
  const first = await firstRun.isVisible();
  if (!first) await go(page, '/settings/git-notebooks');
  const settings = first ? firstRun : page.getByTestId('git-notebooks-settings');
  await expect(settings).toBeVisible();
  // The first run's Paste a URL, then Name Your Notebook (First Run C, Ryan's review of #192);
  // later, the same screens from Add Notebook… under the list (A1562).
  if (first) {
    await firstRunPasteUrl(page, `file://${remote}`);
    await firstRunName(page, name);
    await expect(notebookSection(page, name)).toBeVisible({ timeout: 30_000 });
  } else {
    await addNotebookPasteUrl(page, `file://${remote}`, name);
  }
  await notebookSynced(page, name);
  await go(page, '/');
  await expect(notebookSection(page, name)).toBeVisible();
  return { name, remote };
}

/**
 * The first run's way to a repository on this machine (First Run C): Get Started, Start a New
 * Notebook, Paste a URL, the address, Continue. A remote that holds a notebook opens it (no name
 * asked); one that holds none goes on to Name Your Notebook (`firstRunName`).
 */
export async function firstRunPasteUrl(page: Page, remote: string): Promise<void> {
  const firstRun = page.getByTestId('first-run');
  await expect(firstRun).toBeVisible({ timeout: 30_000 });
  await firstRun.getByTestId('first-run-start').click();
  await firstRun.getByTestId('first-run-continue').click();
  await firstRun.getByTestId('first-run-way-url').click();
  await firstRun.getByTestId('first-run-continue').click();
  await firstRun.getByTestId('first-run-url-input').fill(remote);
  await firstRun.getByTestId('first-run-continue').click();
}

/**
 * Settings → All Notebooks → Add Notebook… (A1562): the first run's screens in a sheet, from
 * Create or Open Notebook. Paste a URL, the address, Continue, then the name when the remote holds
 * no notebook. Once the notebook is set up (its first sync), the sheet closes on its page.
 */
export async function addNotebookPasteUrl(
  page: Page,
  remote: string,
  name?: string,
): Promise<Locator> {
  const settings = page.getByTestId('git-notebooks-settings');
  await expect(settings).toBeVisible();
  await settings.getByTestId('git-add-open').click();
  const sheet = page.getByTestId('add-notebook');
  await sheet.getByTestId('first-run-continue').click();
  await sheet.getByTestId('first-run-way-url').click();
  await sheet.getByTestId('first-run-continue').click();
  await sheet.getByTestId('first-run-url-input').fill(remote);
  await sheet.getByTestId('first-run-continue').click();
  if (name) await firstRunName(page, name);
  await expect(sheet).toHaveCount(0, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/settings\/git-notebooks\/[0-9A-Z]{26}$/);
  return settings;
}

/** The first run's Name Your Notebook: the name, then Make Notebook. */
export async function firstRunName(page: Page, name: string): Promise<void> {
  const field = page.getByTestId('first-run-name-input');
  await expect(field).toBeVisible({ timeout: 30_000 });
  await field.fill(name);
  await page.getByTestId('first-run-make').click();
}

/** The notebook's section in the sidebar. */
export const notebookSection = (page: Page, name: string) =>
  page.getByTestId('source-section').filter({
    has: page.locator('.sb-section-name', { hasText: name }),
  });

/** Waits until the notebook's row in Settings → Notebooks says it has synced. */
async function notebookSynced(page: Page, name: string): Promise<void> {
  const back = page.url();
  if (!back.endsWith('/settings/git-notebooks')) await go(page, '/settings/git-notebooks');
  const row = page.getByTestId('git-notebook-row').filter({ hasText: name });
  await expect(row).toHaveAttribute('data-phase', 'synced', { timeout: 30_000 });
  if (!back.endsWith('/settings/git-notebooks')) await go(page, new URL(back).pathname);
}

/** The rendered markdown files on a bare repository's main branch. */
export function repositoryFiles(remote: string): string[] {
  try {
    return execFileSync('git', ['-C', remote, 'ls-tree', '-r', '--name-only', 'main'], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** A file on a bare repository's main branch. */
export const repositoryFile = (remote: string, path: string) =>
  execFileSync('git', ['-C', remote, 'show', `main:${path}`], { encoding: 'utf8' });
