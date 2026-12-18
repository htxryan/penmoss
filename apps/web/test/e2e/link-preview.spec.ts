import { expect, test, type Page } from './fixtures';
import { DOC_END } from './keys';
import { body, collectErrors, holdForProof, newNote, ULID } from './support/app';

// PEN-369: resting on a link shows its note beside it, read-only, with Open; ⌘ shows it at
// once; Escape and moving away close it; a footnote reference shows its footnote; Settings →
// Note → Preview Links on Hover turns it off.

const SHOTS = process.env['PENMOSS_EVIDENCE'];
const TAG = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Types a wikilink to `title` and picks it from the completion. */
async function linkTo(page: Page, title: string) {
  const menu = page.getByTestId('link-menu');
  await page.keyboard.type(`[[${title}`);
  await expect(menu.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
}

test('PEN-369: a link’s note on hover, ⌘ at once, Escape, Open, footnotes and the setting', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const target = `Beds ${TAG}`;
  const targetId = await newNote(page, target, 'Tomatoes in the north bed.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Beans by the fence.');
  await newNote(page, `Plan ${TAG}`, 'See ');
  await linkTo(page, target);
  await page.keyboard.type(' for the beds.');
  const link = body(page).locator('a.pm-wikilink').first();
  await expect(link).toHaveText(target);

  // A rest of half a second shows the note, beside the link and never over it.
  const preview = page.getByTestId('link-preview');
  await page.mouse.move(10, 10);
  await link.hover();
  await expect(preview).toBeVisible();
  await expect(page.getByTestId('link-preview-title')).toHaveText(target);
  await expect(page.getByTestId('link-preview-body')).toContainText('Tomatoes in the north bed.');
  await expect(page.getByTestId('link-preview-body')).toContainText('Beans by the fence.');
  const linkBox = (await link.boundingBox())!;
  const previewBox = (await preview.boundingBox())!;
  expect(
    previewBox.y >= linkBox.y + linkBox.height || previewBox.y + previewBox.height <= linkBox.y,
  ).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/link-preview.png` });
  await holdForProof(page, 800);

  // Into the preview it stays; Escape closes it.
  await page.mouse.move(previewBox.x + 20, previewBox.y + previewBox.height / 2, { steps: 4 });
  await page.waitForTimeout(500);
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();

  // Away, it goes; ⌘ held shows it at once.
  await page.mouse.move(10, 10);
  await page.keyboard.down('ControlOrMeta');
  await link.hover();
  await expect(preview).toBeVisible({ timeout: 300 });
  await page.keyboard.up('ControlOrMeta');
  await page.mouse.move(10, 10);
  await expect(preview).toBeHidden();

  // Open opens the note.
  await link.hover();
  await page.getByTestId('link-preview-open').click();
  await expect(page).toHaveURL(new RegExp(`/notes/${targetId}`));
  await expect(preview).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(ULID);

  // A footnote reference shows its footnote.
  await body(page).locator('p').last().click();
  await page.keyboard.press(DOC_END);
  await page.keyboard.type(' Water[^');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Twice a week.');
  const reference = body(page).locator('sup.pm-footnote-ref').first();
  await page.mouse.move(10, 10);
  await reference.hover();
  await expect(preview).toBeVisible();
  await expect(page.getByTestId('link-preview-title')).toHaveText('Footnote 1');
  await expect(preview).toContainText('Twice a week.');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/link-preview-footnote.png` });
  await page.mouse.move(10, 10);
  await expect(preview).toBeHidden();

  // Off in Settings → Note, nothing shows.
  const plan = page.url();
  await page.goto('/settings/note');
  const setting = page.getByTestId('link-preview-switch');
  await expect(setting).toBeChecked();
  await setting.click();
  await expect(setting).not.toBeChecked();
  await page.goto(plan);
  await expect(link).toBeVisible();
  await link.hover();
  await page.waitForTimeout(900);
  await expect(preview).toHaveCount(0);
  expect(errors).toEqual([]);
});
