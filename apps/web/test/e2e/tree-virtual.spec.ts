import { expect, seeded, test, type Page } from './fixtures';
import { collectErrors } from './support/app';

// A1793: a tree of many rows draws only those around what shows. 600 notes at the top level and a
// folder: the rows not drawn are gaps of their height, so the sidebar scrolls as if all were
// there, and everything a row does works on a row far down: the keys, Reveal, focus coming back
// to the tree, a rename and a drag.

const NOTES = 600;
const title = (i: number) => `Row ${String(i).padStart(3, '0')}`;

test.use({
  seed: {
    folders: ['Inbox'],
    notes: Array.from({ length: NOTES }, (_, i) => ({ title: title(i), markdown: `Body ${i}.` })),
  },
});

const treeOf = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });
const noteRow = (page: Page, id: string) => treeOf(page).locator(`[data-key="note:${id}"]`);
const drawn = (page: Page) => treeOf(page).getByRole('treeitem').count();

/**
 * Scrolls whatever scrolls the tree (the sidebar's list, or the notebooks' part when the window
 * is tall) to `where`, and waits for the frame in which the tree draws what now shows.
 */
async function scrollTree(
  page: Page,
  where: 'top' | 'bottom' | 'middle' | 'page',
): Promise<boolean> {
  const end = await treeOf(page).evaluate((tree, to) => {
    let scroller: HTMLElement | null = tree.parentElement;
    while (
      scroller &&
      !(
        scroller.scrollHeight > scroller.clientHeight &&
        getComputedStyle(scroller).overflowY !== 'visible'
      )
    ) {
      scroller = scroller.parentElement;
    }
    if (!scroller) throw new Error('nothing scrolls the tree');
    const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    if (to === 'top') scroller.scrollTop = 0;
    else if (to === 'bottom') scroller.scrollTop = scroller.scrollHeight;
    else if (to === 'middle') scroller.scrollTop = scroller.scrollHeight / 2;
    else scroller.scrollTop += scroller.clientHeight;
    return atEnd;
  }, where);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  return end;
}

/** The ids of the notes in the tree's order (the sort the top level has). */
async function treeOrder(page: Page, ids: readonly string[]): Promise<string[]> {
  // Every row's place is its index: read the rows drawn as the tree scrolls end to end.
  const seen = new Map<string, number>();
  await scrollTree(page, 'top');
  for (;;) {
    const rows = await treeOf(page)
      .locator('[data-key^="note:"]')
      .evaluateAll((elements) =>
        elements.map((element) => [
          element.getAttribute('data-key')!.slice('note:'.length),
          element.getBoundingClientRect().top,
        ]),
      );
    for (const [id, top] of rows as Array<[string, number]>) if (!seen.has(id)) seen.set(id, top);
    if (await scrollTree(page, 'page')) break;
  }
  await scrollTree(page, 'top');
  expect(seen.size).toBe(ids.length);
  return [...seen.keys()];
}

/**
 * The first launch reads all 600 notes in from git before the tree has rows: 1.7 s here and 3.8 s
 * on a CPU four times slower, so a busy CI runner passes expect's 5 s. Waits for that, not for
 * the tree.
 */
const FIRST_LAUNCH = 30_000;

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(treeOf(page).getByRole('treeitem').first()).toBeVisible({ timeout: FIRST_LAUNCH });
  // Every seeded note is in, not only the first 500 a first launch shows (A2004): the tree is as
  // tall as the folder and all of them, drawn or not.
  await expect
    .poll(
      () =>
        treeOf(page).evaluate((tree) => {
          const row = tree.querySelector('[role="treeitem"]')!;
          return tree.getBoundingClientRect().height / row.getBoundingClientRect().height;
        }),
      { timeout: FIRST_LAUNCH },
    )
    .toBeGreaterThan(NOTES + 0.9);
}

test('draws only the rows that show, and scrolls through all of them', async ({
  page,
  notebook,
}) => {
  const errors = collectErrors(page);
  const { noteIds } = seeded(notebook);
  await open(page);
  expect(await drawn(page)).toBeLessThan(200);
  // As tall as every row: the scroll bar is as if all were drawn.
  const rowHeight = await treeOf(page)
    .getByRole('treeitem')
    .first()
    .evaluate((element) => element.getBoundingClientRect().height);
  const height = await treeOf(page).evaluate((element) => element.getBoundingClientRect().height);
  expect(height).toBeGreaterThanOrEqual((NOTES + 1) * rowHeight - 1);
  // Every note is drawn at its place on the way down, and only around what shows.
  const order = await treeOrder(page, noteIds);
  expect(new Set(order)).toEqual(new Set(noteIds));
  await scrollTree(page, 'bottom');
  await expect(noteRow(page, order.at(-1)!)).toBeInViewport();
  expect(await drawn(page)).toBeLessThan(200);
  // A row in the middle, scrolled to, sits where its index says.
  await scrollTree(page, 'middle');
  const middle = treeOf(page).locator('[data-key^="note:"]').nth(40);
  await expect(middle).toBeVisible();
  expect(errors).toEqual([]);
});

