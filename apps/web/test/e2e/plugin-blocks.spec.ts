/**
 * Plug-in blocks on the Mac and the web (PEN-296 T10, T11): a notebook plug-in adds a block type
 * (a PNG linked to its `.stamp` source); the slash menu and the palette offer it, its editor
 * opens in the plug-in's frame under the app's bar, and Done and Cancel act as drawings' do.
 * Turned off, a plug-in's blocks are plain pictures and nothing offers a new one: Excalidraw's
 * drawings too.
 */
import { expect, test, type Page } from './fixtures';
import { ULID, body, collectErrors } from './support/app';

/** The block's editor: a text field for its source, drawn into a PNG on Done. */
const EDITOR = `<!doctype html><html><body><textarea id="text"></textarea><p id="title"></p>
<script type="module">
const p = window.penmoss;
const open = await p.call('block.open');
const field = document.getElementById('text');
document.getElementById('title').textContent = open.title + (open.dark ? ' (dark)' : ' (light)');
field.value = open.source ? new TextDecoder().decode(open.source) : '';
p.on('block.finish', async () => {
  const text = field.value.trim();
  if (!text) { await p.call('block.cancel'); return; }
  await p.call('block.saving', { saving: true });
  const canvas = document.createElement('canvas');
  canvas.width = 240; canvas.height = 80;
  const g = canvas.getContext('2d');
  g.fillStyle = '#c33'; g.fillRect(0, 0, 240, 80);
  g.fillStyle = '#fff'; g.font = '24px sans-serif'; g.fillText(text, 12, 48);
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
  await p.call('block.done', {
    source: new TextEncoder().encode(text),
    picture: new Uint8Array(await blob.arrayBuffer()),
    alt: 'Stamp: ' + text,
  });
});
document.body.dataset.ready = 'yes';
</script></body></html>`;

test.use({
  seed: {
    plugins: {
      stamps: {
        'penmoss-plugin.json': JSON.stringify({
          id: 'com.example.stamps',
          name: 'Stamps',
          version: '1.0.0',
          api: 1,
          description: 'A test plug-in with a block.',
          author: 'Penmoss Tests',
          blocks: [
            {
              id: 'stamp',
              name: 'Stamp',
              source: 'stamp',
              picture: 'png',
              editor: 'editor.html',
              insert: { title: 'Stamp', keywords: ['rubber'] },
            },
          ],
        }),
        'editor.html': EDITOR,
      },
    },
  },
});

const editor = (page: Page) => page.getByTestId('drawing-editor');
const inner = (page: Page) => page.frameLocator('[data-testid="drawing-editor-frame"]');

async function setPlugin(page: Page, id: string, on: boolean) {
  await page.goto('/settings/plugins');
  const toggle = page.getByTestId(`plugin-row-${id}`).getByTestId('plugin-switch');
  if ((await toggle.isChecked()) !== on) {
    await toggle.click();
    if (on) await page.getByRole('dialog').getByRole('button', { name: 'Turn On' }).click();
  }
  if (on) await expect(toggle).toBeChecked();
  else await expect(toggle).not.toBeChecked();
}

async function newNote(page: Page, title: string) {
  await page.goto('/');
  await page
    .getByTestId('sidebar-shortcuts')
    .getByRole('button', { name: 'New Note', exact: true })
    .click();
  await expect(page).toHaveURL(ULID);
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
}

/** Types `text` in the open block editor's frame. */
async function typeInBlock(page: Page, text: string) {
  await expect(inner(page).locator('body')).toHaveAttribute('data-ready', 'yes');
  await inner(page).locator('#text').fill(text);
}

