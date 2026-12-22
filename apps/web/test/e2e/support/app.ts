/**
 * Helpers most specs share (web.md 4.3): the page's errors, a note's id from its URL, the note's
 * editor, a new note made from the keyboard, and a plugin turned on or off. A spec keeps its own
 * only where it differs.
 */
import { createRequire } from 'node:module';
import { expect, type Page, type Request } from '@playwright/test';
import { NEW_NOTE } from '../keys';

export type LayoutFindingKind =
  | 'overflow'
  | 'collapsed'
  | 'title-case'
  | 'unequal-choices'
  | 'touch-target'
  | 'bar-control'
  | 'type-role';

const { audit } = createRequire(import.meta.url)('../../../../../scripts/ui-audit.cjs') as {
  audit: (page: Page) => Promise<{
    findings: Array<{ kind: LayoutFindingKind; where: string; detail: string }>;
  }>;
};

/**
 * Checks the shared layout invariants from `scripts/ui-audit.cjs` (PEN-416): sideways overflow,
 * phone touch targets (>= 44 px), flush bar controls, and on-scale type roles.
 */
export async function expectCleanLayout(
  page: Page,
  where: string,
  kinds: readonly LayoutFindingKind[] = ['overflow', 'touch-target', 'bar-control', 'type-role'],
): Promise<void> {
  const wanted = new Set(kinds);
  const { findings } = await audit(page);
  const problems = findings
    .filter((finding) => wanted.has(finding.kind))
    .map((finding) => `${finding.kind}: ${finding.where} ${finding.detail}`);
  expect(problems, where).toEqual([]);
}

/** A note's page: its id in the path. */
export const ULID = /\/notes\/([0-9A-HJKMNP-TV-Z]{26})$/;

/**
 * Every error the page logs or throws, for a test to expect none of at its end. `expected`: the
 * console errors a test brings about on purpose (a refused socket, a fetch while offline).
 */
export function collectErrors(page: Page, expected?: RegExp): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !expected?.test(message.text())) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

/**
 * Holds the page still for `ms` while the proof records its video (`PENMOSS_PROOF=1`, `task
 * proof:web`), so a state shows long enough to see; no wait otherwise (A1528).
 * Never for a test's own timing: a check that nothing happens in a time waits on its own.
 */
export async function holdForProof(page: Page, ms: number): Promise<void> {
  if (process.env['PENMOSS_PROOF'] === '1') await page.waitForTimeout(ms);
}

/** How long the page asks for nothing before a screen counts as settled (`networkidle`'s own). */
const QUIET_MS = 500;

/** Resolves once `page` has had no request under way, of those made from now on, for QUIET_MS. */
function quiet(page: Page): Promise<void> {
  return new Promise((resolve) => {
    const open = new Set<Request>();
    let timer: NodeJS.Timeout | undefined;
    const settle = () => {
      clearTimeout(timer);
      if (open.size === 0) timer = setTimeout(done, QUIET_MS);
    };
    const started = (request: Request) => {
      open.add(request);
      settle();
    };
    const ended = (request: Request) => {
      if (open.delete(request)) settle();
    };
    const done = () => {
      page.off('request', started);
      page.off('requestfinished', ended);
      page.off('requestfailed', ended);
      resolve();
    };
    page.on('request', started);
    page.on('requestfinished', ended);
    page.on('requestfailed', ended);
    settle();
  });
}

/**
 * Shows `path`, settled: the page's first visit loads the app, and each later one moves inside
 * it, as a link does. For a test that tours many screens on one page.
 *
 * Never `page.goto` in such a tour (PEN-421). The dev server sends the app as about 1,000 modules,
 * so each load is about 1,000 requests, and after some 22,500 of them Chromium drops everything
 * the page has under way: the next load stays on "Opening Penmoss…" until the test times out. A
 * tour of 24 loads is right at that limit, so it fails only sometimes, and a longer timeout
 * doesn't help.
 */
export async function visit(page: Page, path: string): Promise<void> {
  if (page.url() === 'about:blank') {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    return;
  }
  const settled = quiet(page);
  await page.evaluate((to) => {
    window.history.pushState(null, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settled;
}

/** The open note's editor. */
export const body = (page: Page) => page.getByTestId('note-body').locator('.ProseMirror');

/**
 * A new note from the New Note key, once the app has drawn its New Note button: its title, then
 * `text` in its body. Returns its id.
 */
export async function newNote(page: Page, title: string, text: string): Promise<string> {
  await expect(page.locator('button[data-command="note.new"]').first()).toBeVisible();
  await page.keyboard.press(NEW_NOTE);
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await page.keyboard.type(text);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  return ULID.exec(new URL(page.url()).pathname)![1]!;
}

/**
 * Turns a plugin on (answering Turn On) or off in Settings → Plugins, and waits until its switch
 * says so. Penmoss's own start off in a new notebook too (A1953).
 */
export async function setPlugin(page: Page, id: string, on: boolean): Promise<void> {
  await page.goto('/settings/plugins');
  const toggle = page.getByTestId(`plugin-row-${id}`).getByTestId('plugin-switch');
  if ((await toggle.isChecked()) !== on) {
    await toggle.click();
    if (on) await page.getByRole('dialog').getByRole('button', { name: 'Turn On' }).click();
  }
  if (on) await expect(toggle).toBeChecked();
  else await expect(toggle).not.toBeChecked();
}
