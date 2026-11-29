import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { relayE2eGitHubPort } from '../../../../scripts/checkout-ports.mjs';
import { TAG_COUNT, TITLES } from './seed';

/**
 * The browser app end to end (PEN-20): the relay serves the Mac app's own screens at `/app`, and
 * a browser signs in, opens the notebook another device pushed, and uses it, at a phone's size
 * and a laptop's (the `phone` and `laptop` projects). Each screen passes the factory's UI audit
 * (tools/factory/sandbox/ui-audit.cjs): Title Case, nothing sticking out, no sideways scrolling,
 * equal answers, and no list squeezed to a sliver (A1717). Nothing here is the browser's own:
 * every screen and flow is the Mac app's, as a browser gets it from a relay.
 */
const { audit } = createRequire(import.meta.url)(
  '../../../../tools/factory/sandbox/ui-audit.cjs',
) as {
  audit: (
    page: Page,
  ) => Promise<{ findings: Array<{ kind: string; where: string; detail: string }> }>;
};

/**
 * Signs in and opens the app, as the owner does in a new browser: GitHub's sign-in (faked, so
 * it comes straight back), Is This Your Computer?, and, the first time, Welcome to Penmoss's
 * steps to open the notebook in the repository and the usage question.
 */
async function openApp(
  page: Page,
  computer: 'My Computer' | 'Shared Computer' = 'My Computer',
): Promise<void> {
  await page.goto('/app/');
  await page.getByRole('button', { name: computer }).click();
  const welcome = page.getByRole('button', { name: 'Get Started' });
  // The app: its sidebar's Search on a laptop, its bar's on a phone.
  const app = page.getByRole('button', { name: /^Search( Notes)?$/ }).first();
  await expect(welcome.or(app)).toBeVisible({ timeout: 30_000 });
  if (await welcome.isVisible()) {
    await welcome.click();
    await page.getByText('Open an Existing Notebook').click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByTestId('first-run-repo-pick').click();
    await page.getByRole('button', { name: 'Open Personal' }).click();
  }
  // The usage question, the first time, over the app.
  const share = page.getByRole('button', { name: 'Don’t Share' });
  await expect(share.or(app).first()).toBeVisible({ timeout: 60_000 });
  if (await share.isVisible()) await share.click();
  await expect(app).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** A screen of the app, once it has settled. */
async function visit(page: Page, path: string): Promise<void> {
  await page.goto(`/app${path}`);
  await expect(page.locator('#root')).not.toBeEmpty();
  await page.waitForLoadState('networkidle');
}

/** The id of a note in the notebook, by its title, from the app's own search. */
async function noteId(page: Page, title: string): Promise<string> {
  await visit(page, '/');
  await page
    .getByRole('button', { name: /^Search( Notes)?$/ })
    .first()
    .click();
  await page.keyboard.type(title);
  await page
    .getByRole('option', { name: new RegExp(title) })
    .first()
    .click();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
    timeout: 40_000,
  });
  const id = /\/notes\/([0-9A-Z]{26})/.exec(page.url())?.[1];
  expect(id).toBeTruthy();
  return id!;
}

test('every screen passes the UI audit, the Tags page showing its tags', async ({ page }) => {
  await openApp(page);
  const ids = {
    long: await noteId(page, TITLES.long),
    tasks: await noteId(page, TITLES.tasks),
    empty: await noteId(page, TITLES.empty),
  };
  const screens = [
    '/',
    `/notes/${ids.long}`,
    `/notes/${ids.tasks}`,
    `/notes/${ids.empty}`,
    '/tags',
    '/trash',
    '/graph',
    '/settings',
  ];
  await visit(page, '/settings');
  const sections = await page
    .getByRole('navigation', { name: 'Settings Sections' })
    .getByRole('link')
    .evaluateAll((links) =>
      links
        .map((link) => (link.getAttribute('href') ?? '').replace(/^\/app/, ''))
        .filter((href) => href.startsWith('/settings/')),
    );
  // The browser's own section is there, with the Mac's.
  expect(sections).toContain('/settings/this-browser');
  const found: string[] = [];
  for (const path of [...screens, ...sections]) {
    await visit(page, path);
    if (path.startsWith('/notes/')) {
      await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
        timeout: 40_000,
      });
    }
    const { findings } = await audit(page);
    found.push(...findings.map((each) => `${path} · ${each.kind}: ${each.where} ${each.detail}`));
  }
  expect(found).toEqual([]);

  // The Tags page lists every tag, its list as tall as the window lets it be (A1717).
  await visit(page, '/tags');
  await expect(page.getByTestId('tags-count')).toContainText(`${TAG_COUNT + 1} Tags`);
  const list = await page.getByTestId('tags-page-scroll').boundingBox();
  expect(list!.height).toBeGreaterThan(300);
  await expect(page.getByText('#topic0', { exact: true })).toBeVisible();
});

