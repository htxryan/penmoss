/**
 * What a page may reach (PEN-297 T7): its page.json asks for the notebook's data and sites; the
 * first time, the app asks (Allow, Don't Allow, equal); Page Permissions… in More changes the
 * answer and the page opens again with it. A call it wasn't allowed rejects NotAllowed, a site it
 * wasn't allowed is refused by its CSP and shows in the strip, and a base it watches is drawn
 * again when the notebook changes.
 */
import { expect, type Page, seeded, test } from './fixtures';
import { collectErrors } from './support/app';
import { asAgent, syncNow } from './support/sync';

const BOOKS = '01J9BASE500000000000000AAA';
const HOST = 'api.open-meteo.com';

const APP = [
  'const out = (id, text) => (document.getElementById(id).textContent = text);',
  'try {',
  `  await penmoss.bases.watch("${BOOKS}", (result) => out("rows", result.rows.map((row) => row.title).sort().join(", ")));`,
  '} catch (error) {',
  '  out("rows", error.name);',
  '}',
  'try {',
  `  const reply = await fetch("https://${HOST}/v1/forecast?latitude=30.27&longitude=-97.74");`,
  '  out("weather", `${(await reply.json()).temperature}°`);',
  '} catch {',
  '  out("weather", "Offline");',
  '}',
  'try {',
  '  out("tags", (await penmoss.tags.list()).map((each) => each.tag).join(", "));',
  '} catch (error) {',
  '  out("tags", error.name);',
  '}',
].join('\n');

test.use({
  seed: {
    folders: ['Reading'],
    notes: [
      {
        id: BOOKS,
        title: 'Books',
        folder: 'Reading',
        kind: 'base',
        base: {
          filters: { and: ['file.inFolder("Reading")'] },
          formulas: {},
          properties: {},
          summaries: {},
          views: [{ id: 'v1', type: 'table', name: 'All Books', order: ['file.name'] }],
        },
      },
      { title: 'Dune', folder: 'Reading', markdown: '#fiction' },
      { title: 'Piranesi', folder: 'Reading' },
      {
        title: 'Austin',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'page.json': JSON.stringify({ permissions: ['bases'], network: [HOST] }),
            'index.html':
              '<p id="rows">…</p><p id="weather">…</p><p id="tags">…</p><script type="module" src="app.js"></script>',
            'app.js': APP,
          },
        },
      },
    ],
  },
});

const viewer = (page: Page) => page.frameLocator('[data-testid="plugin-frame"]');
const shown = (page: Page) => viewer(page).frameLocator('[data-testid="page-frame"] >> nth=-1');

async function openAustin(page: Page, id: string): Promise<void> {
  await page.route(`https://${HOST}/**`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ temperature: 31 }),
    }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/notes/${id}`);
}

async function permissions(page: Page) {
  await page.getByTestId('plugin-item-menu').click();
  await page.getByRole('menuitem', { name: 'Page Permissions…' }).click();
  return page.getByRole('dialog', { name: 'Page Permissions' });
}

test('a page asks first; Don’t Allow keeps it sealed, Page Permissions… lets it in and out', async ({
  page,
  host,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { noteIds, remote } = seeded(notebook);
  await openAustin(page, noteIds[3]!);

  // The prompt names what page.json asks, with Allow and Don't Allow as equal buttons.
  const prompt = page.getByRole('dialog', { name: 'Allow Austin To…' });
  await expect(prompt.getByTestId('page-access-asks').locator('li')).toHaveText([
    'Read Your Bases',
    `Reach ${HOST}`,
  ]);
  const allow = prompt.getByRole('button', { name: 'Allow', exact: true });
  const deny = prompt.getByRole('button', { name: 'Don’t Allow' });
  await expect(allow).not.toHaveClass(/primary/);
  await expect(deny).not.toHaveClass(/primary/);
  await deny.click();

  // Refused: its calls reject NotAllowed, its fetch is refused and the strip says so.
  await expect(shown(page).locator('#rows')).toHaveText('NotAllowed');
  await expect(shown(page).locator('#tags')).toHaveText('NotAllowed');
  await expect(shown(page).locator('#weather')).toHaveText('Offline');
  await expect(viewer(page).locator('#problems')).toContainText('1 Refused Request');
  // Answered, so it doesn't ask again when it opens again.
  await page.reload();
  await expect(shown(page).locator('#rows')).toHaveText('NotAllowed', { timeout: 30_000 });
  await expect(page.getByTestId('page-access')).toHaveCount(0);

  // Page Permissions… turns both on: the page opens again with its base and the site.
  let dialog = await permissions(page);
  const boxes = dialog.getByTestId('page-permission');
  await expect(dialog.locator('li')).toHaveText(['Read Your Bases', `Reach ${HOST}`]);
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(shown(page).locator('#rows')).toHaveText('Dune, Piranesi', { timeout: 15_000 });
  await expect(shown(page).locator('#weather')).toHaveText('31°');
  // It asked for no tags: those still reject.
  await expect(shown(page).locator('#tags')).toHaveText('NotAllowed');

  // The base it watches is drawn again when the notebook changes, the page still showing.
  await asAgent(host, remote, 'Claude Code', (local) => {
    local.create({ title: 'Middlemarch', folderId: seeded(notebook).folderIds['Reading']! });
  });
  await syncNow(page);
  await expect(shown(page).locator('#rows')).toHaveText('Dune, Middlemarch, Piranesi', {
    timeout: 30_000,
  });

  // Turned off again: the site is refused and the base rejects once more.
  dialog = await permissions(page);
  await dialog.getByTestId('page-permission').nth(0).uncheck();
  await dialog.getByTestId('page-permission').nth(1).uncheck();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(shown(page).locator('#rows')).toHaveText('NotAllowed', { timeout: 15_000 });
  await expect(shown(page).locator('#weather')).toHaveText('Offline');
  // The console has only the refusals the strip showed.
  expect(errors.filter((each) => !each.includes(HOST))).toEqual([]);
});

test('Allow in the prompt gives the page what it asked, on this device', async ({
  page,
  notebook,
}) => {
  const errors = collectErrors(page);
  await openAustin(page, seeded(notebook).noteIds[3]!);
  await page
    .getByRole('dialog', { name: 'Allow Austin To…' })
    .getByRole('button', { name: 'Allow', exact: true })
    .click();
  await expect(shown(page).locator('#rows')).toHaveText('Dune, Piranesi', { timeout: 15_000 });
  await expect(shown(page).locator('#weather')).toHaveText('31°');
  // The strip says what it may reach.
  await expect(viewer(page).locator('#problems')).toHaveText(`Reaches ${HOST} · No Problems`);
  // Kept on this device: no prompt when it opens again.
  await page.reload();
  await expect(shown(page).locator('#weather')).toHaveText('31°', { timeout: 30_000 });
  await expect(page.getByTestId('page-access')).toHaveCount(0);
  expect(errors).toEqual([]);
});