test('a plug-in’s block: insert from the slash menu and the palette, edit, Cancel and Done', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page, /WebSocket|net::/);
  await setPlugin(page, 'com.example.stamps', true);
  await newNote(page, 'Stamped');

  // The slash menu offers it, by its title and keywords; its editor opens at once.
  await page.keyboard.type('/rubber');
  await expect(
    page.getByTestId('slash-menu').getByRole('option', { selected: true }),
  ).toContainText('Stamp');
  await page.keyboard.press('Enter');
  await expect(editor(page)).toHaveAttribute('aria-label', 'New Stamp');
  await expect(inner(page).locator('#title')).toHaveText(/^New Stamp \((dark|light)\)$/);

  // A new block left empty: Done puts nothing in the note.
  await editor(page).getByRole('button', { name: 'Done' }).click();
  await expect(editor(page)).toBeHidden();
  await expect(body(page).getByTestId('drawing')).toHaveCount(0);

  // Cancel leaves the note as it was, whatever was typed.
  await page.keyboard.type('/stamp');
  await page.keyboard.press('Enter');
  await typeInBlock(page, 'Never');
  await editor(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(editor(page)).toBeHidden();
  await expect(body(page).getByTestId('drawing')).toHaveCount(0);

  // Done: the picture the frame drew, with the alt text it gave, linked to its source.
  await page.keyboard.type('/stamp');
  await page.keyboard.press('Enter');
  await typeInBlock(page, 'Approved');
  await editor(page).getByRole('button', { name: 'Done' }).click();
  await expect(editor(page)).toBeHidden();
  const block = body(page).getByTestId('drawing');
  await expect(block).toHaveCount(1);
  await expect(block).toHaveAttribute('data-state', 'ready');
  await expect(block.locator('img')).toHaveAttribute('alt', 'Stamp: Approved');
  expect(await block.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(
    240,
  );

  // Edit opens it again on its source; Done keeps the change.
  await block.hover();
  await block.getByRole('button', { name: 'Edit Stamp' }).click();
  await expect(editor(page)).toHaveAttribute('aria-label', 'Edit Stamp');
  await expect(inner(page).locator('#text')).toHaveValue('Approved');
  await typeInBlock(page, 'Approved Twice');
  await editor(page).getByRole('button', { name: 'Done' }).click();
  await expect(editor(page)).toBeHidden();
  await block.hover();
  await block.getByRole('button', { name: 'Edit Stamp' }).click();
  await expect(inner(page).locator('#text')).toHaveValue('Approved Twice');
  await editor(page).getByRole('button', { name: 'Cancel' }).click();

  // The palette's Insert: Stamp, in the note being edited.
  await body(page).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox').fill('Insert: Stamp');
  await palette.getByRole('option', { name: /Insert: Stamp/ }).click();
  await expect(editor(page)).toHaveAttribute('aria-label', 'New Stamp');
  await typeInBlock(page, 'From the Palette');
  await editor(page).getByRole('button', { name: 'Done' }).click();
  await expect(body(page).getByTestId('drawing')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('turned off, a plug-in’s blocks are pictures, and nothing offers a new one', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setPlugin(page, 'com.example.stamps', true);
  await newNote(page, 'Off Again');
  await page.keyboard.type('/stamp');
  await page.keyboard.press('Enter');
  await typeInBlock(page, 'Kept');
  await editor(page).getByRole('button', { name: 'Done' }).click();
  await expect(body(page).getByTestId('drawing')).toHaveCount(1);
  const note = page.url();

  // Off: the same file is a plain picture, and neither Stamp nor a drawing is offered.
  await setPlugin(page, 'com.example.stamps', false);
  await setPlugin(page, 'app.penmoss.excalidraw', false);
  await page.goto(note);
  await expect(body(page).getByTestId('drawing')).toHaveCount(0);
  await expect(body(page).getByTestId('image')).toHaveCount(1);
  await expect(body(page).getByRole('img', { name: 'Stamp: Kept' })).toBeVisible();
  await body(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  const slash = page.getByTestId('slash-menu');
  await expect(slash).toBeVisible();
  await expect(slash.getByRole('option', { name: /Stamp/ })).toHaveCount(0);
  await expect(slash.getByRole('option', { name: /Diagram: Excalidraw/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // On again, it is the plug-in's block once more.
  await setPlugin(page, 'com.example.stamps', true);
  await page.goto(note);
  await expect(body(page).getByTestId('drawing')).toHaveCount(1);
});
