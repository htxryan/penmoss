/**
 * A base's page on the Mac and the web (PEN-269): view tabs (Add View, Rename, Duplicate,
 * Delete View… asked first), the Options menu's tools (Filter… with groups and both scopes,
 * Sort…, Group…, Properties… with Add Formula…, Results…), sorting and filtering from the
 * headers, the Table's editors and keyboard grid, its summary row and row height, New Note
 * filled from the filter, and Base Settings… with New Notes Go In. Each change lands in the
 * base's document and the notes' own.
 */
import { expect, type Locator, type Page, seeded, test } from './fixtures';
import { collectErrors, expectCleanLayout } from './support/app';
import { remoteFiles, remoteMarkdown, remoteText } from './support/remote';
import { syncNow } from './support/sync';

const READING = {
  filters: { and: ['file.inFolder("Reading")'] },
  formulas: { recommend: 'if(rating >= 4, "Recommend", "")' },
  properties: { 'formula.recommend': { displayName: 'Recommend' } },
  summaries: {},
  views: [
    {
      id: 'v1',
      type: 'table',
      name: 'All Books',
      order: ['file.name', 'status', 'rating', 'author', 'genres', 'formula.recommend'],
      sort: [{ property: 'rating', direction: 'DESC' as const }],
      summaries: { rating: 'Average' },
    },
  ],
};

test.use({
  seed: {
    folders: ['Reading', 'Lists'],
    schema: {
      status: {
        type: 'select',
        options: [
          { value: 'To Read', colour: 'slate' },
          { value: 'Reading', colour: 'ochre' },
          { value: 'Finished', colour: 'moss' },
          { value: 'Abandoned', colour: 'red' },
        ],
      },
      genres: {
        type: 'multiselect',
        options: [
          { value: 'Fiction', colour: 'blue' },
          { value: 'Climate', colour: 'moss' },
          { value: 'Nature', colour: 'ochre' },
        ],
      },
    },
    notes: [
      {
        title: 'Reading List',
        folder: 'Reading',
        kind: 'base',
        base: READING,
      },
      {
        title: 'Dune',
        folder: 'Reading',
        properties: {
          status: 'Reading',
          rating: 5,
          author: 'Frank Herbert',
          genres: ['Fiction', 'Climate'],
          cover: '#b8862b',
        },
      },
      {
        title: 'Piranesi',
        folder: 'Reading',
        properties: {
          status: 'Finished',
          rating: 4,
          author: 'Susanna Clarke',
          genres: ['Fiction'],
        },
      },
      {
        title: 'The Overstory',
        folder: 'Reading',
        properties: {
          status: 'Finished',
          rating: 3,
          author: 'Richard Powers',
          genres: ['Climate'],
        },
      },
      {
        title: 'Braiding Sweetgrass',
        folder: 'Reading',
        properties: { status: 'To Read', author: 'Robin Wall Kimmerer', genres: ['Nature'] },
      },
      {
        title: 'Middlemarch',
        folder: 'Reading',
        properties: { status: 'Abandoned', rating: 2, author: 'George Eliot' },
      },
      { title: 'Shopping', folder: 'Lists', properties: { status: 'To Read' } },
    ],
  },
});

const table = (page: Page) => page.getByTestId('base-table');
const rows = (page: Page) => table(page).getByTestId('base-row');
const names = (page: Page) => rows(page).locator('.bx-title span');
const column = (page: Page, id: string) =>
  table(page).locator(`[data-testid="base-column"][data-column="${id}"]`);
const cell = (page: Page, title: string, id: string): Locator =>
  rows(page)
    .filter({ has: page.locator('.bx-title', { hasText: title }) })
    .locator(`[role="gridcell"][data-column="${id}"]`);

async function openTool(page: Page, item: string) {
  await page.getByTestId('base-options').click();
  await page.getByRole('menuitem', { name: new RegExp(`^${item}`) }).click();
}

