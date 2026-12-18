/**
 * Pages on the Mac and the web (PEN-297 T6, PEN-334): a page shows itself alone, with no views
 * bar and no source; the strip under it lists its errors; a desktop-wide page is scaled to fit;
 * and a page keeps its own data in the page without opening again as it saves it.
 */
import { expect, type Page, test } from './fixtures';
import { collectErrors } from './support/app';

test.use({
  seed: {
    folders: ['Garden'],
    notes: [
      {
        title: 'Garden Dashboard',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html':
              '<link rel="stylesheet" href="style.css"><h1>Harvest</h1><p><a href="#end">Jump to end</a></p><div style="height:3000px"></div><p id="end">The End</p><script src="app.js"></script>',
            'style.css': 'h1 { color: green; }',
            'app.js': 'document.title = "Garden";',
          },
        },
      },
      {
        title: 'Broken Counter',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html': '<h1>Counter</h1><script src="app.js"></script>',
            'app.js': 'notDefined();',
          },
        },
      },
      {
        title: 'Seed Links',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html':
              '<h1>Seeds</h1><p><a href="https://example.com/seeds">Seed catalogue</a></p>',
          },
        },
      },
      {
        title: 'Wide Board',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html': '<h1>Board</h1>',
            'page.json': '{"width": "desktop"}',
          },
        },
      },
      {
        title: 'Seedlings',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html':
              '<form id="add"><input id="what" aria-label="What to track"><button>Add</button></form><ul id="list"></ul><script type="module" src="app.js"></script>',
            'app.js': [
              'const list = document.getElementById("list");',
              'let items = (await penmoss.storage.get()) ?? [];',
              'const draw = () => list.replaceChildren(...items.map((t) => Object.assign(document.createElement("li"), { textContent: t })));',
              'draw();',
              'document.getElementById("add").addEventListener("submit", async (e) => {',
              '  e.preventDefault();',
              '  items = [...items, document.getElementById("what").value];',
              '  await penmoss.storage.set(items);',
              '  draw();',
              '});',
            ].join('\n'),
          },
        },
      },
      {
        title: 'Fullscreen Demo',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html': [
              '<button id="go">Go Fullscreen</button><p id="state">Not Fullscreen</p><script>',
              'document.getElementById("go").addEventListener("click", () => {',
              '  document.documentElement.requestFullscreen().then(',
              '    () => { document.getElementById("state").textContent = "Fullscreen"; },',
              '    (e) => { document.getElementById("state").textContent = "Refused: " + e.message; });',
              '});',
              'document.addEventListener("fullscreenchange", () => {',
              '  if (!document.fullscreenElement) document.getElementById("state").textContent = "Left Fullscreen";',
              '});',
              '</script>',
            ].join(''),
          },
        },
      },
      {
        title: 'Anchor Nav',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'index.html':
              '<nav><a href="#bottom-section">Jump to Bottom</a></nav><div style="height:2400px"></div><h2 id="bottom-section">Bottom Section</h2>',
          },
        },
      },
      {
        title: 'Artifact Survey',
        folder: 'Garden',
        kind: 'app.penmoss.pages/page',
        item: {
          ext: 'page',
          files: {
            'page.json': JSON.stringify({ entry: 'App.jsx', permissions: ['chat'] }),
            'App.jsx': [
              'import React, { useEffect, useState } from "react";',
              'import { Send } from "lucide-react";',
              'export default function App() {',
              '  const [name, setName] = useState("");',
              '  const [rows, setRows] = useState([]);',
              '  const [changes, setChanges] = useState(0);',
              '  const [chatMsg, setChatMsg] = useState("");',
              '  const load = async () => {',
              '    const saved = await window.storage.get("draft_name");',
              '    setName(saved ? saved.value : "");',
              '    const list = await window.penmoss.storage.collection("responses").list();',
              '    setRows(list);',
              '  };',
              '  useEffect(() => {',
              '    load();',
              '    return window.penmoss.storage.onChange(() => {',
              '      setChanges((n) => n + 1);',
              '      load();',
              '    });',
              '  }, []);',
              '  const submit = async (e) => {',
              '    e.preventDefault();',
              '    await window.storage.set("draft_name", name);',
              '    await window.penmoss.storage.collection("responses").add({ name, status: "submitted" });',
              '    await load();',
              '  };',
              '  const notify = async () => {',
              '    try {',
              '      const res = await window.penmoss.chat.send("Survey from " + (name || "Guest"));',
              '      setChatMsg("sent:" + res.sent);',
              '    } catch (err) {',
              '      setChatMsg("err:" + (err.code || err.message));',
              '    }',
              '  };',
              '  return (',
              '    <div className="p-4 flex flex-col gap-3">',
              '      <h1 className="text-xl font-bold">Artifact Survey</h1>',
              '      <form onSubmit={submit} className="flex gap-2">',
              '        <input aria-label="Your Name" value={name} onChange={(e) => setName(e.target.value)} />',
              '        <button type="submit">Save Answer</button>',
              '      </form>',
              '      <button type="button" onClick={notify}><Send size={14} /> Notify Agent</button>',
              '      <p data-testid="artifact-status">rows:{rows.length} changes:{changes} {chatMsg}</p>',
              '      <ul>{rows.map((r) => <li key={r.id}>{r.name}</li>)}</ul>',
              '    </div>',
              '  );',
              '}',
            ].join('\n'),
          },
        },
      },
    ],
  },
});

