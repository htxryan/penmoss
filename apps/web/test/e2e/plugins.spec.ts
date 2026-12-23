/**
 * Plugins and their items on the Mac and the web (PEN-296, PEN-297 T1–T2): a Pages page in the
 * sidebar with its kind's icon, found by search, opened to its own screen with its actions;
 * Settings → Plugins with Pages on, a notebook plugin off until Turn On… and a folder that
 * can't load; Pages turned off and on again from the page itself; New Page… from the folder's
 * and the notebook's menus; and Remove… taking a plugin's folder out of the notebook.
 */
import { expect, macContext, type Page, PREVIEW, seeded, test } from './fixtures';
import { collectErrors } from './support/app';
import { remoteFiles } from './support/remote';

const TIMELINE = {
  id: 'com.example.timeline',
  name: 'Timeline',
  version: '0.1.0',
  api: 1,
  description: 'Timelines of dated notes.',
  author: 'Example',
  kinds: [
    {
      id: 'timeline',
      name: 'Timeline',
      icon: 'graph',
      storage: 'files',
      extension: 'timeline',
      viewer: 'view.html',
      new: { title: 'New Timeline…' },
    },
  ],
  permissions: ['bases'],
  network: ['api.example.com'],
};

test.use({
  seed: {
    folders: ['Projects'],
    notes: [
      {
        title: 'Garden Dashboard',
        folder: 'Projects',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html': '<h1>Tomato harvest tracker</h1><script src="app.js"></script>',
            'style.css': 'h1 { color: green; }',
            'app.js': 'console.log("tick")',
          },
        },
      },
      { title: 'Plain Note', folder: 'Projects', markdown: 'Nothing to see.' },
    ],
    plugins: {
      timeline: { 'penmoss-plugin.json': JSON.stringify(TIMELINE), 'view.html': '<p>Timeline</p>' },
      odd: { 'penmoss-plugin.json': '{"id": 3}' },
    },
  },
});

const tree = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });
const row = (page: Page, name: string) => tree(page).getByRole('treeitem', { name, exact: true });

/** Pages' viewer, in its frame. */
const viewer = (page: Page) => page.frameLocator('[data-testid="plugin-frame"]');
/** The page itself: the newest of the viewer's page frames (a reload adds one, then drops the old). */
const preview = (page: Page) => viewer(page).frameLocator('[data-testid="page-frame"] >> nth=-1');

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(row(page, 'Projects')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, 'Garden Dashboard').count()) === 0) await row(page, 'Projects').click();
  await expect(row(page, 'Garden Dashboard')).toBeVisible();
}