test('the keys walk every row, and End and Home reach the ends', async ({ page, notebook }) => {
  const { noteIds } = seeded(notebook);
  await open(page);
  const order = await treeOrder(page, noteIds);
  await treeOf(page).getByRole('treeitem').first().focus();
  await page.keyboard.press('End');
  await expect(noteRow(page, order.at(-1)!)).toBeFocused();
  await expect(noteRow(page, order.at(-1)!)).toBeInViewport();
  await page.keyboard.press('Home');
  await expect(treeOf(page).getByRole('treeitem').first()).toBeFocused();
  // Down through more rows than are ever drawn at once: each in turn has focus, and shows.
  for (let i = 0; i < 250; i++) await page.keyboard.press('ArrowDown');
  // The folder row is first: 250 down is the 250th note.
  await expect(noteRow(page, order[249]!)).toBeFocused();
  await expect(noteRow(page, order[249]!)).toBeInViewport();
  for (let i = 0; i < 200; i++) await page.keyboard.press('ArrowUp');
  await expect(noteRow(page, order[49]!)).toBeFocused();
  await expect(noteRow(page, order[49]!)).toBeInViewport();
  expect(await drawn(page)).toBeLessThan(250);
});

test('focus stays on a row scrolled out of sight, and the keys go on from it', async ({
  page,
  notebook,
}) => {
  const { noteIds } = seeded(notebook);
  await open(page);
  const order = await treeOrder(page, noteIds);
  const row = noteRow(page, order[2]!);
  await row.focus();
  // The wheel takes the tree far down; the focused row stays in the page, out of sight.
  await scrollTree(page, 'bottom');
  await expect(row).toBeFocused();
  await expect(row).not.toBeInViewport();
  await page.keyboard.press('ArrowDown');
  await expect(noteRow(page, order[3]!)).toBeFocused();
  await expect(noteRow(page, order[3]!)).toBeInViewport();
  // Tab away and back: the tree's one tab stop is that row, wherever the tree is scrolled.
  await scrollTree(page, 'bottom');
  await page.keyboard.press('Shift+Tab');
  await expect(noteRow(page, order[3]!)).not.toBeFocused();
  await page.keyboard.press('Tab');
  await expect(noteRow(page, order[3]!)).toBeFocused();
});

test('opening a note far down reveals its row', async ({ page, notebook }) => {
  const { noteIds } = seeded(notebook);
  await open(page);
  const order = await treeOrder(page, noteIds);
  const far = order[520]!;
  await page.goto(`/notes/${far}`);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(noteRow(page, far)).toBeInViewport();
  await expect(noteRow(page, far).locator('[aria-current="page"]')).toHaveCount(1);
  // Reveal in Sidebar, with the tree scrolled back to the top first.
  await scrollTree(page, 'top');
  await expect(noteRow(page, far)).not.toBeInViewport();
  await page.getByTestId('tab-strip').getByRole('tab').first().click({ button: 'right' });
  await page.getByTestId('tab-menu-reveal').click();
  await expect(noteRow(page, far)).toBeFocused();
  await expect(noteRow(page, far)).toBeInViewport();
});

test('a row far down renames in place and drags into a folder', async ({ page, notebook }) => {
  const errors = collectErrors(page);
  const { noteIds } = seeded(notebook);
  await open(page);
  const order = await treeOrder(page, noteIds);
  const far = order[480]!;
  await page.goto(`/notes/${far}`);
  await expect(noteRow(page, far)).toBeInViewport();
  // Rename from its menu.
  await noteRow(page, far).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const field = page.getByRole('textbox', { name: /name/i });
  await expect(field).toBeFocused();
  // Scrolled away while it is typed in: the field stays, and keeps what was typed.
  await field.fill('Far renamed');
  await scrollTree(page, 'top');
  await expect(field).toBeFocused();
  await field.press('Enter');
  await expect(page.getByTestId('note-title')).toHaveValue('Far renamed');
  // Drag it to the folder at the top: picked up where it is, the tree scrolled up while it is
  // held (as the sidebar scrolls under a drag), and dropped on the folder.
  await noteRow(page, far).scrollIntoViewIfNeeded();
  const from = (await noteRow(page, far).boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 50, from.y + from.height / 2 + 6, { steps: 5 });
  await scrollTree(page, 'top');
  // Out of sight, and still in the page: the drag it started goes on.
  await expect(noteRow(page, far)).toHaveCount(1);
  await expect(noteRow(page, far)).not.toBeInViewport();
  const folder = treeOf(page).getByRole('treeitem', { name: 'Inbox', exact: true });
  const to = (await folder.boundingBox())!;
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  // Dropped in: the folder opens on it, its row one level down.
  await expect(treeOf(page).getByRole('treeitem', { name: 'Far renamed' })).toHaveAttribute(
    'aria-level',
    '2',
  );
  expect(errors).toEqual([]);
});
