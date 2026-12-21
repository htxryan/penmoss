/**
 * Bases' List and plugin layouts (PEN-376) and bases in notes (PEN-375) on the Mac and the web:
 * a List numbers its notes; the Maps plugin draws a Map view in its frame from the view's rows;
 * `![[Books.base]]` shows the base's view in a note, its tabs switch views there, a row opens its
 * note and the title opens the base; a ```base block shows the notes linking to the note it's in.
 */
import { expect, type Page, seeded, test } from './fixtures';
import { body, collectErrors, setPlugin } from './support/app';

const BOOKS = {
  filters: { and: ['file.inFolder("Reading")'] },
  formulas: {},
  properties: {},
  summaries: {},
  views: [
    { id: 'v1', type: 'table', name: 'Table', order: ['file.name', 'status'] },
    {
      id: 'v2',
      type: 'list',
      name: 'Reading List',
      order: ['file.name', 'author'],
      sort: [{ property: 'file.name', direction: 'ASC' as const }],
      settings: { markers: 'number' },
    },
    {
      id: 'v3',
      type: 'map',
      name: 'Places',
      order: ['file.name'],
      settings: { coordinates: 'note.place' },
    },
  ],
};

const NOTE = `Books I keep coming back to.

![[Books.base]]

\`\`\`base
filters: 'file.hasLink(this.file)'
views:
  - type: table
    name: Linked
\`\`\`
`;

test.use({
  seed: {
    folders: ['Reading'],
    schema: {
      status: {
        type: 'select',
        options: [
          { value: 'Reading', colour: 'ochre' },
          { value: 'Finished', colour: 'moss' },
        ],
      },
    },
    notes: [
      { title: 'Books', folder: 'Reading', kind: 'base', base: BOOKS },
      {
        title: 'Dune',
        folder: 'Reading',
        markdown: 'See [[Shelf Notes]].',
        properties: { status: 'Reading', author: 'Frank Herbert', place: '51.5, -0.12' },
      },
      {
        title: 'Piranesi',
        folder: 'Reading',
        properties: { status: 'Finished', author: 'Susanna Clarke', place: '48.85, 2.35' },
      },
      { title: 'Shelf Notes', markdown: NOTE },
    ],
  },
});

async function open(page: Page, id: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/notes/${id}`);
}

test('a List numbers its notes, and shows each one’s other properties', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { noteIds } = seeded(notebook);
  await open(page, noteIds[0]!);
  await page.getByTestId('base-view-tab').filter({ hasText: 'Reading List' }).click();
  const list = page.getByTestId('base-list');
  await expect(list.locator('ol')).toBeVisible({ timeout: 30_000 });
  await expect(list.getByTestId('base-list-item')).toHaveCount(2);
  await expect(list.getByTestId('base-list-item').first()).toContainText('Dune');
  await expect(list.getByTestId('base-list-item').first()).toContainText('Frank Herbert');
  await page.screenshot({ path: test.info().outputPath('list.png') });
  expect(errors).toEqual([]);
});

test('the Maps plugin draws a Map view in its frame from the view’s rows', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  // No network in tests: the map falls back to its plain style, its pins still placed.
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
  const errors = collectErrors(page, /tiles\.openfreemap\.org|net::ERR_FAILED|WebGL/);
  const { noteIds } = seeded(notebook);
  // Maps, like every plugin, is off until it's turned on (A1953).
  await setPlugin(page, 'app.penmoss.maps', true);
  await open(page, noteIds[0]!);
  await page.getByTestId('base-view-tab').filter({ hasText: 'Places' }).click();
  await expect(page.getByTestId('base-layout-frame')).toBeVisible({ timeout: 30_000 });
  const frame = page.frameLocator('[data-testid="base-layout-frame"]');
  // Two pins, or two rows where there's no WebGL: either way, both notes are placed.
  await expect(frame.locator('.pin, li .open')).toHaveCount(2, { timeout: 30_000 });
  await page.screenshot({ path: test.info().outputPath('map.png') });
  expect(errors).toEqual([]);
});

test('![[Books.base]] shows the base in a note: tabs switch views, rows and the title open', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { noteIds } = seeded(notebook);
  await open(page, noteIds[3]!);
  const embeds = body(page).getByTestId('base-embed');
  await expect(embeds).toHaveCount(2, { timeout: 30_000 });
  const books = embeds.first();
  await expect(books).toHaveAttribute('data-state', 'ok');
  await expect(books.locator('.pm-embed-title')).toHaveText('Books');
  await expect(books.getByTestId('base-embed-row')).toHaveCount(2);
  await expect(books.locator('.pm-bembed-chip').first()).toHaveText('Reading');
  await page.screenshot({ path: test.info().outputPath('embed.png') });

  // A tab shows another view here; the note's text doesn't change.
  await books.getByRole('tab', { name: 'Reading List' }).click();
  await expect(books.locator('ol.pm-bembed-list li')).toHaveCount(2);
  await expect(body(page)).toContainText('Books I keep coming back to.');

  // The ```base block: the notes linking to this one (`this`).
  const linked = embeds.nth(1);
  await expect(linked.getByTestId('base-embed-row')).toHaveCount(1);
  await expect(linked.getByTestId('base-embed-row')).toContainText('Dune');

  // A row opens its note; the title opens the base, at the view the embed showed.
  await books.locator('a[data-note-id]', { hasText: 'Piranesi' }).click();
  await expect(page).toHaveURL(new RegExp(`/notes/${noteIds[2]!}`));
  await page.goBack();
  await expect(body(page).getByTestId('base-embed').first()).toHaveAttribute('data-state', 'ok', {
    timeout: 30_000,
  });
  await body(page)
    .getByTestId('base-embed')
    .first()
    .getByRole('tab', { name: 'Reading List' })
    .click();
  await body(page).getByTestId('base-embed').first().locator('.pm-embed-title').click();
  await expect(page.getByTestId('base-page')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('base-list')).toBeVisible();
  expect(errors).toEqual([]);
});

test('typing ![[ offers bases and /Base inserts an embedded base block', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { noteIds } = seeded(notebook);
  await open(page, noteIds[3]!);
  const embeds = body(page).getByTestId('base-embed');
  const books = embeds.first();
  await expect(books.getByTestId('base-embed-row')).toHaveCount(2, { timeout: 30_000 });
  await body(page).locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('![[Boo');
  await expect(page.getByRole('option', { name: /Books/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/Base');
  await page.keyboard.press('Enter');
  await expect(embeds).toHaveCount(3, { timeout: 30_000 });
  expect(errors).toEqual([]);
});
