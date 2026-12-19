import { expect, type Page, test } from './fixtures';
import { notebookMenuItem } from './notebook-actions';
import { collectErrors, ULID, holdForProof } from './support/app';

// T51 (web): the sidebar's shell and the app's navigation. Back and Forward through the app's own
// pages (A943); the shortcuts as one row of icons (A932); each source's sync state as a dot
// (A933); the Tags panel collapsing, remembered on this device (A934); the footer's icons
// (A935); and Settings, whose content alone scrolls (A942). On a git notebook (T59): its own
// Trash (`/trash?source=<id>`), its dot on its section's row, leading to Settings → Notebooks.

/** A git notebook's own Trash. */
const TRASH = /\/trash\?source=[0-9A-Z]{26}$/;
const RUN = `sn${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

async function newNote(page: Page, title: string, text = ''): Promise<string> {
  await page
    .getByRole('button', { name: /^New note/i })
    .first()
    .click();
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  if (text) await page.keyboard.type(text);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  return ULID.exec(new URL(page.url()).pathname)![1]!;
}

test('Back and Forward step through the app’s pages, greyed out at either end (A943)', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const back = page.getByTestId('app-back');
  const forward = page.getByTestId('app-forward');
  // A fresh page: nowhere to go either way.
  await expect(back).toBeDisabled();
  await expect(forward).toBeDisabled();
  await expect(back).toHaveAccessibleName('Back');
  await expect(forward).toHaveAccessibleName('Forward');

  // The first note takes the empty window's place: Home is in no tab's history (A1594).
  const id = await newNote(page, `Back ${RUN}`, 'Somewhere to come back to.');
  await expect(back).toBeDisabled();
  await page.getByTestId('open-graph').click();
  await expect(page).toHaveURL(/\/graph/);
  await expect(back).toBeEnabled();
  // The notebook's Trash, in its row's ⋯ (T53 item 4, R2-21).
  const trash = await notebookMenuItem(page, 'Trash');
  await expect(trash).toHaveAttribute('data-testid', /^(sidebar|section)-trash$/);
  await trash.click();
  await expect(page).toHaveURL(TRASH);
  await page.getByTestId('sidebar-settings').click();
  await expect(page).toHaveURL(/\/settings/);
  await page
    .getByRole('navigation', { name: 'Settings Sections' })
    .getByRole('link', { name: /^Sidebar$/i })
    .click();
  await expect(page).toHaveURL(/\/settings\/sidebar$/);
  await expect(forward).toBeDisabled();

  // Back, from Settings' own bar, through every page in turn.
  await back.click();
  await expect(page).not.toHaveURL(/\/settings\/sidebar$/);
  await expect(page).toHaveURL(/\/settings/);
  await expect(forward).toBeEnabled();
  await back.click();
  await expect(page).toHaveURL(TRASH);
  await back.click();
  await expect(page).toHaveURL(/\/graph/);
  await back.click();
  await expect(page).toHaveURL(new RegExp(`/notes/${id}$`));
  await expect(page.getByTestId('note-title')).toHaveValue(`Back ${RUN}`);

  // And Forward again, to the end.
  await forward.click();
  await expect(page).toHaveURL(/\/graph/);
  await forward.click();
  await expect(page).toHaveURL(TRASH);
  await forward.click();
  await forward.click();
  await expect(page).toHaveURL(/\/settings\/sidebar$/);
  await expect(forward).toBeDisabled();

  // The browser's own Back agrees: one history.
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$|\/settings\/appearance$/);
  await expect(forward).toBeEnabled();

  // Each button names itself, the active tab's page it goes to, and its keys (AC6).
  await back.hover();
  await expect(page.getByTestId('tooltip')).toHaveText(/^Back to .+ \(this tab\) \(.+\)$/);
  expect(errors).toEqual([]);
});

test('the sidebar: a row of shortcut icons, a sync dot, icons in the footer (A932, A933, A935)', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await newNote(page, `Dot ${RUN}`, 'Text.');
  const sidebar = page.getByRole('complementary', { name: 'Notes' });
  const tooltip = page.getByTestId('tooltip');

  // One row, New Note first (T52), each icon named, its keys in its tooltip.
  const row = sidebar.getByTestId('sidebar-shortcuts');
  const names = [
    'New Note',
    'Search',
    'Tags',
    'Properties',
    'Today',
    'This Week',
    'Graph',
    'Commands',
  ];
  const tops = new Set<number>();
  const lefts: number[] = [];
  for (const name of names) {
    const item = row
      .getByRole('button', { name, exact: true })
      .or(row.getByRole('link', { name, exact: true }));
    await expect(item).toBeVisible();
    const box = (await item.boundingBox())!;
    tops.add(Math.round(box.y));
    lefts.push(box.x);
  }
  expect(tops.size).toBe(1);
  // In that order: Tags right after Search (R2-9).
  expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
  // Tags opens the Tags page, and shows as the page while it is.
  const tagsButton = row.getByRole('button', { name: 'Tags', exact: true });
  await tagsButton.click();
  await expect(page).toHaveURL(/\/tags$/);
  await expect(tagsButton).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(tagsButton).not.toHaveAttribute('aria-current', 'page');
  await row.getByRole('button', { name: 'Today', exact: true }).hover();
  await expect(tooltip).toHaveText(/^Today \(.+\)$/);
  await page.mouse.move(900, 600);

  // No pill at the top: the notebook's row has a dot, its words in its tooltip.
  await expect(sidebar.locator('.sync-pill')).toHaveCount(0);
  const heading = sidebar.getByTestId('source-section').locator('.sb-section-head');
  await expect(heading.locator('.sb-section-name')).toHaveText('Notes');
  const dot = heading.getByTestId('section-sync');
  await expect(dot).toHaveAttribute('data-state', 'synced', { timeout: 40_000 });
  await expect(dot).toHaveAttribute('data-pending', '0', { timeout: 40_000 });
  await expect(dot).toHaveText('');
  await expect(dot).toHaveAccessibleName('Sync status: Synced');
  // The list may have scrolled to the new note: bringing the header back scrolls it, and a
  // scroll hides a tooltip (A189), so hover once it has stopped.
  await expect(async () => {
    await page.mouse.move(900, 600);
    await dot.hover();
    await expect(tooltip).toHaveText('Synced', { timeout: 4_000 });
  }).toPass();
  await page.mouse.move(900, 600);
  // Clicking the sync dot runs an eager sync instead of navigating to Settings (Feedback 14 Dec).
  const urlBefore = page.url();
  await dot.click();
  await expect(page).toHaveURL(urlBefore);
  await expect(dot).toHaveAttribute('data-state', 'synced', { timeout: 40_000 });

  // The footer: icons, each named, with its tooltip. Trash is in the notebook row's ⋯ (R2-21).
  const foot = sidebar.locator('.sb-foot');
  await expect(foot.getByRole('link', { name: 'Trash', exact: true })).toHaveCount(0);
  for (const [name, role, where] of [
    ['Settings', 'link', foot],
    ['Send Feedback', 'button', foot],
    ['More Notebook Actions', 'button', sidebar.locator('.tree-actions')],
  ] as const) {
    const item = where.getByRole(role, { name, exact: true });
    // ⋯ is on the notebook's row since T53, shown on hover.
    const onRow = name === 'More Notebook Actions';
    if (onRow) await heading.hover();
    await expect(item).toBeVisible();
    await expect(item).toHaveText('');
    // ⋯ sits in the scrolling list: hovering it may scroll the list back to the top, and a
    // scroll hides a tooltip (A189), so hover again once it has stopped (as for the dot).
    await expect(async () => {
      await page.mouse.move(900, 600);
      if (onRow) await heading.hover();
      await item.hover();
      await expect(tooltip).toHaveText(new RegExp(`^${name}( \\(.+\\))?$`), { timeout: 4_000 });
    }).toPass();
    await page.mouse.move(900, 600);
  }
  expect(errors).toEqual([]);
});

test('the Tags panel collapses, and stays so on this device (A934)', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await newNote(page, `Tagged ${RUN}`, `Seeds #fold${RUN}`);
  const pane = page.getByTestId('tag-pane');
  // Exactly: on hover its title row also has Move Tags and Hide Tags (T53 item 8).
  const toggle = pane.getByRole('button', { name: 'Tags', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(pane.getByRole('button', { name: new RegExp(`^#fold${RUN},`) })).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(pane.getByRole('button', { name: new RegExp(`^#fold${RUN},`) })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('penmoss.sidebar.tags'))).toBe('1');
  await page.reload();
  await expect(
    page.getByTestId('tag-pane').getByRole('button', { name: 'Tags', exact: true }),
  ).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('tag-pane').getByRole('button', { name: 'Tags', exact: true }).click();
  await expect(
    page.getByTestId('tag-pane').getByRole('button', { name: new RegExp(`^#fold${RUN},`) }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('Settings: the bar, the pinned header and the sections stay put; the content scrolls (A942, A1560)', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/settings/shortcuts');
  const content = page.locator('.settings-content');
  await expect(content).toBeVisible();
  // The page's header row pins at the content's top (A1560), so it stays put too.
  const fixed = ['.settings-bar', '.settings-head-bar', '.settings-nav'];
  const tops = () =>
    Promise.all(fixed.map(async (selector) => (await page.locator(selector).boundingBox())!.y));
  const before = await tops();
  await content.hover();
  await page.mouse.wheel(0, 900);
  await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await tops()).toEqual(before);
  // The page itself never scrolls.
  expect(await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0)).toBe(0);
  // In a window too short for the sections, their list scrolls on its own.
  await page.setViewportSize({ width: 1280, height: 320 });
  const nav = page.locator('.settings-nav');
  expect(await nav.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  expect(await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0)).toBe(0);
  expect(errors).toEqual([]);
});

