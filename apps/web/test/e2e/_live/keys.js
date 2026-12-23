const { step, snap, esc, focus } = state;
await page.setViewportSize({ width: 1280, height: 800 });
// Focus comes back after every overlay, from the note's body.
await visit(page, '/notes/' + ids['Garden Plan']);
const home = async () => { await body(page).getByText('Every other day.').click(); await page.waitForTimeout(100); return focus(); };
const overlays = [['palette', 'Control+k'], ['search', 'Control+Shift+f'], ['quick-open', 'Control+o'], ['capture', 'Control+Shift+k'], ['cheatsheet', 'Control+/'], ['new-folder', 'Alt+Shift+n'], ['find', 'Control+f'], ['template', null, 'New Note from Template'], ['workspaces', null, 'Workspaces'], ['merge', null, 'Merge into'], ['extract', null, 'Extract to New Note'], ['icon', null, 'Icon'], ['homepage', null, 'Choose Homepage'], ['theme', null, 'Theme']];
for (const [name, key, cmd] of overlays) {
  await step('focus-' + name, async () => {
    const before = await home();
    if (key) await page.keyboard.press(key);
    else { await page.keyboard.press('Control+k'); await page.waitForTimeout(200); await page.keyboard.type(cmd); await page.waitForTimeout(300); await snap('cmd-' + name); await page.keyboard.press('Enter'); }
    await page.waitForTimeout(450);
    const inside = await focus(); await snap('ov-' + name);
    await page.keyboard.press('Escape'); await page.waitForTimeout(350);
    let after = await focus(); let n = 1;
    while (after !== before && n < 4) { await page.keyboard.press('Escape'); await page.waitForTimeout(250); after = await focus(); n++; }
    print(name, 'inside', inside, 'after', after, after === before ? `ok (${n})` : 'LOST FOCUS', page.url().replace(/.*\/\/[^/]*/, ''));
    if (!page.url().endsWith(ids['Garden Plan'])) await visit(page, '/notes/' + ids['Garden Plan']);
  });
}
await state.sheet('overlays', 4, 520);
// Tab through a page: every stop visible with a ring.
const walk = async (path, max = 60) => {
  await visit(page, path); await page.mouse.move(700, 790); await page.evaluate(() => document.activeElement?.blur?.());
  const seen = []; const bad = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; return { n: `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}[${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 24)}]`, vis: r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth, ring, fv: e.matches(':focus-visible') }; });
    if (!at) break; seen.push(at.n); if (!at.vis || !at.ring) bad.push(`${at.n}${at.vis ? '' : ' OFFSCREEN'}${at.ring ? '' : ' NO RING'}`);
  }
  print('TAB', path.replace(/[0-9A-Z]{26}/, 'ID'), seen.length, 'stops; bad:', bad);
};
for (const p of ['/notes/' + ids['Dune'], '/notes/' + ids['Books'], '/tags', '/properties', '/tasks', '/trash', '/graph', '/settings/appearance', '/settings/note', '/settings/shortcuts']) await step('tab' + p.slice(0, 9), () => walk(p));
// Arrow keys in the tree.
await step('tree', async () => { await visit(page, '/'); const row = page.getByRole('treeitem').first(); await row.click(); const out = []; for (const k of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'End', 'Home', 'F2']) { await page.keyboard.press(k); await page.waitForTimeout(120); out.push(`${k}: ${await focus()}`); } print('TREE', out); await snap('tree-rename'); await esc(); print('after rename esc', await focus()); await page.keyboard.press('Shift+F10'); await snap('tree-menu'); await esc(); print('after menu esc', await focus()); await state.sheet('tree', 2, 640); });
