import { expect, test, type Locator, type Page } from './fixtures';

// PEN-368: split panes in the main window. Split Right and Split Down (the tab menu, the palette)
// open the tab in a new pane, each with its own strip; a click focuses a pane and the address
// and the commands follow it; a note open in two panes is one note; a tab moves between panes;
// the divider moves with the keys; stacked tabs; Close Pane; and a reload brings the panes back.

const RUN = `${Date.now().toString(36)}${100 + Math.floor(Math.random() * 900)}`;
const ALPHA = `Alpha ${RUN}`;
const BETA = `Beta ${RUN}`;
const GAMMA = `Gamma ${RUN}`;

test.use({
  seed: {
    name: 'Notes',
    notes: [
      { title: ALPHA, markdown: 'The first note.' },
      { title: BETA, markdown: 'The second note.' },
      { title: GAMMA, markdown: 'The third note.' },
    ],
  },
});

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

const panes = (page: Page) => page.getByTestId('note-pane');
const focused = (page: Page) => page.locator('[data-testid="note-pane"][data-focused]');
const pane = (page: Page, n: number) => panes(page).nth(n);
const tabsOf = (where: Locator) =>
  where.getByRole('tablist', { name: 'Open Tabs' }).getByRole('tab');
const tree = (page: Page) => page.getByTestId('note-list');
const row = (page: Page, title: string) =>
  tree(page).getByRole('link', { name: title, exact: true });

/** A pane's tabs' titles in strip order, the active one starred. */
async function titles(where: Locator): Promise<string[]> {
  return tabsOf(where).evaluateAll((items) =>
    items.map(
      (item) =>
        `${item.getAttribute('aria-selected') === 'true' ? '*' : ''}${item.querySelector('.tab-title bdi')?.textContent ?? ''}`,
    ),
  );
}

