// Temporary recording for the manual testing guide (not committed): footnotes, hidden comments, hover previews.
import { expect, seeded, test, type Page } from './fixtures';
import { caption, stepper } from './_rec';
import { SEED } from './_rec_seed';
import { HIDDEN_COMMENT } from './keys';
import { body, setPlugin, ULID } from './support/app';

test.use({ actionTimeout: 10_000, viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } }, seed: SEED });

const idOf = (ids: readonly string[], title: string) => ids[SEED.notes.findIndex((n) => n.title === title)]!;
const tree = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });
const ready = (page: Page) => expect(page.getByTestId('note-view').first()).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
const preview = (page: Page) => page.getByTestId('link-preview');

async function palette(page: Page, title: string) {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const box = page.getByRole('dialog', { name: 'Command Palette' });
  await box.getByRole('combobox').fill(title);
  await expect(box.getByRole('option').first()).toContainText(title);
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

async function newNote(page: Page, title: string) {
  await page.getByRole('button', { name: /^New Note/ }).first().click();
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await ready(page);
}

async function cmdHover(page: Page, target: import('@playwright/test').Locator) {
  await page.mouse.move(10, 10);
  await target.hover();
  await page.waitForTimeout(700);
  await expect(preview(page)).toHaveCount(0);
  await page.keyboard.down('Meta');
  await expect(preview(page)).toBeVisible();
  await page.keyboard.up('Meta');
}

test('record: Markdown', async ({ page, notebook, context }) => {
  test.setTimeout(900_000);
  const nb = seeded(notebook);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const step = stepper(page, 'markdown', 'B');
  await setPlugin(page, 'app.penmoss.hover-previews', true);
  await page.goto(`/notes/${idOf(nb.noteIds, 'Garden Plan')}`);
  await ready(page);
  await caption(page, 'Footnotes, hidden comments, hover previews (PEN-362, 366, 369) · Browser');
  await page.waitForTimeout(2000);

  await step('k12', 'An existing note with footnotes and %% comments looks right', async () => {
    await expect(body(page).locator('sup.pm-footnote-ref').first()).toHaveText('1');
    await expect(body(page).locator('.pm-inline-footnote')).toHaveText('2');
    await expect(body(page).locator('.pm-hidden-comment')).toContainText('Remember to ask about the shed.');
    await expect(body(page).locator('.pm-footnote-def')).toContainText('The south fence gets the most sun.');
    await page.waitForTimeout(1500);
  });

  await step('k3', 'A reference jumps to its definition and ↩ jumps back', async () => {
    await body(page).locator('sup.pm-footnote-ref').first().click();
    await page.waitForTimeout(1200);
    const back = body(page).locator('.pm-footnote-back').first();
    await expect(back).toBeVisible();
    await back.click();
    await page.waitForTimeout(1200);
  });

  await step('k1', 'Typing [^ offers the next number or the note’s footnotes; ^[inline] works; numbers follow reading order', async () => {
    await page.goto('/');
    await expect(tree(page)).toBeVisible();
    await newNote(page, 'Footnote Demo');
    await page.keyboard.type('Tomatoes need sun', { delay: 30 });
    await page.keyboard.type('[^');
    const menu = page.getByTestId('footnote-menu');
    await expect(menu.getByRole('option').first()).toContainText('New Footnote');
    await page.waitForTimeout(1200);
    await page.keyboard.press('Enter');
    await page.keyboard.type('Six hours a day.', { delay: 30 });
    await body(page).locator('p', { hasText: 'Tomatoes need sun' }).click();
    await page.keyboard.press('Meta+ArrowRight');
    await page.keyboard.type(' and water^[Daily in July]', { delay: 30 });
    await expect(body(page).locator('.pm-inline-footnote')).toHaveText('2');
    await page.keyboard.press('Meta+ArrowLeft');
    await page.keyboard.type('Plant early', { delay: 30 });
    await page.keyboard.type('[^');
    await expect(menu.getByRole('option')).toHaveCount(2);
    await page.waitForTimeout(1300);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.keyboard.type('. ');
    await expect(body(page).locator('sup.pm-footnote-ref').first()).toHaveText('1');
    await page.waitForTimeout(1200);
  });

  await step('k2', 'Insert Footnote (palette and slash menu) adds the next number and its definition', async () => {
    await body(page).locator('p').first().click();
    await page.keyboard.press('Meta+ArrowRight');
    await palette(page, 'Insert Footnote');
    await page.keyboard.type('From the palette.', { delay: 30 });
    await page.waitForTimeout(900);
    await body(page).locator('p').first().click();
    await page.keyboard.press('Meta+ArrowRight');
    await page.keyboard.type(' /footn', { delay: 60 });
    await page.waitForTimeout(900);
    await page.keyboard.press('Enter');
    await page.keyboard.type('From the slash menu.', { delay: 30 });
    await expect(body(page).locator('.pm-footnote-def')).toHaveCount(3);
    await page.waitForTimeout(1200);
  });

  await step('k4', 'Footnotes tab: flags No Definition, Empty, Not Referenced; a click goes there', async () => {
    await page.keyboard.press('ControlOrMeta+Shift+KeyM');
    const src = page.getByTestId('note-markdown-body');
    await expect(src).toBeVisible();
    await src.click();
    await page.keyboard.press('Meta+ArrowDown');
    await page.keyboard.type('\n\nAlso[^9] and[^e].\n\n[^e]: \n\n[^spare]: Never used.\n', { delay: 15 });
    await page.waitForTimeout(900);
    await page.keyboard.press('ControlOrMeta+Shift+KeyM');
    await ready(page);
    await page.getByTestId('note-tab-footnotes').click();
    const panel = page.getByRole('complementary', { name: 'Footnotes' });
    await expect(panel).toContainText('Empty');
    await expect(panel).toContainText('Not Referenced');
    await page.waitForTimeout(1500);
    await panel.locator('.fn-row').last().click();
    await page.waitForTimeout(1200);
    if (!(await panel.getByText('No Definition').count())) {
      await caption(page, 'Bug: “Also[^9]” (no definition) shows as plain text and isn’t listed as No Definition', 'fail');
      await page.waitForTimeout(2600);
      throw new Error('A reference with no definition shows as plain text [^9] and the tab doesn’t flag it No Definition; Empty and Not Referenced work');
    }
  });

  await step('k6', 'Toggle Hidden Comment: ⌘⌥/ and the slash menu', async () => {
    await body(page).locator('p').first().click();
    await page.keyboard.press('Meta+ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Draft thought', { delay: 30 });
    for (let i = 0; i < 7; i++) await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press(HIDDEN_COMMENT);
    await expect(body(page).locator('.pm-hidden-comment', { hasText: 'thought' })).toBeVisible();
    await page.waitForTimeout(1200);
    await page.keyboard.press('Meta+ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/hidden', { delay: 60 });
    await page.waitForTimeout(900);
    await page.keyboard.press('Enter');
    await page.keyboard.type('Only while editing', { delay: 30 });
    await expect(body(page).locator('.pm-hidden-comment, pre[data-comment-block]', { hasText: 'Only while editing' }).first()).toBeVisible();
    await page.waitForTimeout(1200);
  });

  await step('k5', '%% comments are muted while editing and left out of embeds and previews', async () => {
    await body(page).locator('p').first().click();
    await page.keyboard.press('Meta+ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.type('![[Garden Plan', { delay: 40 });
    await page.waitForTimeout(800);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
    const embed = body(page).locator('.pm-embed, [data-embed]').first();
    await expect(embed).toContainText('Raised beds by the fence');
    const shown = await embed.evaluate((e) => (e as HTMLElement).innerText);
    expect(shown).not.toContain('Remember to ask about the shed');
    await page.waitForTimeout(1500);
    expect(shown).not.toContain('[^1]');
    expect(shown).not.toContain('^[');
    await caption(page, 'Comment left out ✓ · the embed’s footnotes show as numbers, not markdown ✓');
    await page.waitForTimeout(2500);
  });

  await step('k8', 'Copy and paste between notes keeps footnotes and comments; rich text has superscripts, no comments', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Garden Plan')}`);
    await ready(page);
    await body(page).click();
    await page.keyboard.press('ControlOrMeta+KeyA');
    await page.keyboard.press('ControlOrMeta+KeyC');
    await page.waitForTimeout(800);
    const html = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const it = items.find((i) => i.types.includes('text/html'));
      return it ? await (await it.getType('text/html')).text() : '';
    });
    await page.goto('/');
    await newNote(page, 'Pasted Plan');
    await page.keyboard.press('ControlOrMeta+KeyV');
    await expect(body(page).locator('sup.pm-footnote-ref').first()).toHaveText('1');
    await expect(body(page).locator('.pm-hidden-comment')).toContainText('Remember to ask about the shed.');
    await caption(page, `Rich text on the clipboard: ${/<sup/.test(html) ? 'superscripts ✓' : 'no superscripts ✗'} · ${/shed/.test(html.replace(/<[^>]*>/g, '')) ? 'comment included ✗' : 'no comment ✓'}`);
    await page.waitForTimeout(2200);
    expect(html).toMatch(/<sup/);
    expect(html.replace(/<[^>]*>/g, '')).not.toMatch(/shed/);
  });

  await step('k9', 'Hold ⌘ over a wikilink, a backlink and a search hit: a read-only preview, never over the link', async () => {
    await page.goto(`/notes/${idOf(nb.noteIds, 'Garden Plan')}`);
    await ready(page);
    const seededLink = body(page).locator('a.pm-wikilink', { hasText: 'Seed Order' }).first();
    await caption(page, 'A link written outside Penmoss ([[Seed Order]] in the seed): resolved, with the ⌘ preview');
    await expect(seededLink).toHaveAttribute('data-state', 'resolved');
    await cmdHover(page, seededLink);
    await expect(page.getByTestId('link-preview-title')).toHaveText('Seed Order');
    await page.waitForTimeout(1800);
    await page.keyboard.press('Escape');
    await body(page).getByText('Every other day.').click();
    await page.keyboard.press('Meta+ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.type('See [[Seed Order', { delay: 40 });
    await page.waitForTimeout(700);
    await page.keyboard.press('Enter');
    await page.keyboard.type(' for the dates.');
    const link = body(page).locator('a.pm-wikilink[data-state="resolved"]', { hasText: 'Seed Order' }).first();
    await cmdHover(page, link);
    await expect(page.getByTestId('link-preview-title')).toHaveText('Seed Order');
    const lb = (await link.boundingBox())!;
    const pb = (await preview(page).boundingBox())!;
    expect(pb.y >= lb.y + lb.height || pb.y + pb.height <= lb.y).toBe(true);
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
    await page.goto(`/notes/${idOf(nb.noteIds, 'Seed Order')}`);
    await ready(page);
    await page.getByTestId('note-tab-backlinks').click();
    const back = page.getByRole('complementary', { name: 'Links' }).getByText('Garden Plan', { exact: true }).first();
    await expect(back).toBeVisible();
    await cmdHover(page, back);
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+Shift+KeyF');
    const search = page.getByTestId('search');
    await search.getByRole('combobox', { name: 'Search notes' }).fill('compost');
    const hit = search.getByRole('listbox', { name: 'Search results' }).getByRole('option').first();
    await expect(hit).toBeVisible({ timeout: 20_000 });
    await cmdHover(page, hit);
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.goto(`/notes/${idOf(nb.noteIds, 'Garden Plan')}`);
    await ready(page);
  });
  await step('k10', 'Resting without ⌘ shows nothing; the pointer can move into it; Escape, a click or a scroll closes it', async () => {
    const link = body(page).locator('a.pm-wikilink[data-state="resolved"]', { hasText: 'Seed Order' }).first();
    await cmdHover(page, link);
    const pb = (await preview(page).boundingBox())!;
    await page.mouse.move(pb.x + 30, pb.y + pb.height / 2, { steps: 5 });
    await page.waitForTimeout(800);
    await expect(preview(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(preview(page)).toBeHidden();
    await cmdHover(page, link);
    await page.mouse.click(900, 700);
    await expect(preview(page)).toBeHidden();
    await page.waitForTimeout(900);
  });

  await step('k11', 'Open opens the note; a footnote reference previews its footnote', async () => {
    const ref = body(page).locator('sup.pm-footnote-ref').first();
    await cmdHover(page, ref);
    await expect(page.getByTestId('link-preview-title')).toHaveText('Footnote 1');
    await expect(preview(page)).toContainText('The south fence gets the most sun.');
    await page.waitForTimeout(1500);
    await page.mouse.move(10, 10);
    const link = body(page).locator('a.pm-wikilink[data-state="resolved"]', { hasText: 'Seed Order' }).first();
    await cmdHover(page, link);
    await page.getByTestId('link-preview-open').click();
    await expect(page.getByTestId('note-title')).toHaveValue('Seed Order');
    await page.waitForTimeout(1200);
  });

  await step('k7', 'Phone-width browser: Hidden Comment on the format bar', async () => {
    await page.setViewportSize({ width: 430, height: 900 });
    await page.goto(`/notes/${idOf(nb.noteIds, 'Errands')}`);
    await ready(page);
    await body(page).getByText('Post the parcel', { exact: true }).locator('visible=true').first().dblclick();
    await page.waitForTimeout(900);
    const btn = page.getByRole('button', { name: 'Hidden Comment' }).first();
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(body(page).locator('.pm-hidden-comment')).toBeVisible();
    await page.waitForTimeout(1500);
    await page.setViewportSize({ width: 1440, height: 900 });
  });
  await caption(page, 'End of Footnotes, hidden comments, hover previews · Browser');
  await page.waitForTimeout(1500);
});