const tree = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' });
const row = (page: Page, name: string) => tree(page).getByRole('treeitem', { name, exact: true });
const viewer = (page: Page) => page.frameLocator('[data-testid="plugin-frame"]');
const preview = (page: Page) => viewer(page).frameLocator('[data-testid="page-frame"] >> nth=-1');

async function openPage(page: Page, title = 'Garden Dashboard') {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(row(page, 'Garden')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, title).count()) === 0) await row(page, 'Garden').click();
  await row(page, title).click();
  await expect(viewer(page).locator('body[data-ready="yes"]')).toHaveCount(1, { timeout: 15_000 });
}

test('a page shows itself alone: no views, no source, its strip under it', async ({ page }) => {
  const errors = collectErrors(page);
  await openPage(page);
  await expect(preview(page).getByRole('heading', { name: 'Harvest' })).toBeVisible();
  await expect(page.getByTestId('plugin-item-views')).toHaveCount(0);
  await expect(viewer(page).locator('.source')).toHaveCount(0);
  await expect(viewer(page).getByTestId('page-file-tab')).toHaveCount(0);
  await expect(viewer(page).getByTestId('page-problems')).toHaveText('Sealed · No Problems');
  // The page fills the viewer, and the viewer the item's column.
  const box = (await page.getByTestId('plugin-item-viewer').boundingBox())!;
  const frame = (await viewer(page).locator('[data-testid="page-frame"]').boundingBox())!;
  expect(frame.width).toBeGreaterThan(box.width - 4);
  expect(errors).toEqual([]);
});

test('a script’s error shows in the strip under the page', async ({ page }) => {
  await openPage(page, 'Broken Counter');
  await expect(preview(page).getByRole('heading', { name: 'Counter' })).toBeVisible();
  await expect(viewer(page).getByTestId('page-problem')).toContainText('notDefined');
});

test('a link in a page asks Open Link? (PEN-332)', async ({ page }) => {
  await openPage(page, 'Seed Links');
  await preview(page).getByRole('link', { name: 'Seed catalogue' }).click();
  const ask = page.getByTestId('plugin-link-dialog');
  await expect(ask.getByRole('heading', { name: 'Open Link?' })).toBeVisible();
  await expect(ask.getByTestId('plugin-link')).toHaveText('https://example.com/seeds');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
});

test('a desktop-wide page is drawn 1280 px wide and scaled to fit', async ({ page }) => {
  await openPage(page, 'Wide Board');
  await expect
    .poll(() =>
      viewer(page)
        .locator('[data-testid="page-frame"] >> nth=-1')
        .evaluate((el: HTMLIFrameElement) => [el.style.width, el.style.transform]),
    )
    .toEqual(['1280px', expect.stringMatching(/^scale\(0\.\d+\)$/)]);
});

test('a page keeps its own data in the page, across a reload', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(row(page, 'Garden')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, 'Seedlings').count()) === 0) await row(page, 'Garden').click();
  await row(page, 'Seedlings').click();
  const shown = preview(page);
  await shown.getByRole('textbox', { name: 'What to track' }).fill('Tomatoes sown');
  await shown.getByRole('button', { name: 'Add' }).click();
  await expect(shown.getByText('Tomatoes sown')).toBeVisible();
  // Saving its own data doesn't open it again: what was typed next stays (PEN-334).
  await shown.getByRole('textbox', { name: 'What to track' }).fill('Beans next');
  await page.waitForTimeout(1_000);
  await expect(preview(page).getByRole('textbox', { name: 'What to track' })).toHaveValue(
    'Beans next',
  );
  await expect(viewer(page).locator('[data-testid="page-frame"]')).toHaveCount(1);
  // Its data is a file of the page (penmoss-data.json): it is there after a reload.
  await page.reload();
  await expect(preview(page).getByText('Tomatoes sown')).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

