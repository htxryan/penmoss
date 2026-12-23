// Every screen and note, as it is, at this size and scheme.
const { snap, step } = state;
if (env.LIVE_PLUGINS === '1') await state.plugins();
const phone = page.viewportSize().width < 600;
await visit(page, '/settings');
if (phone) {
  await snap('settings-root');
}
const sections = await page
  .getByRole('navigation', { name: 'Settings Sections' })
  .getByRole('link')
  .evaluateAll((l) =>
    l.map((a) => a.getAttribute('href')).filter((h) => /^.settings.[a-z-]+$/.test(h)),
  )
  .catch(() => []);
print('sections', sections);
const cols = phone ? 7 : 3,
  w = phone ? 300 : 640;
for (const p of [
  '/',
  '/tags',
  '/properties',
  '/trash',
  '/graph',
  '/settings/git-notebooks/' + nb.info.notebookId,
  '/settings/agents/' + nb.info.notebookId,
  '/settings/privacy/data',
  '/nowhere',
])
  await step(p, async () => {
    await visit(page, p);
    await snap(state.names(p) || 'home');
    await state.check(p);
  });
await state.sheet('screens', cols, w);
for (const p of sections)
  await step(p, async () => {
    await visit(page, p);
    await snap(state.names(p));
    await state.check(p);
    // the rest of a long page, a window at a time
    for (let i = 1; i < 6; i++) {
      const more = await page.evaluate(() => {
        const m = [...document.querySelectorAll('main, main *')].filter(
          (e) =>
            e.scrollHeight > e.clientHeight + 40 &&
            /auto|scroll/.test(getComputedStyle(e).overflowY) &&
            e.clientHeight > 200,
        )[0];
        if (!m) return false;
        const was = m.scrollTop;
        m.scrollTop += m.clientHeight - 60;
        return m.scrollTop > was + 8;
      });
      if (!more) break;
      await snap(state.names(p) + '-' + i);
    }
  });
for (let i = 0; state.shots.length; i++) {
  const rest = state.shots.splice(phone ? 21 : 9);
  await state.sheet('settings-' + i, cols, w);
  state.shots.push(...rest);
}
for (const n of SEED.notes)
  await step('note ' + n.title, async () => {
    await state.open(n.title);
    await page.waitForTimeout(n.item || /mermaid/.test(n.markdown ?? '') ? 1500 : 200);
    await snap('n-' + (state.names(n.title) || 'odd-' + state.shots.length));
    await state.check('note ' + n.title.slice(0, 30));
  });
for (let i = 0; state.shots.length; i++) {
  const rest = state.shots.splice(phone ? 21 : 9);
  await state.sheet('notes-' + i, cols, w);
  state.shots.push(...rest);
}
await step('every block', async () => {
  await state.open('Every Block');
  for (let i = 0; i < 6; i++) {
    await snap('every-' + i);
    const more = await page.evaluate(() => {
      let e = document.querySelector('[data-testid=note-body] .ProseMirror');
      while (
        e &&
        !(e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY))
      )
        e = e.parentElement;
      if (!e) return false;
      const w = e.scrollTop;
      e.scrollTop += e.clientHeight - 40;
      return e.scrollTop > w;
    });
    if (!more) break;
  }
});
await step('base views', async () => {
  for (const v of ['Table', 'Board', 'Cards', 'Reading List', 'Places']) {
    await state.open('Books');
    await page.getByRole('tab', { name: new RegExp('^' + v) }).click();
    await page.waitForTimeout(700);
    await snap('base-' + state.names(v));
    await state.check('base ' + v);
  }
});
await state.sheet('every', cols, w);