async function openBase(page: Page, id: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/notes/${id}`);
  await expect(page.getByTestId('base-page')).toBeVisible({ timeout: 30_000 });
  await expect(rows(page)).toHaveCount(5, { timeout: 30_000 });
}

test('a base shows its Table: sorted, filtered, summarised, each column named', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { noteIds } = seeded(notebook);
  await openBase(page, noteIds[0]!);

  await expect(page.getByRole('heading', { name: 'Reading List' })).toBeVisible();
  await expect(page.getByTestId('base-view-tab')).toHaveText(['All Books']);
  // Rating High to Low, then by name; the notes outside Reading are left out.
  await expect(names(page)).toHaveText([
    'Dune',
    'Piranesi',
    'The Overstory',
    'Middlemarch',
    'Braiding Sweetgrass',
  ]);
  await expect(column(page, 'rating')).toHaveAttribute('aria-sort', 'descending');
  await expect(column(page, 'formula.recommend')).toContainText('Recommend');
  await expect(cell(page, 'Dune', 'formula.recommend')).toHaveText('Recommend');
  await expect(cell(page, 'Dune', 'status')).toContainText('Reading');
  await expect(page.getByTestId('base-summaries')).toContainText('Average: 3.5');
  await page.screenshot({ path: test.info().outputPath('table.png') });
  expect(errors).toEqual([]);
});

test('the header is one docked row: the name, the view’s stats, Options and New Note (PEN-278)', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);

  const head = page.locator('.bx-head');
  const stats = page.getByTestId('base-count');
  // Core's words, as Android shows them: count, filter, sort, then the latest change.
  await expect(stats).toHaveText(
    /^5 Notes · 1 Filter · Sorted by rating · Updated (just now|\d+ min ago)$/,
  );
  await expect(head.getByRole('heading', { name: 'Reading List' })).toBeVisible();
  await expect(head.getByTestId('base-options')).toBeVisible();
  await expect(head.getByTestId('base-new-note')).toBeVisible();
  // Docked and compact: one 40 px row, the views' 36 px row right under it, then the table.
  const headBox = (await head.boundingBox())!;
  const barBox = (await page.locator('.bx-bar').boundingBox())!;
  expect(Math.round(headBox.height)).toBe(41);
  expect(Math.round(barBox.y)).toBe(Math.round(headBox.y + headBox.height));
  expect(Math.round(barBox.height)).toBe(37);
  await expect(page.locator('.bx-bar').getByTestId('base-view-tab')).toHaveText(['All Books']);
  await page.screenshot({ path: test.info().outputPath('header-wide.png') });

  // The stats follow the view: a second sort joins them.
  await column(page, 'author')
    .getByRole('button', { name: /^Sort by author/ })
    .click({ modifiers: ['Shift'] });
  await expect(stats).toContainText('Sorted by rating, author');

  // Options opens each tool under the header.
  await openTool(page, 'Group');
  await expect(page.getByTestId('base-group')).toBeVisible();
  await page.keyboard.press('Escape');

  // A narrow window: name and stats on the first row, Options and New Note sharing the next.
  await page.setViewportSize({ width: 520, height: 800 });
  await expect(head.getByTestId('base-new-note')).toBeVisible();
  // The header lays out again after the resize: wait for that rather than read it mid-way.
  const top = async (testId: string) =>
    Math.round((await page.getByTestId(testId).boundingBox())?.y ?? -1);
  await expect.poll(async () => (await top('base-options')) - (await top('base-new-note'))).toBe(0);
  const optionsBox = (await page.getByTestId('base-options').boundingBox())!;
  const newNoteBox = (await page.getByTestId('base-new-note').boundingBox())!;
  expect(Math.round(optionsBox.width)).toBe(Math.round(newNoteBox.width));
  await expectCleanLayout(page, 'base header narrow', ['overflow']);
  await page.screenshot({ path: test.info().outputPath('header-narrow.png') });
  // What hangs from the last tab is all in the window.
  const inWindow = (id: string) =>
    page.getByTestId(id).evaluate((panel) => {
      const { left, right, bottom } = panel.getBoundingClientRect();
      return left >= 0 && right <= window.innerWidth && bottom <= window.innerHeight;
    });
  // From the keyboard: this narrow, the note panel is over it.
  await page.getByRole('button', { name: 'Add View' }).press('Enter');
  expect(await inWindow('base-new-view')).toBe(true);
  await page.keyboard.press('Escape');

  // New Note still makes a note in the base, from the header.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('base-new-note').click();
  await expect(page.getByTestId('base-page')).toBeHidden({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('the headers sort and filter: a click sorts, Shift adds a sort, a filter lights its button', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);

  // A click sorts by that column alone; again reverses it.
  await column(page, 'author')
    .getByRole('button', { name: /^Sort by author/ })
    .click();
  await expect(column(page, 'author')).toHaveAttribute('aria-sort', 'ascending');
  await expect(column(page, 'rating')).not.toHaveAttribute('data-sorted');
  await expect(names(page)).toHaveText([
    'Dune',
    'Middlemarch',
    'The Overstory',
    'Braiding Sweetgrass',
    'Piranesi',
  ]);
  await column(page, 'author')
    .getByRole('button', { name: /^Sort by author/ })
    .click();
  await expect(column(page, 'author')).toHaveAttribute('aria-sort', 'descending');

  // Shift-click adds a sort after it, numbered.
  await column(page, 'status')
    .getByRole('button', { name: /^Sort by status/ })
    .click();
  await column(page, 'rating')
    .getByRole('button', { name: /^Sort by rating/ })
    .click({ modifiers: ['Shift'] });
  await expect(column(page, 'rating').locator('.bx-rank')).toHaveText('2');
  // Status follows its options' order: To Read, Reading, Finished (High to Low), Abandoned.
  await expect(names(page)).toHaveText([
    'Braiding Sweetgrass',
    'Dune',
    'The Overstory',
    'Piranesi',
    'Middlemarch',
  ]);

  // The status column's filter: Is Finished. Its button stays lit, and Filter… shows it.
  const filterButton = column(page, 'status').getByRole('button', { name: /^Filter status/ });
  await filterButton.click();
  const pop = page.getByTestId('base-column-filter');
  await expect(pop.getByRole('heading', { name: 'Filter status' })).toBeVisible();
  await expect(pop).toContainText('No condition on status yet.');
  await pop.getByRole('button', { name: 'Add Condition' }).click();
  await pop.getByRole('combobox', { name: 'Value' }).selectOption('Finished');
  await expect(names(page)).toHaveText(['The Overstory', 'Piranesi']);
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await expect(filterButton).toBeFocused();
  await expect(filterButton).toHaveAttribute('data-on', 'true');
  await expect(filterButton).toHaveAccessibleName('Filter status (1 condition)');
  await expect(page.getByTestId('base-options')).toContainText('1');
  await openTool(page, 'Filter');
  const filter = page.getByTestId('base-filter');
  await expect(filter.getByTestId('filter-condition')).toHaveCount(1);
  await expect(filter.getByTestId('base-filter-count')).toHaveText('2 of 6 notes match');
  await page.keyboard.press('Escape');

  // Clear takes the column's conditions out.
  await filterButton.click();
  await pop.getByRole('button', { name: 'Clear' }).click();
  await expect(rows(page)).toHaveCount(5);
  await expect(filterButton).not.toHaveAttribute('data-on');
  expect(errors).toEqual([]);
});

test('Base Settings filters every view, Filter… this one, each as groups and as a formula', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);
  // Base Settings holds the base's own filter, for every view: the folder (PEN-311 item 16).
  await page.getByTestId('base-menu').click();
  await page.getByRole('menuitem', { name: 'Base Settings…' }).click();
  const every = page.getByTestId('base-settings-filter');
  const first = every.getByTestId('filter-condition').first();
  await expect(first.getByRole('combobox', { name: 'Property' })).toHaveValue('file.folder');
  await expect(first.getByRole('combobox', { name: 'Operator' })).toHaveValue('inFolder');
  await expect(first.getByRole('combobox', { name: 'Value' })).toHaveValue('Reading');

  // A None group: none of them Abandoned.
  await every.getByRole('button', { name: 'Add Group' }).click();
  const group = every.locator('[data-testid="filter-group"][data-depth="1"]');
  await group.getByRole('combobox', { name: 'Group Rule' }).selectOption('none');
  await group.getByRole('combobox', { name: 'Property' }).selectOption('status');
  await group.getByRole('combobox', { name: 'Value' }).selectOption('Abandoned');
  await expect(rows(page)).toHaveCount(4);
  await expect(every.getByTestId('base-filter-count')).toHaveText('4 of 6 notes match');

  // Edit as Formula shows the whole filter as one expression.
  await every.getByRole('button', { name: 'Edit as Formula' }).click();
  await expect(every.getByRole('textbox', { name: 'Filter as a Formula' })).toHaveValue(
    'file.inFolder("Reading") && (!(status == "Abandoned"))',
  );
  await every.getByRole('button', { name: 'Edit as Formula' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('base-settings')).toBeHidden();

  // Options › Filter… is this view's alone: rating at least 4, with no choice of scope.
  await openTool(page, 'Filter');
  const filter = page.getByTestId('base-filter');
  await expect(filter.getByRole('radio')).toHaveCount(0);
  await expect(filter.getByTestId('filter-condition')).toHaveCount(0);
  await filter.getByRole('button', { name: 'Add Condition' }).click();
  const condition = filter.getByTestId('filter-condition');
  await condition.getByRole('combobox', { name: 'Property' }).selectOption('rating');
  await condition.getByRole('combobox', { name: 'Operator' }).selectOption('atLeast');
  await condition.getByRole('spinbutton', { name: 'Value' }).fill('4');
  await expect(names(page)).toHaveText(['Dune', 'Piranesi']);
  // Options counts the view's own conditions.
  await expect(page.getByTestId('base-options')).toContainText('1');
  // An expression the builder can't show stays a formula row.
  await filter.getByRole('button', { name: 'Edit as Formula' }).click();
  await filter.getByRole('textbox', { name: 'Filter as a Formula' }).fill('rating * 2 > 9');
  await filter.getByRole('button', { name: 'Apply' }).click();
  await expect(filter.getByRole('textbox', { name: 'Formula' })).toHaveValue('rating * 2 > 9');
  await expect(names(page)).toHaveText(['Dune']);
  expect(errors).toEqual([]);
});

test('Sort…, Group…, Properties… and Results… change the view, each showing its setting', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);

  // Sort…: the current sort, then another after it.
  await page.getByTestId('base-options').click();
  await expect(page.getByRole('menuitem', { name: /^Sort…/ })).toContainText('rating');
  await page.getByRole('menuitem', { name: /^Sort…/ }).click();
  const sort = page.getByTestId('base-sort');
  await expect(sort.getByRole('combobox', { name: 'Direction' })).toHaveValue('DESC');
  await expect(sort.getByRole('combobox', { name: 'Direction' }).locator('option')).toHaveText([
    'Low to High',
    'High to Low',
  ]);
  await sort.getByRole('button', { name: 'Remove Sort' }).click();
  await sort.getByRole('button', { name: 'Add Sort' }).click();
  await sort.getByRole('combobox', { name: 'Sort By' }).selectOption('author');
  await expect(names(page).first()).toHaveText('Dune');
  await page.keyboard.press('Escape');

  // Group…: by status, the groups in its options' order.
  await openTool(page, 'Group');
  await page.getByTestId('base-group').getByLabel('Group By').selectOption('status');
  await expect(table(page).getByTestId('base-group')).toHaveText([
    /^To Read1/,
    /^Reading1/,
    /^Finished2/,
    /^Abandoned1/,
  ]);
  await page.getByTestId('base-group').getByLabel('Group By').selectOption('');
  await expect(table(page).getByTestId('base-group')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Properties…: hide author, rename a column, add a formula checked as it is typed.
  await openTool(page, 'Properties');
  const props = page.getByTestId('base-properties');
  await props.locator('[data-property="author"]').getByRole('checkbox').uncheck();
  await expect(column(page, 'author')).toHaveCount(0);
  await props.getByRole('button', { name: 'Rename rating' }).click();
  await props.getByRole('textbox', { name: 'Display Name of rating' }).fill('Stars');
  await props.getByRole('textbox', { name: 'Display Name of rating' }).press('Enter');
  await expect(column(page, 'rating')).toContainText('Stars');
  await props.getByRole('button', { name: 'Add Formula…' }).click();
  const form = props.getByTestId('base-formula-form');
  await form.getByLabel('Name').fill('shout');
  await form.getByLabel('Formula').fill('author.lower(');
  await expect(form.getByRole('status')).toContainText('Can’t read this formula');
  await expect(form.getByRole('button', { name: 'Add Formula' })).toBeDisabled();
  await form.getByLabel('Formula').fill('file.name.lower()');
  await expect(form.getByRole('status')).toContainText('Text. On ');
  await form.getByRole('button', { name: 'Add Formula' }).click();
  await expect(cell(page, 'Dune', 'formula.shout')).toHaveText('dune.md');
  await page.keyboard.press('Escape');
  await page.getByTestId('base-options').click();
  await expect(page.getByRole('menuitem', { name: /^Properties…/ })).toContainText('6 Shown');
  await page.keyboard.press('Escape');

  // Results…: at most 10, then all; Export CSV… downloads the rows.
  await openTool(page, 'Results');
  const results = page.getByTestId('base-results');
  await results.getByLabel('Show at Most').selectOption('10');
  await page.getByTestId('base-options').click();
  await expect(page.getByRole('menuitem', { name: /^Results…/ })).toContainText('First 10');
  await page.keyboard.press('Escape');
  await openTool(page, 'Results');
  const download = page.waitForEvent('download');
  await page.getByTestId('base-results').getByRole('button', { name: 'Export CSV…' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Reading List – All Books.csv');
  expect(errors).toEqual([]);
});

test('views: Add View asks a unique name and a layout, Rename, Duplicate, Reorder, Delete asks first', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);
  const tabs = page.getByTestId('base-view-tab');

  await page.getByTestId('base-add-view').click();
  const add = page.getByTestId('base-new-view');
  await expect(add.getByRole('button', { name: 'Add View' })).toBeDisabled();
  await add.getByRole('textbox', { name: 'View Name' }).fill('all books');
  await expect(add.getByRole('status')).toHaveText('This base already has a view with that name.');
  await add.getByRole('textbox', { name: 'View Name' }).fill('To Read');
  await add.getByRole('radio', { name: 'Table' }).check();
  await add.getByRole('button', { name: 'Add View' }).click();
  await expect(tabs).toHaveText(['All Books', 'To Read']);
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');

  // Its own filter: only To Read, while All Books keeps every note.
  await column(page, 'status')
    .getByRole('button', { name: /^Filter status/ })
    .click();
  await page
    .getByTestId('base-column-filter')
    .getByRole('button', { name: 'Add Condition' })
    .click();
  await page
    .getByTestId('base-column-filter')
    .getByRole('combobox', { name: 'Value' })
    .selectOption('To Read');
  await page.keyboard.press('Escape');
  await expect(names(page)).toHaveText(['Braiding Sweetgrass']);
  await tabs.nth(0).click();
  await expect(rows(page)).toHaveCount(5);

  // Rename keeps names unique; Duplicate copies every setting as “Name Copy”.
  await tabs.nth(1).click();
  await page.getByTestId('base-view-menu').click();
  await page.getByRole('menuitem', { name: 'Rename View' }).click();
  await page.getByRole('textbox', { name: 'View Name' }).fill('Next Up');
  await page.getByRole('textbox', { name: 'View Name' }).press('Enter');
  await expect(tabs).toHaveText(['All Books', 'Next Up']);
  await page.getByTestId('base-view-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate View' }).click();
  await expect(tabs).toHaveText(['All Books', 'Next Up', 'Next Up Copy']);
  await expect(names(page)).toHaveText(['Braiding Sweetgrass']);

  // A tab dragged along the strip moves its view (PEN-311 item 12): to the start, before All Books.
  const drags = page.getByTestId('base-view-drag');
  await drags.nth(2).dragTo(drags.nth(0), { targetPosition: { x: 4, y: 10 } });
  await expect(tabs).toHaveText(['Next Up Copy', 'All Books', 'Next Up']);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  // Where dragging is awkward, the view's menu moves it one place.
  await page.getByTestId('base-view-menu').click();
  await expect(page.getByRole('menuitem', { name: 'Move Left' })).toBeDisabled();
  await page.getByRole('menuitem', { name: 'Move Right' }).click();
  await expect(tabs).toHaveText(['All Books', 'Next Up Copy', 'Next Up']);

  // Delete View… asks first.
  await page.getByTestId('base-view-menu').click();
  await page.getByRole('menuitem', { name: 'Delete View…' }).click();
  const confirm = page.getByTestId('base-delete-view');
  await expect(confirm.getByRole('heading')).toHaveText('Delete “Next Up Copy”?');
  await confirm.getByRole('button', { name: 'Delete View' }).click();
  await expect(tabs).toHaveText(['All Books', 'Next Up']);

  // The arrow keys move between the tabs.
  await tabs.nth(1).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.nth(0)).toBeFocused();
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

test('the Table edits notes in place, from the mouse and the keyboard, and git has both files', async ({
  page,
  host,
  notebook,
}) => {
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  const { noteIds, remote } = seeded(notebook);
  await openBase(page, noteIds[0]!);

  // A text cell: click, type, Enter.
  await cell(page, 'Dune', 'author').getByRole('button').click();
  await cell(page, 'Dune', 'author').getByRole('textbox').fill('F. Herbert');
  await cell(page, 'Dune', 'author').getByRole('textbox').press('Enter');
  await expect(cell(page, 'Dune', 'author')).toHaveText('F. Herbert');
  await expect(cell(page, 'Dune', 'author')).toBeFocused();

  // A Select: its picker, from the chips.
  await cell(page, 'Braiding Sweetgrass', 'status').getByTestId('option-picker').click();
  await page.getByTestId('option-menu').getByRole('option', { name: 'Reading' }).click();
  await expect(cell(page, 'Braiding Sweetgrass', 'status')).toHaveText('Reading');

  // The keyboard: arrows move, Enter edits a number, Enter saves, Escape leaves it as it was.
  await cell(page, 'Dune', 'author').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(cell(page, 'Dune', 'rating')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(cell(page, 'Piranesi', 'rating')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('4.5');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('4.5');
  await expect(cell(page, 'Piranesi', 'rating')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('1');
  await page.keyboard.press('Escape');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('4.5');
  // Half a number is not an empty one: the rating stays.
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('5e');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('4.5');
  await expect(cell(page, 'Piranesi', 'rating')).toBeFocused();

  // Tab saves and goes on to the next cell; ⌘Z puts the value back, ⇧⌘Z makes the change again.
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('2');
  await page.keyboard.press('Tab');
  await expect(cell(page, 'Piranesi', 'author')).toBeFocused();
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('2');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('4.5');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('2');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('4.5');

  // As in a spreadsheet: typing writes over the value, and Delete empties the cell.
  await cell(page, 'Piranesi', 'rating').focus();
  await page.keyboard.type('31');
  await expect(cell(page, 'Piranesi', 'rating').getByRole('spinbutton')).toHaveValue('31');
  await page.keyboard.press('Escape');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('4.5');
  await expect(cell(page, 'Piranesi', 'rating')).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('');
  await expect(cell(page, 'Piranesi', 'rating')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'Piranesi', 'rating')).toHaveText('4.5');
  // Typing on a Select looks for the option.
  await cell(page, 'Piranesi', 'status').focus();
  await page.keyboard.type('Readi');
  await expect(page.getByTestId('option-menu').getByRole('option')).toHaveText([
    'Reading',
    'Create “Readi”',
  ]);
  await page.keyboard.press('Escape');

  await expect(page.getByTestId('base-summaries')).toContainText('Average: 3.63');

  // In git: the note's file holds the new values, and the base's file its view.
  const front = (id: string) => (remoteMarkdown(host, remote, id) ?? '').split('\n---\n')[0] ?? '';
  await syncNow(page);
  await expect.poll(() => front(noteIds[1]!)).toContain('author: F. Herbert');
  expect(front(noteIds[2]!)).toContain('rating: 4.5');
  expect(front(noteIds[4]!)).toContain('status: Reading');
  const base = remoteFiles(host, remote).find((path) => path.endsWith('Reading List.base'));
  expect(base).toBe('Reading/Reading List.base');
  expect(remoteText(host, remote, base!)).toContain('name: All Books');
  expect(errors).toEqual([]);
});

test('New Note fills in what the filter pins, in New Notes Go In’s folder, and says where', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);

  // A view filtered to To Read: its new note is To Read, in Reading (the folder the filter names).
  await column(page, 'status')
    .getByRole('button', { name: /^Filter status/ })
    .click();
  await page
    .getByTestId('base-column-filter')
    .getByRole('button', { name: 'Add Condition' })
    .click();
  await page
    .getByTestId('base-column-filter')
    .getByRole('combobox', { name: 'Value' })
    .selectOption('To Read');
  await page.keyboard.press('Escape');
  await page.getByTestId('base-new-note').click();
  await expect(page.getByTestId('base-new-note-toast')).toHaveText(/New note in “Reading”/);
  await expect(page.getByTestId('note-title')).toBeFocused();
  await page.keyboard.type('Wolf Hall');
  await page.getByRole('tab', { name: /Reading List/ }).click();
  await expect(names(page)).toHaveText(['Braiding Sweetgrass', 'Wolf Hall']);
  await expect(cell(page, 'Wolf Hall', 'status')).toHaveText('To Read');

  // Base Settings…: New Notes Go In Lists.
  await page.getByTestId('base-menu').click();
  await page.getByRole('menuitem', { name: 'Base Settings…' }).click();
  const settings = page.getByTestId('base-settings');
  await expect(settings.getByTestId('base-new-in')).toHaveText('Automatic (Reading)');
  await settings.getByTestId('base-new-in').click();
  await page.getByRole('combobox').last().fill('Lists');
  await page.keyboard.press('Enter');
  await expect(settings.getByTestId('base-new-in')).toHaveText('Lists');
  await page.keyboard.press('Escape');
  await page.getByTestId('base-new-note').click();
  await expect(page.getByText('New note in “Lists”')).toBeVisible();
  expect(errors).toEqual([]);
});

test('View Settings… sets the row height and the summary row; a summary is picked per column', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);
  await page.getByTestId('base-view-menu').click();
  await page.getByRole('menuitem', { name: 'View Settings…' }).click();
  const settings = page.getByTestId('base-view-settings');
  await settings.getByRole('radio', { name: 'Tall' }).check();
  await expect(table(page)).toHaveAttribute('data-row-height', 'tall');
  await expect(rows(page).first()).toHaveCSS('height', '72px');
  await settings.getByRole('switch', { name: 'Summary Row' }).uncheck();
  await expect(page.getByTestId('base-summaries')).toHaveCount(0);
  await settings.getByRole('switch', { name: 'Summary Row' }).check();
  await page.keyboard.press('Escape');

  // A column's summary: Max for rating, then none.
  await page.getByRole('button', { name: /^Summary of rating/ }).click();
  await page.getByRole('menuitem', { name: 'Max' }).click();
  await expect(page.getByTestId('base-summaries')).toContainText('Max: 5');
  await page.getByRole('button', { name: /^Summary of author/ }).click();
  await page.getByRole('menuitem', { name: 'Unique' }).click();
  await expect(page.getByTestId('base-summaries')).toContainText('Unique: 5');
  expect(errors).toEqual([]);
});

/** Add View: a name and a layout. */
async function addView(page: Page, name: string, layout: 'Board' | 'Cards') {
  await page.getByTestId('base-add-view').click();
  const box = page.getByTestId('base-new-view');
  await box.getByRole('textbox', { name: 'View Name' }).fill(name);
  await box.locator('label', { hasText: layout }).click();
  await box.getByRole('button', { name: 'Add View' }).click();
  await expect(page.getByRole('tab', { name: new RegExp(name) })).toHaveAttribute(
    'aria-selected',
    'true',
  );
}

const lane = (page: Page, name: string) =>
  page.getByTestId('base-lane').filter({ has: page.locator('.bx-lanehead', { hasText: name }) });
const laneCards = (page: Page, name: string) =>
  lane(page, name).getByTestId('base-card').locator('.bx-cardtitle');

test('a Board: lanes from status in its options’ order, cards dragged and moved, New Note per lane', async ({
  page,
  host,
  notebook,
}) => {
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  const { noteIds, remote } = seeded(notebook);
  await openBase(page, noteIds[0]!);
  await addView(page, 'By Status', 'Board');

  // Lanes from the first Select among the columns, in its options' order, and a None lane.
  await expect(page.getByTestId('base-lane').locator('.bx-lanehead')).toHaveText([
    /^To Read1$/,
    /^Reading1$/,
    /^Finished2$/,
    /^Abandoned1$/,
    /^No status0$/,
  ]);
  // With no lanes, Choose Lanes From… opens View Settings.
  await page.getByTestId('base-view-menu').click();
  await page.getByRole('menuitem', { name: 'View Settings…' }).click();
  const settings = page.getByTestId('base-view-settings');
  await settings.getByLabel('Lanes From').selectOption('');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('base-board')).toContainText(
    'A Board needs a property for its lanes.',
  );
  await page.getByRole('button', { name: 'Choose Lanes From…' }).click();
  await settings.getByLabel('Lanes From').selectOption('status');
  await expect(page.getByTestId('base-lane')).toHaveCount(5);
  await expect(laneCards(page, 'Finished')).toHaveText(['Piranesi', 'The Overstory']);
  await page.keyboard.press('Escape');

  // Dragged from To Read to Reading: the lane lights while the card is over it.
  await lane(page, 'To Read')
    .getByTestId('base-card')
    .filter({ hasText: 'Braiding Sweetgrass' })
    .dragTo(lane(page, 'Reading'));
  await expect(laneCards(page, 'Reading')).toHaveText(['Braiding Sweetgrass', 'Dune']);
  await expect(lane(page, 'To Read').getByTestId('base-card')).toHaveCount(0);

  // Move To from the card's menu, for the keyboard.
  await lane(page, 'Finished')
    .getByTestId('base-card')
    .filter({ hasText: 'Piranesi' })
    .getByTestId('base-card-menu')
    .click();
  await page.getByRole('menuitem', { name: 'Abandoned' }).click();
  await expect(laneCards(page, 'Abandoned')).toHaveText(['Middlemarch', 'Piranesi']);

  // To the None lane: the property goes.
  await lane(page, 'Abandoned')
    .getByTestId('base-card')
    .filter({ hasText: 'Middlemarch' })
    .getByTestId('base-card-menu')
    .click();
  await page.getByRole('menuitem', { name: 'No status' }).click();
  await expect(laneCards(page, 'No status')).toHaveText(['Middlemarch']);

  // A card shows the view's fields: author, rating, genres' chips.
  const dune = lane(page, 'Reading').getByTestId('base-card').filter({ hasText: 'Dune' });
  await expect(dune).toContainText('Frank Herbert');
  await expect(dune.locator('.opt-chip')).toHaveText(['Fiction', 'Climate']);

  // Lane Width and the None lane, in View Settings.
  await page.getByTestId('base-view-menu').click();
  await page.getByRole('menuitem', { name: 'View Settings…' }).click();
  await settings.locator('label', { hasText: 'Wide' }).click();
  await expect
    .poll(async () => (await page.getByTestId('base-lane').first().boundingBox())!.width)
    .toBe(340);
  await settings.getByRole('switch', { name: 'Show the No status Lane' }).uncheck();
  await expect(lane(page, 'No status')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // New Note in the Finished lane: Finished set, the note opens.
  await lane(page, 'Finished').getByRole('button', { name: 'New Note in Finished' }).click();
  await expect(page.getByTestId('base-new-note-toast')).toContainText('New note in “Reading”');

  // In git: the notes' files hold the new values.
  const front = (id: string) => (remoteMarkdown(host, remote, id) ?? '').split('\n---\n')[0] ?? '';
  await syncNow(page);
  await expect.poll(() => front(noteIds[4]!)).toContain('status: Reading');
  expect(front(noteIds[2]!)).toContain('status: Abandoned');
  expect(front(noteIds[5]!)).not.toContain('status:');
  expect(errors).toEqual([]);
});

test('Cards: a picture from a property or none, its fit and shape, the card size, and groups', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);
  await addView(page, 'Covers', 'Cards');
  const cards = page.getByTestId('base-cards');
  await expect(cards.getByTestId('base-gcard')).toHaveCount(5);
  await expect(cards.locator('.bx-picture')).toHaveCount(0);

  await page.getByTestId('base-view-menu').click();
  await page.getByRole('menuitem', { name: 'View Settings…' }).click();
  const settings = page.getByTestId('base-view-settings');
  await settings.getByLabel('Picture', { exact: true }).selectOption({ label: 'Property: cover' });
  await expect(cards.getByRole('img', { name: 'Colour of Dune' })).toHaveCSS(
    'background-color',
    'rgb(184, 134, 43)',
  );
  await expect(cards.getByTestId('base-no-picture')).toHaveCount(4);
  const picture = cards.locator('.bx-picture').first();
  const portrait = await picture.boundingBox();
  expect(portrait!.height / portrait!.width).toBeCloseTo(1.5, 1);
  await settings.getByLabel('Picture Shape').selectOption('square');
  await expect
    .poll(async () => {
      const box = await picture.boundingBox();
      return Math.round((box!.height / box!.width) * 10) / 10;
    })
    .toBe(1);
  await settings.locator('label', { hasText: 'Large' }).click();
  await expect
    .poll(async () => (await cards.getByTestId('base-gcard').first().boundingBox())!.width)
    .toBeGreaterThanOrEqual(260);
  await settings.locator('label', { hasText: 'Contain' }).click();
  await expect(settings.getByRole('radio', { name: 'Contain' })).toBeChecked();
  await page.keyboard.press('Escape');

  // Grouped: a section for each status.
  await openTool(page, 'Group');
  await page.getByTestId('base-group').getByLabel('Group By').selectOption('status');
  await page.keyboard.press('Escape');
  await expect(cards.locator('.bx-cardgrouphead')).toHaveText([
    /^To Read1$/,
    /^Reading1$/,
    /^Finished2$/,
    /^Abandoned1$/,
  ]);
  expect(errors).toEqual([]);
});

test('a base has the note panel’s Metadata, Comments and History (PEN-311 item 11)', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);
  // The strip has a base's three tabs: no Backlinks or Local Graph, it has no text.
  const strip = page.getByRole('tablist', { name: 'Note panel' });
  await expect(strip.getByRole('tab')).toHaveCount(3);
  for (const id of ['info', 'comments', 'history']) {
    await expect(page.getByTestId(`note-tab-${id}`)).toBeVisible();
  }

  // Metadata: its details, with no tags, properties or counts of text.
  const infoTab = page.getByTestId('note-tab-info');
  if ((await infoTab.getAttribute('aria-selected')) !== 'true') await infoTab.click();
  const info = page.getByRole('complementary', { name: 'Metadata' });
  await expect(info.getByTestId('info-folder')).toBeVisible();
  await expect(info.getByTestId('info-id')).toBeVisible();
  await expect(info.getByTestId('info-words')).toHaveCount(0);
  await expect(info.getByRole('heading', { name: 'Tags' })).toHaveCount(0);

  // Comments: a thread on the base as a whole, as on a note.
  await page.getByTestId('note-tab-comments').click();
  const comments = page.getByTestId('comments-panel');
  await comments.getByTestId('comments-add-note').click();
  await comments.getByTestId('comment-new').fill('Add a Rating column');
  await comments.getByTestId('comment-new-send').click();
  await expect(comments.getByTestId('comment-thread')).toHaveCount(1);
  await expect(comments.getByTestId('comment-thread')).toContainText('Add a Rating column');
  await expect(page.getByTestId('note-tab-comments')).toHaveAccessibleName('Comments, 1 open');

  // History: the base's versions.
  await page.getByTestId('note-tab-history').click();
  await expect(page.getByRole('list', { name: 'Versions' })).toBeVisible();
  // The base keeps working beside the panel.
  await expect(rows(page)).toHaveCount(5);
  expect(errors).toEqual([]);
});

test('Table view has flush left/right edges, Board view matches 12 px outer margins to column gap', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);

  // Table view: zero left and right outer padding, grid flush with the table body's edges.
  const tableBody = page.getByTestId('base-table-body');
  await expect(tableBody).toHaveCSS('padding-left', '0px');
  await expect(tableBody).toHaveCSS('padding-right', '0px');
  const bodyBox = (await tableBody.boundingBox())!;
  const gridBox = (await table(page).boundingBox())!;
  expect(Math.round(gridBox.x)).toBe(Math.round(bodyBox.x));
  expect(Math.round(gridBox.x + gridBox.width)).toBeGreaterThanOrEqual(
    Math.round(bodyBox.x + bodyBox.width) - 1,
  );

  // Board view: left/right outer margins match the 12 px inter-column gap.
  await addView(page, 'Board Margins', 'Board');
  const board = page.getByTestId('base-board');
  await expect(board).toHaveCSS('padding-left', '0px');
  await expect(board).toHaveCSS('padding-right', '0px');
  const lanes = board.locator('.bx-lanes');
  await expect(lanes).toHaveCSS('padding-left', '12px');
  await expect(lanes).toHaveCSS('padding-right', '12px');
  await expect(lanes).toHaveCSS('column-gap', '12px');
  const boardBox = (await board.boundingBox())!;
  const firstLane = (await page.getByTestId('base-lane').nth(0).boundingBox())!;
  const secondLane = (await page.getByTestId('base-lane').nth(1).boundingBox())!;
  expect(Math.round(firstLane.x - boardBox.x)).toBe(12);
  expect(Math.round(secondLane.x - (firstLane.x + firstLane.width))).toBe(12);
  expect(errors).toEqual([]);
});

test('Table column header context menu hides non-name columns, persists, and disables Name', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);

  // Right-click a non-name column header → Hide Column removes it and persists across reload.
  await expect(column(page, 'author')).toHaveCount(1);
  await column(page, 'author').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Column Options' });
  await expect(menu).toBeVisible();
  const hide = menu.getByRole('menuitem', { name: 'Hide Column' });
  await expect(hide).toBeEnabled();
  await hide.click();
  await expect(menu).toBeHidden();
  await expect(column(page, 'author')).toHaveCount(0);

  // Reloading keeps the column hidden and Properties… reflects it.
  await page.reload();
  await expect(page.getByTestId('base-page')).toBeVisible({ timeout: 30_000 });
  await expect(rows(page)).toHaveCount(5, { timeout: 30_000 });
  await expect(column(page, 'author')).toHaveCount(0);
  await openTool(page, 'Properties');
  await expect(
    page.getByTestId('base-properties').locator('[data-property="author"]').getByRole('checkbox'),
  ).not.toBeChecked();
  await page.keyboard.press('Escape');

  // Right-clicking the primary Name column shows Hide Column disabled; Escape still closes it.
  await column(page, 'file.name').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(hide).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(column(page, 'file.name').locator('.bx-hsort')).toBeFocused();

  // Keyboard Shift+F10 opens the column context menu and Escape restores focus to the header.
  const ratingSort = column(page, 'rating').locator('.bx-hsort');
  await ratingSort.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(hide).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(ratingSort).toBeFocused();
  expect(errors).toEqual([]);
});

test('multi-select and bulk actions work across Table, Board and Cards (PEN-352)', async ({
  page,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openBase(page, seeded(notebook).noteIds[0]!);

  // Table: select two rows via checkboxes, bulk-update status, and undo it.
  const rowOf = (title: string) =>
    rows(page).filter({ has: page.locator('.bx-title', { hasText: title }) });
  await rowOf('Dune').getByTestId('base-row-select').check();
  await rowOf('Piranesi').getByTestId('base-row-select').check();
  const bar = page.getByTestId('base-bulk-bar');
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId('base-bulk-count')).toHaveText('2 Selected');

  await bar.getByTestId('base-bulk-property').click();
  const propDialog = page.getByTestId('base-bulk-property-dialog');
  await expect(propDialog).toBeVisible();
  // Set needs a value: an empty one would take the rating off both.
  await propDialog.getByTestId('base-bulk-property-name').selectOption('rating');
  await expect(propDialog.getByTestId('base-bulk-property-apply')).toBeDisabled();
  await propDialog.getByTestId('base-bulk-property-name').selectOption('status');
  await propDialog.getByRole('button', { name: 'To Read', exact: true }).click();
  await propDialog.getByTestId('base-bulk-property-apply').click();
  await expect(propDialog).toBeHidden();
  await expect(cell(page, 'Dune', 'status')).toContainText('To Read');
  await expect(cell(page, 'Piranesi', 'status')).toContainText('To Read');

  // The bar keeps to one line, and the toast with Undo shows above it, off its buttons.
  const undoToast = page.getByTestId('base-bulk-undo-toast');
  await expect(undoToast).toBeVisible();
  await expect
    .poll(async () => {
      const toastBox = await undoToast.boundingBox();
      const barBox = await bar.boundingBox();
      return toastBox && barBox ? barBox.y - (toastBox.y + toastBox.height) : -1;
    })
    .toBeGreaterThan(0);
  const count = (await bar.getByTestId('base-bulk-count').boundingBox())!;
  const clear = (await bar.getByTestId('base-bulk-clear').boundingBox())!;
  expect(Math.abs(count.y + count.height / 2 - (clear.y + clear.height / 2))).toBeLessThan(4);

  // Undo restores each note's prior status.
  await page.getByTestId('base-bulk-undo').click();
  await expect(cell(page, 'Dune', 'status')).toContainText('Reading');
  await expect(cell(page, 'Piranesi', 'status')).toContainText('Finished');

  // The Tags menu opens upward, inside the window, from the bar at its foot.
  await bar.getByTestId('base-bulk-tags').click();
  await expect(page.getByRole('menuitem', { name: 'Remove Tag…' })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');

  // Escape clears the selection, also from a row's checkbox, which keeps focus after a click.
  await rowOf('Dune').getByTestId('base-row-select').focus();
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();

  // Select All selects every visible row, then Clear clears it.
  await page.getByTestId('base-select-all').check();
  await expect(bar.getByTestId('base-bulk-count')).toHaveText('5 Selected');
  await bar.getByTestId('base-bulk-clear').click();
  await expect(bar).toBeHidden();

  // Add a Board view: select two cards and verify selection persists until cleared or view changes.
  await addView(page, 'Board', 'Board');
  await expect(page.getByTestId('base-board')).toBeVisible();
  const duneCard = page.getByTestId('base-card').filter({ hasText: 'Dune' });
  const piranesiCard = page.getByTestId('base-card').filter({ hasText: 'Piranesi' });
  await duneCard.getByTestId('base-card-select').check();
  await piranesiCard.getByTestId('base-card-select').check();
  await expect(bar.getByTestId('base-bulk-count')).toHaveText('2 Selected');
  // Move To in a selected card's menu moves every selected card.
  await duneCard.getByTestId('base-card-menu').click();
  await page.getByRole('menuitem', { name: 'Abandoned', exact: true }).click();
  await expect(laneCards(page, 'Abandoned')).toHaveCount(3);
  await expect(laneCards(page, 'Abandoned').filter({ hasText: 'Dune' })).toHaveCount(1);
  await expect(laneCards(page, 'Abandoned').filter({ hasText: 'Piranesi' })).toHaveCount(1);

  // Add a Cards view: switching views clears selection, and Cards checkboxes select cleanly.
  await addView(page, 'Covers', 'Cards');
  await expect(page.getByTestId('base-cards')).toBeVisible();
  await expect(bar).toBeHidden();
  const firstGridCard = page.getByTestId('base-gcard').first();
  await firstGridCard.getByTestId('base-card-select').check();
  await expect(bar.getByTestId('base-bulk-count')).toHaveText('1 Selected');
  await bar.getByTestId('base-bulk-clear').click();
  await expect(bar).toBeHidden();
  expect(errors).toEqual([]);
});

test('on a phone, a base’s header sits under the app bar, not behind it', async ({
  page,
  notebook,
}) => {
  await openBase(page, seeded(notebook).noteIds[0]!);
  await page.setViewportSize({ width: 390, height: 844 });
  const appBar = page.locator('.bx-route > .app-bar');
  await expect(appBar).toBeVisible();
  const header = page.locator('.bx-columns');
  const bottom = async () => {
    const box = (await appBar.boundingBox())!;
    return box.y + box.height;
  };
  // The table draws again at the new width: until its header is back, there is no place to compare.
  await expect
    .poll(async () => {
      const box = await header.boundingBox();
      return box ? box.y - Math.floor(await bottom()) : null;
    })
    .toBeGreaterThanOrEqual(0);
});

test.describe('tall Board column', () => {
  test.use({
    seed: {
      folders: ['Tasks'],
      schema: {
        status: {
          type: 'select',
          options: [
            { value: 'Doing', colour: 'ochre' },
            { value: 'Done', colour: 'moss' },
          ],
        },
      },
      notes: [
        {
          title: 'Sprint Board',
          folder: 'Tasks',
          kind: 'base',
          base: {
            filters: { and: ['file.inFolder("Tasks")'] },
            formulas: {},
            properties: {},
            summaries: {},
            views: [
              {
                id: 'board',
                type: 'kanban',
                name: 'Board',
                order: ['file.name', 'status'],
                groupBy: { property: 'status', direction: 'ASC' as const },
              },
            ],
          },
        },
        ...Array.from({ length: 20 }, (_, index) => ({
          title: `Task ${String(index + 1).padStart(2, '0')}`,
          folder: 'Tasks',
          properties: { status: 'Doing' },
        })),
        {
          title: 'Shipped Item',
          folder: 'Tasks',
          properties: { status: 'Done' },
        },
      ],
    },
  });

  test('Board headers stay pinned while scrolling a tall lane, card menu stays unclipped, and narrow viewports work', async ({
    page,
    notebook,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    const { noteIds } = seeded(notebook);
    await page.setViewportSize({ width: 1440, height: 620 });
    await page.goto(`/notes/${noteIds[0]!}`);
    await expect(page.getByTestId('base-board')).toBeVisible({ timeout: 30_000 });

    const doing = lane(page, 'Doing');
    const head = doing.locator('.bx-lanehead');
    const scroller = doing.locator('.bx-lanecards');
    const newBtn = doing.getByRole('button', { name: 'New Note in Doing' });
    await expect(doing.getByTestId('base-card')).toHaveCount(20, { timeout: 30_000 });

    // The tall lane scrolls its cards internally while header and New Note stay pinned.
    const metrics = await scroller.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight + 100);
    const headBefore = (await head.boundingBox())!;
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const headAfter = (await head.boundingBox())!;
    expect(Math.round(headAfter.y)).toBe(Math.round(headBefore.y));
    const newBox = (await newBtn.boundingBox())!;
    expect(newBox.y + newBox.height).toBeLessThanOrEqual(620);

    // Card menu on the last scrolled card renders in the window layer, unclipped, and moves the card.
    const lastCard = doing.getByTestId('base-card').filter({ hasText: 'Task 20' });
    await expect(lastCard).toBeVisible();
    await lastCard.getByTestId('base-card-menu').click();
    const cardMenu = page.getByRole('menu', { name: 'Task 20 Actions' });
    await expect(cardMenu).toBeVisible();
    const menuBox = (await cardMenu.boundingBox())!;
    expect(menuBox.y).toBeGreaterThanOrEqual(0);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(620);
    await cardMenu.getByRole('menuitem', { name: 'Done' }).click();
    await expect(laneCards(page, 'Done')).toContainText(['Task 20']);
    await expect(doing.getByTestId('base-card')).toHaveCount(19);

    // Narrow viewport (390×844): lane height stays constrained and header stays pinned on scroll.
    await page.setViewportSize({ width: 390, height: 844 });
    // Wait for the phone-layout reflow to paint before reading bounding boxes: immediately after
    // shrinking from desktop to 390×844, doing.boundingBox() can transiently return null for a
    // frame while the shell layout switches (W11).
    let narrowLaneHeight = 0;
    await expect
      .poll(async () => {
        const box = await doing.boundingBox();
        narrowLaneHeight = box?.height ?? 0;
        return narrowLaneHeight;
      })
      .toBeGreaterThan(200);
    expect(narrowLaneHeight).toBeLessThanOrEqual(844);
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    // Measured once the resize has laid out: read straight after it, the head could still be
    // where the wider layout put it (18 px off on a busy machine).
    const headY = async () => {
      const box = await head.boundingBox();
      return box ? Math.round(box.y) : null;
    };
    let settled: number | null = null;
    await expect
      .poll(async () => {
        const now = await headY();
        const same = now !== null && now === settled;
        settled = now;
        return same;
      })
      .toBe(true);
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect.poll(headY).toBe(settled);
    expect(errors).toEqual([]);
  });
});
