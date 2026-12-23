page.setDefaultTimeout(6000);
const { readFileSync } = await import('node:fs');
state.dir = (await shot('_tmp')).replace('/_tmp.png', '');
state.shots = [];
state.snap = async (name) => {
  await page.waitForTimeout(350);
  await shot('p-' + name);
  state.shots.push(name);
};
state.sheet = async (name, cols = 3, w = 640) => {
  const files = state.shots.splice(0);
  const p = (state.sheetPage ??= await (await browser.newContext()).newPage());
  const imgs = files
    .map(
      (f) =>
        `<figure style="margin:0"><figcaption style="font:12px sans-serif;color:#fff">${f}</figcaption><img style="width:${w}px;display:block" src="data:image/png;base64,${readFileSync(state.dir + '/p-' + f + '.png').toString('base64')}"></figure>`,
    )
    .join('');
  await p.setViewportSize({ width: cols * (w + 6) + 6, height: 600 });
  await p.setContent(
    `<body style="margin:4px;background:#555;display:grid;grid-template-columns:repeat(${cols},${w}px);gap:6px">${imgs}`,
  );
  await p.screenshot({ path: `${state.dir}/SHEET-${name}.png`, fullPage: true });
};
state.step = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    print('STEP FAILED', name, String(e.message).slice(0, 300));
    await shot('fail-' + name).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
  }
};
state.esc = async () => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
};
state.focus = () =>
  page.evaluate(() => {
    const e = document.activeElement;
    if (!e || e === document.body) return 'BODY';
    return `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}[${e.getAttribute('data-testid') ?? e.getAttribute('data-command') ?? e.getAttribute('aria-label') ?? e.textContent?.slice(0, 20)}]`;
  });

// --- the deep pass
state.PLUGINS = [
  'dad-jokes',
  'dates',
  'excalidraw',
  'footnotes-tab',
  'homepage',
  'hover-previews',
  'icons',
  'line-symbols',
  'maps',
  'mermaid',
  'note-keys',
  'outliner',
  'pages',
  'tables',
  'templater',
  'token-count',
  'workspaces',
];
state.plugins = async () => {
  for (const id of state.PLUGINS)
    await state.step('plugin ' + id, () => setPlugin(page, 'app.penmoss.' + id, true));
};
state.open = async (title) => {
  await visit(page, '/notes/' + ids[title]);
  await page
    .getByTestId('note-view')
    .and(page.locator('[data-ready=true]'))
    .first()
    .waitFor({ timeout: 20000 })
    .catch(() => {});
  await page.waitForTimeout(300);
};
state.SURFACE =
  '[role=dialog], [role=alertdialog], dialog[open], [role=menu], [role=listbox], .popover, [data-popover]';
// Everything floating over the page, by name.
state.surfaces = () =>
  page.evaluate(
    (sel) =>
      [...document.querySelectorAll(sel)]
        .filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== 'hidden';
        })
        .map(
          (e) =>
            `${e.getAttribute('role') ?? e.className}:${e.getAttribute('aria-label') ?? document.getElementById(e.getAttribute('aria-labelledby') ?? '')?.textContent ?? e.getAttribute('data-testid') ?? e.textContent.slice(0, 24)}`,
        ),
    state.SURFACE,
  );
// How a dialog or a menu is drawn, to compare them with each other.
state.drawn = () =>
  page.evaluate(
    (sel) =>
      [...document.querySelectorAll(sel)]
        .filter((e) => e.getBoundingClientRect().width > 4)
        .map((e) => {
          const c = getComputedStyle(e),
            r = e.getBoundingClientRect();
          const px = (v) => v.replaceAll('px', '');
          const one = (q) => {
            const x = [...e.querySelectorAll(q)].find((y) => y.getClientRects().length);
            if (!x) return null;
            const s = getComputedStyle(x),
              b = x.getBoundingClientRect();
            return `${px(s.fontSize)}/${s.fontWeight} pad ${px(s.padding)} h${Math.round(b.height)}`;
          };
          const x = [...e.querySelectorAll('button')].find((b) =>
            /^Close/.test(b.getAttribute('aria-label') ?? ''),
          );
          const xb = x?.getBoundingClientRect();
          const foot = [...e.querySelectorAll('button')]
            .filter(
              (b) =>
                b.getClientRects().length &&
                b.textContent.trim() &&
                !b.closest('[role=listbox],[role=menu]'),
            )
            .slice(-2)
            .map((b) => {
              const s = getComputedStyle(b),
                q = b.getBoundingClientRect();
              return `${b.textContent.trim().slice(0, 16)}(${b.className.slice(0, 24)} h${Math.round(q.height)} w${Math.round(q.width)} ${px(s.fontSize)}/${s.fontWeight})`;
            });
          return {
            role: e.getAttribute('role'),
            cls: String(e.className).slice(0, 40),
            w: Math.round(r.width),
            h: Math.round(r.height),
            at: `${Math.round(r.left)},${Math.round(r.top)}`,
            radius: px(c.borderRadius),
            border: `${px(c.borderTopWidth)} ${c.borderTopColor}`,
            shadow: c.boxShadow === 'none' ? 'none' : c.boxShadow.slice(0, 60),
            bg: c.backgroundColor,
            title: one('h1,h2,h3'),
            item: one('[role^=menuitem],[role=option]'),
            field: one('input:not([type=checkbox]),textarea'),
            close: xb
              ? `${Math.round(r.right - xb.right)},${Math.round(xb.top - r.top)} ${Math.round(xb.width)}x${Math.round(xb.height)}`
              : null,
            foot,
          };
        }),
    state.SURFACE,
  );
state.settle = async () => {
  for (let i = 0; i < 4; i++) {
    if ((await state.surfaces()).length === 0) return true;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
  }
  return (await state.surfaces()).length === 0;
};
state.check = async (where) => {
  const { findings } = await audit(page).catch(() => ({ findings: [] }));
  for (const f of findings) print('AUDIT', where, f.kind, f.where, f.detail);
};
state.names = (s) => s.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 50);
