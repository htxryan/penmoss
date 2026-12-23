// Every command in the palette, run from an open note: what it opens, how that is drawn, whether Escape puts it away and gives the note its focus back.
const { step, snap } = state;
if (env.LIVE_PLUGINS === '1') await state.plugins();
const SKIP = /Quit|Reload|Sign Out|Close Window|Close All/;
const palette = async () => {
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('palette').waitFor({ timeout: 3000 });
};
const fresh = async () => {
  await state.settle();
  if (!(await page.evaluate((id) => location.pathname.endsWith(id), ids['Garden Plan'])))
    await state.open('Garden Plan');
  await body(page)
    .first()
    .click({ position: { x: 60, y: 40 } })
    .catch(() => {});
};
await state.open('Garden Plan');
await fresh();
await palette();
const all = await page
  .getByRole('option')
  .evaluateAll((l) =>
    l
      .filter((o) => o.dataset.kind !== 'note')
      .map((o) => ({ id: o.dataset.command, title: o.querySelector('.ot').innerText.trim() })),
  );
print('COMMANDS', all.length);
await state.settle();
const drawn = [];
let i = 0;
for (const c of all) {
  if (SKIP.test(c.title)) {
    print('SKIPPED', c.title);
    continue;
  }
  await step('cmd ' + c.title, async () => {
    const n = page.context().pages().length;
    await fresh();
    const from = page.url();
    const text = await body(page)
      .first()
      .innerText()
      .catch(() => '');
    await palette();
    await page.keyboard.type(c.title);
    await page.waitForTimeout(120);
    const at = page
      .getByRole('option')
      .filter({ has: page.locator('.ot', { hasText: c.title }) })
      .first();
    await at.click();
    await page.waitForTimeout(450);
    const s = await state.surfaces();
    const f = await state.focus();
    const moved = page.url() !== from ? new URL(page.url()).pathname : '';
    const windows = page.context().pages().length - n;
    let line = `${c.id} | ${c.title} | opened: ${s.join(' + ') || '-'} | focus: ${f} ${moved ? '| went: ' + moved : ''} ${windows ? '| windows ' + windows : ''}`;
    if (s.length) {
      drawn.push([c.title, await state.drawn()]);
      await snap('c' + String(++i).padStart(3, '0') + '-' + state.names(c.title));
      await state.check('cmd ' + c.title);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      const left = await state.surfaces();
      line += ` | after Esc: ${left.join(' + ') || 'closed'} focus ${await state.focus()}`;
    }
    if (windows)
      for (const p of page.context().pages().slice(n))
        if (p !== state.sheetPage && p !== page) await p.close();
    print('CMD', line);
    const now = await body(page)
      .first()
      .innerText()
      .catch(() => '');
    if (!moved && now !== text) {
      print('   changed the note');
      await page.keyboard.press('ControlOrMeta+z');
    }
    const toast = await page.locator('[role=status],[role=alert]').allInnerTexts();
    const t = toast.filter((x) => x.trim() && x.length < 160);
    if (t.length) print('   says', t);
  });
  for (const e of errors.splice(0)) print('CONSOLE after', c.title, e.slice(0, 300));
  if (state.shots.length >= 12) await state.sheet('commands-' + i, 3, 640);
}
if (state.shots.length) await state.sheet('commands-last', 3, 640);
for (const [t, d] of drawn) for (const x of d) print('DRAWN', t, x);