test('with no note open, a phone and a laptop show what the Mac shows: a dad joke', async ({
  page,
}) => {
  await openApp(page);
  await visit(page, '/');
  // The Mac app's empty state at every width (A1719), not a page of its own on a phone.
  await expect(page.getByTestId('empty-joke')).toBeVisible();
  await expect(page.getByTestId('empty-joke')).not.toHaveText('');
  await expect(page.getByTestId('empty-hint').first()).toBeVisible();
  await expect(page.getByTestId('phone-home')).toHaveCount(0);
});

test('a reload shows the notes kept in this browser, in their theme, before the sync ends', async ({
  page,
}) => {
  await openApp(page);
  await visit(page, '/settings/appearance');
  // The card around the theme's radio, as a person clicks it.
  await page
    .getByRole('radio', { name: /^Nord\b/ })
    .locator('xpath=..')
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'nord');
  // GitHub slow from now on, as on a phone's network: the first sync takes many seconds.
  const github = `http://127.0.0.1:${relayE2eGitHubPort()}`;
  await fetch(`${github}/__e2e/slow?ms=5000`, { method: 'POST' });
  try {
    await page.goto('/app/tags');
    // As the Mac shows its own copy at once (A1720): the tags, while the sync still runs.
    await expect(page.getByTestId('tags-count')).toContainText(`${TAG_COUNT + 1} Tags`, {
      timeout: 3000,
    });
    // The theme chosen stays from the first paint; it never falls back to the default.
    const themes = await page.evaluate(async () => {
      const seen = new Set<string>();
      for (let i = 0; i < 30; i++) {
        seen.add(document.documentElement.dataset['theme'] ?? '');
        await new Promise((done) => setTimeout(done, 100));
      }
      return [...seen];
    });
    expect(themes).toEqual(['nord']);
  } finally {
    await fetch(`${github}/__e2e/slow?ms=0`, { method: 'POST' });
  }
});

test('on a shared computer, a reload keeps the theme, and nothing outlives the tab', async ({
  page,
  context,
}) => {
  await openApp(page, 'Shared Computer');
  await visit(page, '/settings/appearance');
  await page
    .getByRole('radio', { name: /^Nord\b/ })
    .locator('xpath=..')
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'nord');
  // Each reload syncs the notebook again here (A1712): the theme chosen stays all the while.
  await page.reload();
  const themes = await page.evaluate(async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      seen.add(document.documentElement.dataset['theme'] ?? '');
      await new Promise((done) => setTimeout(done, 100));
    }
    return [...seen];
  });
  expect(themes).toEqual(['nord']);
  // The browser's own storage, as another page of the relay sees it, holds none of the app's
  // settings (A1720): they were in the tab's storage only.
  const other = await context.newPage();
  await other.goto('/notebooks');
  const kept = await other.evaluate(() => Object.keys(window.localStorage));
  expect(kept.filter((key) => key.startsWith('penmoss.'))).toEqual([]);
});

test('opening a note leaves its edit time as it was', async ({ page }, info) => {
  await openApp(page);
  const id = await noteId(page, TITLES.long);
  await visit(page, `/notes/${id}`);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
    timeout: 40_000,
  });
  // A sync after opening, as a browser's first look does.
  await page.waitForTimeout(5000);
  if (info.project.name === 'phone') {
    await page.getByTestId('note-actions').filter({ visible: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'View Metadata' }).click();
  }
  // Pushed by the other device on 29 October; nothing here has changed it.
  await expect(page.getByTestId('info-edited')).toHaveText(/^Oct 29\b/);
});
