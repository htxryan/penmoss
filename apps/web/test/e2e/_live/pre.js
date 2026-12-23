page.setDefaultTimeout(6000);
const { readFileSync } = await import('node:fs');
state.dir = (await shot('_tmp')).replace('/_tmp.png', '');
state.shots = [];
state.snap = async (name) => { await page.waitForTimeout(350); await shot('p-' + name); state.shots.push(name); };
state.sheet = async (name, cols = 3, w = 640) => {
  const files = state.shots.splice(0);
  const p = (state.sheetPage ??= await (await browser.newContext()).newPage());
  const imgs = files.map((f) => `<figure style="margin:0"><figcaption style="font:12px sans-serif;color:#fff">${f}</figcaption><img style="width:${w}px;display:block" src="data:image/png;base64,${readFileSync(state.dir + '/p-' + f + '.png').toString('base64')}"></figure>`).join('');
  await p.setViewportSize({ width: cols * (w + 6) + 6, height: 600 });
  await p.setContent(`<body style="margin:4px;background:#555;display:grid;grid-template-columns:repeat(${cols},${w}px);gap:6px">${imgs}`);
  await p.screenshot({ path: `${state.dir}/SHEET-${name}.png`, fullPage: true });
};
state.step = async (name, fn) => { try { await fn(); } catch (e) { print('STEP FAILED', name, String(e.message).slice(0, 300)); await shot('fail-' + name).catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); } };
state.esc = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(250); };
state.focus = () => page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return 'BODY'; return `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}[${e.getAttribute('data-testid') ?? e.getAttribute('data-command') ?? e.getAttribute('aria-label') ?? e.textContent?.slice(0, 20)}]`; });