test('Settings: Search Settings keeps the page gutter, in line with the sections (PEN-64)', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/settings/shortcuts');
  // The column's first row since the Settings title went (A1560): Search Settings.
  const heading = page.locator('.settings-search');
  await expect(heading).toBeVisible();
  await expect(page.locator('.settings-nav a').first()).toBeVisible();
  const leftOf = async (selector: string) =>
    (await page.locator(selector).first().boundingBox())!.x;
  // Search starts the page's gutter (--settings-gutter) in from the page's edge, not at the
  // window's edge, and in line with the sections' list.
  const gutter = await page.locator('.settings-page').evaluate((element) => {
    const probe = document.createElement('div');
    probe.style.width = 'var(--settings-gutter)';
    element.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  });
  expect(gutter).toBeGreaterThan(0);
  const headingLeft = await leftOf('.settings-search');
  expect(Math.abs(headingLeft - (await leftOf('.settings-page')) - gutter)).toBeLessThanOrEqual(3);
  expect(Math.abs(headingLeft - (await leftOf('.settings-nav')))).toBeLessThanOrEqual(1);
  // Held on screen, so the proof's recording shows the heading in line.
  await holdForProof(page, 2_000);
  await expect(heading).toBeInViewport();
  expect(errors).toEqual([]);
});

