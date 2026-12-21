import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';

/**
 * The UI audit itself (scripts/ui-audit.cjs, which screen-audit.spec.ts runs on every screen) on
 * pages written to break each rule: a Privacy group whose confirmation sticks out of it, consent
 * answers of different widths, and labels in sentence case. Headless Chromium; no page of the
 * app is opened.
 */
const { audit } = createRequire(import.meta.url)('../../../../scripts/ui-audit.cjs') as {
  audit: (page: unknown) => Promise<{
    findings: { kind: string; where: string; detail: string }[];
  }>;
};

const PAGE = `<!doctype html><html><body style="margin:0;font:14px system-ui">
<main style="width:600px;padding:20px">
  <h2>Privacy</h2>
  <h3>Analytics Id</h3>
  <div role="group" style="width:400px;border:1px solid #ccc;padding:8px">
    <div class="confirm" style="width:420px;background:#fee">
      <p>Delete your shared data? Everything sent under this ID goes.</p>
      <button>Cancel</button><button>Delete</button>
    </div>
  </div>
  <section role="dialog" style="border:1px solid #999;padding:12px;width:360px">
    <h3>Share How You Use Penmoss?</h3>
    <div><button>Share Usage Data</button><button>Don't share</button></div>
  </section>
  <label>Keep at Most <input type="number" value="5000"></label>
  <p>Hints and sentences are never checked: keep this in sentence case.</p>
</main></body></html>`;

test('finds overflow, unequal answers and labels out of Title Case', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.setContent(PAGE);
  const { findings } = await audit(page);
  const kinds = (k: string) => findings.filter((f) => f.kind === k);
  expect(kinds('overflow')).toEqual([
    expect.objectContaining({
      detail: expect.stringMatching(/sticks out of div\[role=group\] .* by 1\d px/),
    }),
  ]);
  expect(kinds('title-case').map((f) => f.detail)).toEqual([
    '"Analytics Id" should read "Analytics ID"',
    `"Don't share" should read "Don't Share"`,
  ]);
  expect(kinds('unequal-choices')).toHaveLength(1);
  expect(kinds('unequal-choices')[0]!.where).toContain('Share Usage Data');
});

test('reads a label’s first line, and leaves scrolled strips, tabs and steppers alone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 600 });
  await page.setContent(`<!doctype html><body style="margin:0;font:14px system-ui">
    <label style="display:block">Penmoss<span style="display:block">Moss on warm paper</span></label>
    <nav style="width:300px;overflow-x:auto"><div role="group" style="display:flex;width:300px">
      <a style="flex:none;width:200px">Appearance</a><a style="flex:none;width:200px">Sidebar</a>
    </div></nav>
    <div role="tablist"><button role="tab">Overview</button><button role="tab">Sync and Git</button></div>
    <div><button>Smaller</button><button>Larger</button><button>Reset to Default</button></div>
    <div><button aria-pressed="true">All Notes</button><button aria-pressed="false">This Note Only</button></div>
  </body>`);
  const { findings } = await audit(page);
  expect(findings.map((f) => f.kind)).toEqual(['unequal-choices']);
  expect(findings[0]!.where).toContain('All Notes');
});

test('finds a list squeezed to a sliver with the window empty below it', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const rows = Array.from({ length: 40 }, (_, i) => `<div style="height:30px">#tag${i}</div>`);
  await page.setContent(`<!doctype html><body style="margin:0;font:14px system-ui">
    <main style="display:block;height:812px"><section style="display:flex;flex-direction:column">
      <h2>Tags</h2>
      <div data-testid="tags-page-scroll" style="flex:1 1 0;min-height:0;overflow-y:auto">${rows.join('')}</div>
    </section>
    <nav style="height:300px;overflow-y:auto">${rows.join('')}</nav></main></body>`);
  const { findings } = await audit(page);
  // The squeezed list, never the full-height one beside it that simply scrolls.
  expect(findings.filter((f) => f.kind === 'collapsed')).toEqual([
    expect.objectContaining({ where: expect.stringContaining('tags-page-scroll') }),
  ]);
});

test('finds nothing on a screen that keeps the conventions', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.setContent(`<!doctype html><body><fieldset style="border:1px solid #ccc;width:400px">
      <legend>Analytics ID</legend><div style="display:flex;gap:8px">
      <button style="width:150px">Share Usage Data</button><button style="width:150px">Don't Share</button>
      </div>
      <span style="display:inline-block;max-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:1px solid #ccc"><bdi>A Very Long Truncated Title</bdi></span>
      </fieldset></body>`);
  expect((await audit(page)).findings).toEqual([]);
});

test('finds undersized phone touch targets, non-flush bar controls, and off-scale type sizes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent(`<!doctype html><html><head><style>
      :root { --pm-text-sm: 13px; --pm-text-md: 14px; --pm-text-lg: 16px; }
      body { margin: 0; font: 14px system-ui; }
    </style></head><body>
      <header class="tab-strip" data-bar style="display:flex;align-items:center;height:48px;border-bottom:1px solid #ccc">
        <button class="icon-btn" style="width:32px;height:32px;border-radius:6px;margin:4px 0;font-size:14px">Menu</button>
        <button class="icon-btn" style="width:48px;height:47px;border-radius:0;margin:0;border:0;font-size:14px">Search</button>
      </header>
      <main style="padding:12px">
        <p style="font-size:19px">Off-scale heading text.</p>
        <p style="font-size:14px">On-scale body text.</p>
        <button class="btn" style="width:28px;height:28px;font-size:13px">Tiny</button>
      </main>
      <aside inert style="position:fixed;top:0;left:0;width:200px;height:100vh">
        <button class="icon-btn" style="width:28px;height:28px;font-size:13px">Inert Close</button>
      </aside>
    </body></html>`);
  const { findings } = await audit(page);
  const kinds = (k: string) => findings.filter((f) => f.kind === k);
  expect(kinds('touch-target')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ where: expect.stringContaining('Menu') }),
      expect.objectContaining({ where: expect.stringContaining('Tiny') }),
    ]),
  );
  expect(
    kinds('touch-target')
      .map((f) => f.where)
      .join(' '),
  ).not.toContain('Inert Close');
  expect(kinds('bar-control')).toEqual([
    expect.objectContaining({ where: expect.stringContaining('Menu') }),
  ]);
  expect(kinds('type-role')).toEqual([
    expect.objectContaining({ detail: expect.stringContaining('19 px') }),
  ]);
});
