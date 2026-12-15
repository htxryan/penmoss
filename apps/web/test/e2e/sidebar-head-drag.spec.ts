import { expect, test, type Page } from './fixtures';

// A1795: the sidebar's head is the Mac window's first row, and its empty part drags the window.
// Once the tree scrolled, it stopped: Electron counts a row scrolled out of its box as where it
// would be, and the rows' `no-drag` (from the sidebar, a no-drag surface, and later in the DOM
// than the head) took the head's empty part. The rows now set no region of their own.
// A1796: one level of the tree is 12 px.

/**
 * The region Electron gives a point (A723, A1123): of the elements with one there, the last in
 * the DOM wins, as later regions are applied over earlier ones, and a scroll box's clip is not
 * taken into account.
 */
const regionAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([px, py]) => {
      let won = 'none';
      for (const element of document.querySelectorAll<HTMLElement>('body *')) {
        const style = getComputedStyle(element);
        const value = style.getPropertyValue('-webkit-app-region');
        if (value !== 'drag' && value !== 'no-drag') continue;
        if (style.visibility !== 'visible') continue;
        const at = element.getBoundingClientRect();
        if (px >= at.left && px < at.right && py >= at.top && py < at.bottom) won = value;
      }
      return won;
    },
    [x, y] as const,
  );

const box = async (page: Page, selector: string) => {
  const found = await page.locator(selector).first().boundingBox();
  expect(found, selector).not.toBeNull();
  return found!;
};

const NOTES = 120;

test.use({
  macWindow: true,
  seed: {
    folders: ['Plan', 'Plan/Systems'],
    notes: [
      { title: 'Foraging', folder: 'Plan/Systems' },
      ...Array.from({ length: NOTES }, (_, i) => ({ title: `Row ${String(i).padStart(3, '0')}` })),
    ],
  },
});

test('the sidebar head drags the window with the tree scrolled under it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-titlebar', 'compact');
  const tree = page.getByRole('tree', { name: 'Folders and notes' });
  await expect(tree.getByRole('treeitem', { name: 'Row 000' })).toBeVisible({ timeout: 30_000 });

  // The head's empty part: between Back and Forward and the pin.
  const head = await box(page, '.sb-head');
  const nav = await box(page, '.sb-head .history-nav');
  const pin = await box(page, '.sb-head .keep-on-top, .sb-head .sb-collapse');
  const point = { x: (nav.x + nav.width + pin.x) / 2, y: head.y + head.height / 2 };
  expect(point.x - (nav.x + nav.width)).toBeGreaterThan(8);
  expect(await regionAt(page, point.x, point.y)).toBe('drag');

  // The tree scrolled far down: rows lie under the head, out of sight.
  const scrolled = await page.locator('.sb-list').evaluate((list) => {
    list.scrollTop = list.scrollHeight;
    return list.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(head.height * 4);
  await expect(tree.getByRole('treeitem', { name: 'Row 000' })).not.toBeInViewport();
  const under = await tree.getByRole('treeitem').evaluateAll(
    (rows, y) =>
      rows.filter((row) => {
        const at = row.getBoundingClientRect();
        return at.top <= y && at.bottom > y;
      }).length,
    point.y,
  );
  expect(under).toBeGreaterThan(0);
  expect(await regionAt(page, point.x, point.y)).toBe('drag');

  // The head's buttons still take a click, and so do the rows that show.
  const back = await box(page, '.sb-head .history-nav button');
  expect(await regionAt(page, back.x + back.width / 2, point.y)).toBe('no-drag');
  expect(await regionAt(page, pin.x + pin.width / 2, point.y)).toBe('no-drag');
  const shown = (await tree.getByRole('treeitem').last().boundingBox())!;
  expect(await regionAt(page, shown.x + shown.width / 2, shown.y + shown.height / 2)).not.toBe(
    'drag',
  );
});

test('one level of the tree is 12 px, rows are compact 24 px, and indent guides show', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const tree = page.getByRole('tree', { name: 'Folders and notes' });
  const plan = tree.getByRole('treeitem', { name: 'Plan', exact: true });
  await expect(plan).toBeVisible({ timeout: 30_000 });
  await plan.locator('.twisty').click();
  const systems = tree.getByRole('treeitem', { name: 'Systems', exact: true });
  await systems.locator('.twisty').click();
  const foraging = tree.getByRole('treeitem', { name: 'Foraging' });
  const topNote = tree.getByRole('treeitem', { name: 'Row 000' });
  await expect(foraging).toBeVisible();

  // Desktop tree rows are compact 24 px.
  expect((await plan.boundingBox())!.height).toBeCloseTo(24, 0);
  expect((await foraging.boundingBox())!.height).toBeCloseTo(24, 0);

  const centreX = async (row: typeof plan, part: string) => {
    const found = (await row.locator(part).first().boundingBox())!;
    return found.x + found.width / 2;
  };
  // Folders indent 12 px per level (chevron stands in for folder icon); notes align with a
  // sibling folder's twisty (VS Code style, measured by centre so the twisty's 120 ms rotation
  // transition never skews its left edge) and also step 12 px per level.
  await expect(plan.locator('.tree-icon')).toHaveCount(0);
  await expect(systems.locator('.tree-icon')).toHaveCount(0);
  expect(await centreX(systems, '.twisty')).toBeCloseTo((await centreX(plan, '.twisty')) + 12, 0);
  expect(await centreX(foraging, '.tree-icon')).toBeCloseTo(
    (await centreX(systems, '.twisty')) + 12,
    0,
  );
  expect(await centreX(foraging, '.tree-icon')).toBeCloseTo(
    (await centreX(topNote, '.tree-icon')) + 24,
    0,
  );

  // Vertical indent guides show at each ancestor level (0 on top level, 1 on depth 1, 2 on depth 2).
  await expect(plan.locator('.tree-guide')).toHaveCount(0);
  await expect(systems.locator('.tree-guide')).toHaveCount(1);
  await expect(foraging.locator('.tree-guide')).toHaveCount(2);
  await expect(foraging.locator('.tree-guide').first()).toBeVisible();
});