const section = (page: Page, name: string) =>
  page.getByTestId('source-section').and(page.getByRole('region', { name, exact: true }));

const tree = (page: Page, name: string) =>
  section(page, name).getByRole('tree', { name: 'Folders and notes' });

async function openNote(page: Page, notebook: string, title: string): Promise<string> {
  await tree(page, notebook).getByRole('link', { name: title, exact: true }).click();
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toHaveValue(title);
  return ULID.exec(new URL(page.url()).pathname)![1]!;
}
test.describe('in Quanta, with two folders and two notes', () => {
  test.use({
    seed: {
      name: 'Quanta',
      folders: ['Substation', 'Geotech'],
      notes: [{ title: 'Alpha' }, { title: 'Penmoss Feedback' }],
    },
  });

  // Ryan’s feedback of 5 Nov 2026 (Personal), item 10.
  test('← Notes from Settings returns to the last note, in whichever notebook', async ({
    page,
    host,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await host.seed({ name: 'Personal', notes: [{ title: 'Test' }] });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await expect(tree(page, 'Personal').getByRole('treeitem', { name: 'Test' })).toBeVisible({
      timeout: 30_000,
    });
    // A note in the notebook that is not the primary one.
    const id = await openNote(page, 'Personal', 'Test');
    await page.getByTestId('sidebar-settings').click();
    await expect(page).toHaveURL(/\/settings/);
    await page.locator('.settings-bar .back-link').click();
    await expect(page).toHaveURL(new RegExp(`/notes/${id}$`));
    await expect(page.getByTestId('note-title')).toHaveValue('Test');
    expect(errors).toEqual([]);
  });
});
