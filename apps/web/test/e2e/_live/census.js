// What the app's controls and words are drawn with, counted over every screen: an odd one out is a mistake.
if (env.LIVE_PLUGINS === '1') await state.plugins();
await visit(page, '/settings');
const sections = await page
  .getByRole('navigation', { name: 'Settings Sections' })
  .getByRole('link')
  .evaluateAll((l) => l.map((a) => a.getAttribute('href')));
const tally = {};
for (const p of [
  '/',
  '/tags',
  '/properties',
  '/tasks',
  '/trash',
  '/graph',
  '/notes/' + ids['Garden Plan'],
  '/notes/' + ids['Books'],
  '/notes/' + ids['Every Block'],
  '/settings/git-notebooks/' + nb.info.notebookId,
  ...sections,
]) {
  await visit(page, p);
  await page.waitForTimeout(200);
  const got = await page.evaluate(() => {
    const out = [];
    const px = (v) => v.replaceAll('px', '');
    for (const e of document.querySelectorAll(
      'button, input, select, textarea, h1, h2, h3, h4, [role=switch], [role=tab], p, label, .badge, .chip, svg',
    )) {
      const r = e.getBoundingClientRect();
      if (r.width < 3 || r.height < 3 || e.closest('.ProseMirror')) continue;
      const s = getComputedStyle(e);
      if (s.visibility === 'hidden') continue;
      const tag =
        e.tagName.toLowerCase() +
        (e.getAttribute('role') ? `[${e.getAttribute('role')}]` : '') +
        (e.getAttribute('type') ? `:${e.getAttribute('type')}` : '');
      const cls = String(e.className.baseVal ?? e.className)
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .join('.');
      out.push(
        tag === 'svg'
          ? `svg ${Math.round(r.width)}x${Math.round(r.height)} sw${s.strokeWidth}`
          : `${tag}.${cls} | ${px(s.fontSize)}/${s.fontWeight}/${px(s.lineHeight)} h${Math.round(r.height)} pad ${px(s.padding)} r${px(s.borderRadius)} b${px(s.borderTopWidth)} ${s.color} on ${s.backgroundColor}${s.textTransform === 'none' ? '' : ' ' + s.textTransform}`,
      );
    }
    return out;
  });
  for (const g of got) {
    const t = (tally[g] ??= { n: 0, at: new Set() });
    t.n++;
    t.at.add(p.replace(/[0-9A-Z]{26}/, '*'));
  }
}
for (const [k, v] of Object.entries(tally).sort())
  print('CENSUS', k, 'x' + v.n, [...v.at].slice(0, 3).join(' '));