async function shows(where: Locator, title: string): Promise<void> {
  await expect(where.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(where.getByTestId('note-title')).toHaveValue(title);
}

async function palette(page: Page, title: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const dialog = page.getByRole('dialog', { name: 'Command Palette' });
  await dialog.getByRole('combobox').fill(title);
  await expect(dialog.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
}

const address = (page: Page) => new URL(page.url()).pathname;

test('split panes: split, focus, one note in two panes, move, resize, stack, close, reload', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1400, height: 860 });
  await page.goto('/');
  await expect(row(page, ALPHA)).toBeVisible({ timeout: 40_000 });

  // One pane, as before.
  await row(page, ALPHA).click();
  await shows(focused(page), ALPHA);
  await expect(panes(page)).toHaveCount(1);
  await expect(page.getByTestId('pane-divider')).toHaveCount(0);
  const alphaPath = address(page);

  // Split Right from the tab's menu: a pane on the right with the same note, focused.
  await tabsOf(pane(page, 0)).first().click({ button: 'right' });
  await page.getByTestId('tab-menu-split-right').click();
  await expect(panes(page)).toHaveCount(2);
  await expect(page.getByTestId('pane-divider')).toHaveCount(1);
  await expect(pane(page, 1)).toHaveAttribute('data-focused', '');
  await shows(pane(page, 1), ALPHA);
  const [left, right] = [await pane(page, 0).boundingBox(), await pane(page, 1).boundingBox()];
  expect(right!.x).toBeGreaterThan(left!.x + left!.width - 2);
  expect(Math.abs(left!.width - right!.width)).toBeLessThan(4);
  // A pane half the window is too narrow for the note's panel beside the text: it lies over it,
  // as in a narrow window, and the text keeps its width. The left note's panel, open before the
  // split, stays open over its text (T53: a pane narrowing moves the panel, never closes it), so
  // it is closed here to reach the text below.
  const leftColumns = pane(page, 0).locator('.note-columns');
  if ((await leftColumns.getAttribute('data-panel')) === 'open') {
    await expect(leftColumns).toHaveAttribute('data-over', '');
    await pane(page, 0).getByTestId('note-tab-info').click();
    await expect(leftColumns).toHaveAttribute('data-panel', 'closed');
  }
  const info = pane(page, 1).getByTestId('note-tab-info');
  const rightColumns = pane(page, 1).locator('.note-columns');
  if ((await rightColumns.getAttribute('data-panel')) === 'open') await info.click();
  await expect(rightColumns).toHaveAttribute('data-panel', 'closed');
  const textWidth = (await pane(page, 1).getByTestId('note-title').boundingBox())!.width;
  await info.click();
  await expect(rightColumns).toHaveAttribute('data-panel', 'open');
  await expect(rightColumns).toHaveAttribute('data-over', '');
  expect((await pane(page, 1).getByTestId('note-title').boundingBox())!.width).toBeGreaterThan(
    textWidth * 0.9,
  );
  await info.click();
  await expect(rightColumns).toHaveAttribute('data-panel', 'closed');

  // The same note in both panes is one note: typing in one shows in the other at once.
  const leftBody = pane(page, 0).getByTestId('note-body').locator('.ProseMirror');
  const rightBody = pane(page, 1).getByTestId('note-body').locator('.ProseMirror');
  await rightBody.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' typed on the right');
  await expect(leftBody).toContainText('typed on the right');

  // The sidebar opens in the focused pane; the other keeps its note.
  await row(page, BETA).click();
  await shows(pane(page, 1), BETA);
  await shows(pane(page, 0), ALPHA);
  expect(await titles(pane(page, 1))).toEqual([`*${BETA}`]);
  const betaPath = address(page);
  expect(betaPath).not.toBe(alphaPath);

  // A click in the left pane focuses it: the address follows, and so does the sidebar.
  await pane(page, 0).getByTestId('note-title').click();
  await expect(pane(page, 0)).toHaveAttribute('data-focused', '');
  await expect.poll(() => address(page)).toBe(alphaPath);
  await expect(row(page, ALPHA)).toHaveAttribute('aria-current', 'page');

  // The commands answer in the focused pane: bold typed in the left note stays in it.
  await leftBody.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('ControlOrMeta+KeyB');
  await page.keyboard.type(' bold here');
  await expect(leftBody.locator('strong')).toContainText('bold here');
  await expect(rightBody.locator('strong')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+KeyB');
  await pane(page, 1).getByTestId('note-title').click();
  await expect(pane(page, 1)).toHaveAttribute('data-focused', '');

  // Split Down from the palette: a third pane below the right one.
  await palette(page, 'Split Down');
  await expect(panes(page)).toHaveCount(3);
  await expect(page.getByTestId('pane-divider')).toHaveCount(2);
  const lower = (await pane(page, 2).boundingBox())!;
  const upper = (await pane(page, 1).boundingBox())!;
  expect(lower.y).toBeGreaterThan(upper.y + upper.height - 2);
  // Close Pane: its tab goes to the closed list.
  await palette(page, 'Close Pane');
  await expect(panes(page)).toHaveCount(2);

  // Focus Next Pane wraps round.
  await expect(pane(page, 1)).toHaveAttribute('data-focused', '');
  await palette(page, 'Focus Next Pane');
  await expect(pane(page, 0)).toHaveAttribute('data-focused', '');

  // The divider moves with the arrow keys, and stops at 15%.
  const divider = page.getByTestId('pane-divider');
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await divider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '55');
  await page.keyboard.press('Home');
  await expect(divider).toHaveAttribute('aria-valuenow', '15');
  await page.keyboard.press('End');
  await expect(divider).toHaveAttribute('aria-valuenow', '85');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '70');

  // Move to Next Pane: Gamma opened in the left pane moves right, beside Beta.
  await pane(page, 0).getByTestId('note-title').click();
  await row(page, GAMMA).click({ modifiers: ['ControlOrMeta', 'Shift'] });
  expect(await titles(pane(page, 0))).toEqual([ALPHA, `*${GAMMA}`]);
  await tabsOf(pane(page, 0)).nth(1).click({ button: 'right' });
  await page.getByTestId('tab-menu-move-pane').click();
  expect(await titles(pane(page, 0))).toEqual([`*${ALPHA}`]);
  expect(await titles(pane(page, 1))).toEqual([BETA, `*${GAMMA}`]);
  await expect(pane(page, 1)).toHaveAttribute('data-focused', '');

  // Stack Tabs: the right pane's tabs side by side; a spine shows its tab.
  await palette(page, 'Stack or Unstack Tabs');
  const stack = pane(page, 1).getByTestId('tab-stack');
  await expect(stack.getByTestId('tab-stack-column')).toHaveCount(2);
  await stack.getByTestId('tab-stack-spine').first().click();
  expect(await titles(pane(page, 1))).toEqual([`*${BETA}`, GAMMA]);

  // A reload brings the panes back: their tabs, the stack and the divider.
  await page.waitForTimeout(600);
  await page.reload();
  await expect(panes(page)).toHaveCount(2, { timeout: 40_000 });
  expect(await titles(pane(page, 0))).toEqual([`*${ALPHA}`]);
  expect(await titles(pane(page, 1))).toEqual([`*${BETA}`, GAMMA]);
  await expect(pane(page, 1).getByTestId('tab-stack-column')).toHaveCount(2);
  await expect(page.getByTestId('pane-divider')).toHaveAttribute('aria-valuenow', '70');

  // Closing a pane's last tab closes the pane.
  await tabsOf(pane(page, 0)).first().getByTestId('tab-close').click();
  await expect(panes(page)).toHaveCount(1);
  await expect(page.getByTestId('pane-divider')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('a narrow window shows the focused pane only', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1400, height: 860 });
  await page.goto('/');
  await expect(row(page, ALPHA)).toBeVisible({ timeout: 40_000 });
  await row(page, ALPHA).click();
  await shows(focused(page), ALPHA);
  await palette(page, 'Split Right');
  await expect(panes(page)).toHaveCount(2);
  await row(page, BETA).click();
  await shows(focused(page), BETA);
  await page.setViewportSize({ width: 600, height: 860 });
  await expect(panes(page)).toHaveCount(0);
  await expect(page.getByTestId('note-title')).toHaveValue(BETA);
  await page.setViewportSize({ width: 1400, height: 860 });
  await expect(panes(page)).toHaveCount(2);
});