// PEN-357: clicking an in-page #anchor link scrolls inside the page instead of navigating away.
test('clicking an in-page #anchor link scrolls instead of blanking the page', async ({ page }) => {
  const errors = collectErrors(page);
  await openPage(page, 'Garden Dashboard');
  const shown = preview(page);
  await expect(shown.getByRole('heading', { name: 'Harvest' })).toBeVisible();
  await shown.getByRole('link', { name: 'Jump to end' }).click();
  await expect(shown.locator('#end')).toBeVisible();
  await expect
    .poll(() =>
      shown.locator('#end').evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return rect.top >= -10 && rect.top < window.innerHeight;
      }),
    )
    .toBe(true);
  await expect(shown.getByRole('heading', { name: 'Harvest' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('clicking an in-page #anchor link scrolls without blanking the page (PEN-357)', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPage(page, 'Anchor Nav');
  const shown = preview(page);
  await expect(shown.getByRole('link', { name: 'Jump to Bottom' })).toBeVisible();
  await shown.getByRole('link', { name: 'Jump to Bottom' }).click();
  // The page stays rendered (never blanked by <base href>) and scrolls to #bottom-section.
  await expect(shown.getByRole('heading', { name: 'Bottom Section' })).toBeVisible();
  await expect
    .poll(() => shown.locator('body').evaluate(() => window.scrollY))
    .toBeGreaterThan(100);
  expect(errors).toEqual([]);
});

test('React/JSX + Tailwind + Lucide artifact page saves CRDT data, opens Page Data…, syncs live, and sends to Page Chat (PEN-342)', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(row(page, 'Garden')).toBeVisible({ timeout: 30_000 });
  if ((await row(page, 'Artifact Survey').count()) === 0) await row(page, 'Garden').click();
  await row(page, 'Artifact Survey').click();

  // Grant "Send Messages to Page Chat" permission when prompted.
  const prompt = page.getByRole('dialog');
  await expect(prompt.getByText('Send Messages to Page Chat')).toBeVisible({ timeout: 10_000 });
  await prompt.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(viewer(page).locator('body[data-ready="yes"]')).toHaveCount(1, { timeout: 15_000 });

  const shown = preview(page);
  await expect(shown.getByRole('heading', { name: 'Artifact Survey' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(viewer(page).getByTestId('page-problems')).toHaveText('Sealed · No Problems');

  // Save KV + Collection record from React JSX.
  await shown.getByRole('textbox', { name: 'Your Name' }).fill('Ryan');
  await shown.getByRole('button', { name: 'Save Answer' }).click();
  await expect(shown.getByTestId('artifact-status')).toContainText('rows:1');
  await expect(shown.getByRole('listitem')).toContainText('Ryan');

  // Click Notify Agent -> opens Page Chat pre-filled (no connected thread yet).
  await shown.getByRole('button', { name: 'Notify Agent' }).click();
  await expect(shown.getByTestId('artifact-status')).toContainText('sent:false');
  await expect(page.getByTestId('page-chat')).toBeVisible();
  await expect(page.getByTestId('page-chat-draft-hint')).toBeVisible();

  // Open Page Data… from the page's ⋯ menu and verify live KV, Collections, JSON, and Clear Data….
  await page.getByRole('button', { name: 'Page Actions' }).click();
  await page.getByRole('menuitem', { name: 'Page Data…' }).click();
  const dialog = page.getByTestId('page-data-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('page-data-summary')).toContainText(
    '1 Key · 1 Collection (1 Record)',
  );
  await expect(dialog.getByTestId('page-data-key-row')).toContainText('draft_name');

  // Switch to Collections tab and verify the record.
  await dialog.getByRole('radio', { name: /Collections/ }).click();
  await expect(dialog.getByTestId('page-data-record-row')).toContainText('Ryan');
  await expect(dialog.getByTestId('page-data-export-csv')).toBeVisible();

  // Switch to JSON tab.
  await dialog.getByRole('radio', { name: 'JSON' }).click();
  await expect(dialog.getByTestId('page-data-json')).toContainText('"draft_name": "Ryan"');

  // Clear Data… with ConfirmDialog -> empties data AND updates open page live via storage.changed!
  await dialog.getByTestId('page-data-clear').click();
  const confirm = page.getByTestId('page-data-clear-confirm');
  await expect(confirm).toBeVisible();
  await confirm.getByTestId('page-data-clear-confirm-btn').click();
  await expect(dialog.getByTestId('page-data-empty')).toBeVisible();
  await dialog.getByTestId('page-data-close').click();

  await expect(shown.getByTestId('artifact-status')).toContainText('rows:0');
  await expect(shown.getByTestId('artifact-status')).toContainText('changes:3');
  expect(errors).toEqual([]);
});

test('a page goes fullscreen after a click, and back (PEN-359)', async ({ page }) => {
  await openPage(page, 'Fullscreen Demo');
  // Both frames delegate fullscreen; the sandbox itself is as it was.
  const outer = page.locator('[data-testid="plugin-frame"]');
  await expect(outer).toHaveAttribute('allow', 'fullscreen');
  await expect(outer).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
  const inner = viewer(page).locator('[data-testid="page-frame"]').last();
  await expect(inner).toHaveAttribute('allow', 'fullscreen');
  await expect(inner).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
  await preview(page).getByRole('button', { name: 'Go Fullscreen' }).click();
  await expect(preview(page).locator('#state')).toHaveText('Fullscreen');
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.exitFullscreen().catch(() => undefined));
  await expect(preview(page).locator('#state')).toHaveText('Left Fullscreen');
});