test('a page shows in the sidebar with its icon, is found by search, and opens with its actions', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await open(page);
  await expect(row(page, 'Garden Dashboard').locator('[data-icon="page"]')).toHaveCount(1);
  await expect(row(page, 'Plain Note').locator('[data-icon="page"]')).toHaveCount(0);

  // Search finds it by the words its page shows, never its markup.
  await page.keyboard.press('ControlOrMeta+Shift+KeyF');
  const search = page.getByTestId('search');
  await search.getByRole('combobox', { name: 'Search notes' }).fill('tomato');
  const results = search.getByRole('listbox', { name: 'Search results' }).getByRole('option');
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('Garden Dashboard');
  await search.getByRole('combobox', { name: 'Search notes' }).fill('console');
  await expect(results).toHaveCount(0);
  await page.keyboard.press('Escape');

  await row(page, 'Garden Dashboard').click();
  const item = page.getByTestId('plugin-item');
  await expect(item).toHaveAttribute('data-kind', 'app.penmoss.pages/page');
  await expect(item.getByRole('heading', { name: 'Garden Dashboard' })).toBeVisible();
  // Pages' viewer shows the page itself, in its own sandboxed frame inside the viewer's (T3).
  const shown = preview(page);
  await expect(shown.getByRole('heading', { name: 'Tomato harvest tracker' })).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole('button', { name: 'Page Actions' }).click();
  await expect(page.getByRole('menuitem')).toHaveText([
    'Rename Page',
    'Version History',
    'Copy Agent Reference',
    'Page Permissions…',
    'Page Data…',
    'Pin to Quick Access',
    'Set as Homepage',
    'Open in New Window',
    'Move to Folder…',
    'Move to Trash',
  ]);
  await page.getByRole('menuitem', { name: 'Rename Page' }).click();
  const name = page.getByRole('textbox', { name: 'Page Name' });
  await name.fill('Garden Plan 2027');
  await name.press('Enter');
  await expect(item.getByRole('heading', { name: 'Garden Plan 2027' })).toBeVisible();
  await expect(row(page, 'Garden Plan 2027')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Settings → Plugins lists Pages on, the plugins shipped since off, a notebook plugin off until turned on, and one that can’t load', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await open(page);
  await page.goto('/settings/plugins');
  const settings = page.getByTestId('plugins-settings');
  const pages = settings.getByTestId('plugin-row-app.penmoss.pages');
  const timeline = settings.getByTestId('plugin-row-com.example.timeline');
  // Pages kept on from before every plugin began off; the ones shipped since start off.
  await expect(pages.getByTestId('plugin-switch')).toBeChecked();
  for (const id of ['app.penmoss.dates', 'app.penmoss.icons', 'app.penmoss.tables'])
    await expect(
      settings.getByTestId(`plugin-row-${id}`).getByTestId('plugin-switch'),
    ).not.toBeChecked();
  // A built-in plugin says only what it is (PEN-340).
  await expect(pages).toContainText('Small web apps in your notebook, made with your agents.');
  await expect(pages).not.toContainText('Comes with Penmoss');
  await expect(pages).not.toContainText('Adds');
  await expect(pages.getByTestId('plugin-remove')).toHaveCount(0);
  await expect(timeline.getByTestId('plugin-switch')).not.toBeChecked();
  await expect(timeline).toContainText('From Example, 0.1.0.');
  await expect(settings.getByTestId('plugin-broken-odd')).toContainText('odd');

  // Turn On… says what it adds and may reach before it runs here.
  await timeline.getByTestId('plugin-switch').click();
  const dialog = page.getByRole('dialog', { name: 'Turn On Timeline?' });
  await expect(dialog.getByTestId('plugin-asks').getByRole('listitem')).toHaveCount(2);
  // Ryan's option C (PEN-331): each row says where it shows, and who made it sits by the buttons.
  await expect(dialog.getByTestId('plugin-adds').getByRole('listitem').first()).toContainText(
    'Timeline ItemsNew → Timeline… in a folder’s menu',
  );
  await expect(dialog.getByTestId('plugin-by')).toHaveText('Example · 0.1.0');
  await dialog.getByRole('button', { name: 'Turn On' }).click();
  await expect(timeline.getByTestId('plugin-switch')).toBeChecked();

  // Pages off: its page says so, and Turn On Pages… brings it back.
  await pages.getByTestId('plugin-switch').click();
  await expect(pages.getByTestId('plugin-switch')).not.toBeChecked();
  await page.goto('/');
  await open(page);
  await row(page, 'Garden Dashboard').click();
  await expect(page.getByTestId('plugin-item-off')).toContainText(
    'Garden Dashboard is a page, from Pages.',
  );
  await expect(page.getByTestId('plugin-item-off')).toContainText('Pages is turned off here.');
  // It has no text to count, so no Words row waiting for ever.
  const infoTab = page.getByTestId('note-tab-info');
  if ((await infoTab.getAttribute('aria-selected')) !== 'true') await infoTab.click();
  await expect(page.getByTestId('info-folder')).toBeVisible();
  await expect(page.getByTestId('info-words')).toHaveCount(0);
  await page.getByTestId('plugin-item-turn-on').click();
  await page
    .getByRole('dialog', { name: 'Turn On Pages?' })
    .getByRole('button', { name: 'Turn On' })
    .click();
  await expect(page.getByTestId('plugin-item-viewer')).toBeVisible();
  expect(errors).toEqual([]);
});

