// Dumps the computed style of every element on many screens, for comparing two builds.
page.setDefaultTimeout(8000);
const { writeFileSync } = await import('node:fs');
const out = {};
const dump = async (name) => {
  await page.waitForTimeout(700);
  out[name] = await page.evaluate(() => {
    const keep = ['display','position','width','height','padding-top','padding-right','padding-bottom','padding-left','margin-top','margin-right','margin-bottom','margin-left','font-size','font-weight','font-family','line-height','letter-spacing','color','background-color','border-top','border-right','border-bottom','border-left','gap','align-items','justify-content','flex','grid-template-columns','text-transform','white-space','overflow-x','overflow-y','opacity','min-width','max-width','min-height','max-height','box-shadow','z-index','text-align','cursor','border-radius','resize','font-style'];
    const rows = {}; const seen = {};
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('svg') && e.tagName !== 'svg') continue;
      const c = String(e.className?.baseVal ?? e.className).trim().replace(/\s+/g, '.');
      const p = e.parentElement; const pc = String(p?.className?.baseVal ?? p?.className ?? '').trim().replace(/\s+/g, '.');
      let k = `${pc}>${e.tagName.toLowerCase()}.${c}`; seen[k] = (seen[k] ?? 0) + 1; k += '#' + seen[k];
      const s = getComputedStyle(e); rows[k] = Object.fromEntries(keep.map((x) => [x, s.getPropertyValue(x)]));
    }
    return rows;
  });
};
const esc = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(250); };
const go = async (n, p) => { await visit(page, p); await dump(n); };
await page.setViewportSize({ width: 1280, height: 800 });
await go('home', '/');
await go('garden', '/notes/' + ids['Garden Plan']);
await go('dune', '/notes/' + ids['Dune']);
for (const t of ['Links', 'Footnotes', 'Comments', 'History', 'Local Graph']) { await page.getByRole('tab', { name: new RegExp('^' + t) }).click().catch((e) => print(t, e.message.slice(0, 80))); await dump('dune-' + t); }
await page.getByRole('tab', { name: /^(Metadata|Info)/ }).click().catch(() => {});
await page.getByRole('button', { name: /^Add Property/ }).click().catch(() => print('prop')); await dump('dune-prop'); await esc();
await page.getByRole('button', { name: 'Note Actions' }).click(); await dump('menu'); await esc();
for (const [n, k] of [['palette', 'Control+k'], ['capture', 'Control+Shift+k'], ['search', 'Control+Shift+f'], ['cheat', 'Control+/']]) { await page.keyboard.press(k); await dump(n); await esc(); await esc(); }
await page.getByRole('button', { name: 'Send Feedback' }).click(); await dump('feedback'); await esc();
for (const n of ['Shelf Notes', 'Stock Table', 'Sprint Plan', 'Diagram']) await go(n, '/notes/' + ids[n]);
await go('books', '/notes/' + ids['Books']);
for (const n of ['Board', 'Cards', 'Reading List']) { await page.getByRole('tab', { name: new RegExp('^' + n) }).click(); await dump('books-' + n); }
for (const p of ['/tags', '/properties', '/tasks', '/trash', '/graph']) await go(p, p);
await visit(page, '/settings');
const secs = await page.getByRole('navigation', { name: 'Settings Sections' }).getByRole('link').evaluateAll((l) => l.map((a) => a.getAttribute('href')));
for (const s of secs) await go(s.replace(/[0-9A-Z]{26}/, 'ID'), s);
await page.setViewportSize({ width: 390, height: 844 });
await go('ph-garden', '/notes/' + ids['Garden Plan']); await go('ph-books', '/notes/' + ids['Books']); await go('ph-props', '/properties'); await go('ph-settings', '/settings/appearance');
for (const n of ['Board', 'Cards']) { await visit(page, '/notes/' + ids['Books']); await page.getByRole('tab', { name: new RegExp('^' + n) }).click().catch((e) => print(n, e.message.slice(0, 80))); await dump('ph-books-' + n); }
for (const n of ['Shelf Notes', 'Stock Table', 'Diagram', 'Outline']) await go('ph-' + n, '/notes/' + ids[n]);
for (const p of ['/tags', '/tasks', '/trash', '/']) await go('ph-' + p, p);
for (const s of secs) await go('ph' + s.replace(/[0-9A-Z]{26}/, 'ID'), s);
for (const [n, k] of [['palette', 'Control+k'], ['capture', 'Control+Shift+k'], ['search', 'Control+Shift+f']]) { await visit(page, '/notes/' + ids['Dune']); await page.keyboard.press(k); await dump('ph-' + n); await esc(); await esc(); }
await page.setViewportSize({ width: 1280, height: 800 });
const f = (await shot('_tmp')).replace('_tmp.png', 'css.json');
writeFileSync(f, JSON.stringify(out)); print(f, Object.keys(out).length);