test('A folder’s New → Page… and the notebook’s New Page… make a page that opens', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await open(page);
  await row(page, 'Projects').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Page…' }).click();
  // New Page asks a name and, open-ended, what it should be; it says where the page goes.
  const dialog = page.getByRole('dialog', { name: 'New Page' });
  await expect(dialog.getByRole('textbox', { name: 'Describe It' })).toBeVisible();
  await expect(dialog.getByTestId('new-item-send-to')).toBeVisible();
  await expect(dialog.getByTestId('new-item-where')).toContainText('In Projects.');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Seed Calendar');
  await dialog.getByRole('button', { name: 'Create Page' }).click();
  const item = page.getByTestId('plugin-item');
  await expect(item).toHaveAttribute('data-kind', 'app.penmoss.pages/page');
  await expect(item.getByRole('heading', { name: 'Seed Calendar' })).toBeVisible();
  await expect(page.getByTestId('plugin-item-viewer')).toBeVisible();
  await expect(tree(page).locator('[data-icon="page"]')).toHaveCount(2);

  const head = page.locator('.sb-source > .sb-section-head').first();
  await head.hover();
  await head.getByTestId('notebook-more').click();
  await page.getByTestId('notebook-more-new-page').click();
  await page
    .getByRole('dialog', { name: 'New Page' })
    .getByRole('button', { name: 'Create Page' })
    .click();
  await expect(tree(page).locator('[data-icon="page"]')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('Remove… asks first, then takes the plugin’s folder out of the notebook', async ({
  page,
  host,
  notebook,
}) => {
  const { remote } = seeded(notebook);
  const errors = collectErrors(page);
  await open(page);
  await page.goto('/settings/plugins');
  const settings = page.getByTestId('plugins-settings');
  const timeline = settings.getByTestId('plugin-row-com.example.timeline');
  await timeline.getByTestId('plugin-remove').click();
  const dialog = page.getByRole('dialog', { name: 'Remove Timeline?' });
  await expect(dialog).toContainText('.penmoss/plugins/timeline');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(timeline).toBeVisible();

  await timeline.getByTestId('plugin-remove').click();
  await page
    .getByRole('dialog', { name: 'Remove Timeline?' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(timeline).toHaveCount(0);
  // Remove… pushes its commit at once, for every device.
  await expect
    .poll(() =>
      remoteFiles(host, remote).filter((path) => path.startsWith('.penmoss/plugins/timeline/')),
    )
    .toEqual([]);
  expect(remoteFiles(host, remote)).toContain('.penmoss/plugins/odd/penmoss-plugin.json');
  expect(errors).toEqual([]);
});

test('Same Plugins in Every Notebook gives every notebook the primary’s plugins (PEN-338)', async ({
  page,
  host,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const work = await host.seed({ name: 'Work', folders: ['Clients'] });
  await open(page);
  await page.goto('/settings/plugins');
  const settings = page.getByTestId('plugins-settings');
  const groups = settings.getByTestId('plugins-notebook');
  // Off: each notebook's own, and only the first holds Timeline.
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(1).getByTestId('plugin-row-com.example.timeline')).toHaveCount(0);
  const same = settings.getByTestId('plugins-same');
  await expect(same).not.toBeChecked();
  await expect(settings.getByTestId('plugins-same-row')).toContainText(
    'Every notebook uses Notes’s plugins.',
  );

  // On: one group, every notebook's; Timeline turned on there is on in Work too.
  await same.click();
  await expect(same).toBeChecked();
  await expect(groups).toHaveCount(1);
  await expect(settings.getByRole('heading', { name: 'Every Notebook' })).toBeVisible();
  const timeline = groups.getByTestId('plugin-row-com.example.timeline');
  await timeline.getByTestId('plugin-switch').click();
  await page
    .getByRole('dialog', { name: 'Turn On Timeline?' })
    .getByRole('button', { name: 'Turn On' })
    .click();
  await expect(timeline.getByTestId('plugin-switch')).toBeChecked();
  if (process.env['PENMOSS_EVIDENCE']) {
    await page.screenshot({ path: `${process.env['PENMOSS_EVIDENCE']}/same-plugins.png` });
  }
  // Work's repository gets Timeline's folder; Pages and Timeline are on in Work.
  await expect
    .poll(() => remoteFiles(host, work.remote), { timeout: 40_000 })
    .toContain('.penmoss/plugins/timeline/penmoss-plugin.json');
  // Work's own link shows the plugins it uses, the primary's; Remove… says Work keeps its copy.
  await page.goto(`/settings/plugins/${work.info.notebookId}`);
  await expect(settings.getByRole('heading', { name: 'Every Notebook' })).toBeVisible();
  await settings
    .getByTestId('plugin-row-com.example.timeline')
    .getByTestId('plugin-remove')
    .click();
  await expect(page.getByTestId('plugin-remove-primary')).toContainText(
    'leaves Notes on every device. Your other notebooks keep their copies.',
  );
  await page.getByTestId('plugin-remove-dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.goto('/settings/plugins');
  await same.click();
  await expect(groups).toHaveCount(2);
  const inWork = groups.nth(1).getByTestId('plugin-row-com.example.timeline');
  await expect(inWork.getByTestId('plugin-switch')).toBeChecked({ timeout: 40_000 });
  // The broken folder isn't copied, and nothing was taken out of Work.
  expect(remoteFiles(host, work.remote)).not.toContain('.penmoss/plugins/odd/penmoss-plugin.json');
  expect(errors).toEqual([]);
});

test('the production build shows a page in Pages’ frames under the app’s CSP', async ({
  browser,
  host,
}) => {
  test.setTimeout(90_000);
  const context = await macContext(browser, host, { baseURL: PREVIEW });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(window, { cspViolations: seen });
      document.addEventListener('securitypolicyviolation', (event) =>
        seen.push(`${event.violatedDirective} ${event.blockedURI}`),
      );
    });
    await open(page);
    await row(page, 'Garden Dashboard').click();
    const shown = preview(page);
    await expect(shown.getByRole('heading', { name: 'Tomato harvest tracker' })).toBeVisible({
      timeout: 30_000,
    });
    expect(
      await page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations),
    ).toEqual([]);
  } finally {
    await context.close();
  }
});
