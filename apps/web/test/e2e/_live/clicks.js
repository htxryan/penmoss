// Every button on every screen, pressed once: what opens, how it is drawn, and whether Escape puts it away and gives the button its focus back.
const { step, snap } = state;
if (env.LIVE_PLUGINS === '1') await state.plugins();
const SKIP = /^(Close Tab|Reload|Quit|Sign in|Open in GitHub)/i;
const part = Number(env.LIVE_PART ?? 0),
  parts = Number(env.LIVE_PARTS ?? 1);
const paths = [
  ['home', '/'],
  ['garden', '/notes/' + ids['Garden Plan']],
  ['books', '/notes/' + ids['Books']],
  ['dune', '/notes/' + ids['Dune']],
  ['every', '/notes/' + ids['Every Block']],
  ['tags', '/tags'],
  ['properties', '/properties'],
  ['trash', '/trash'],
  ['graph', '/graph'],
  ...(await (async () => {
    await visit(page, '/settings');
    return page
      .getByRole('navigation', { name: 'Settings Sections' })
      .getByRole('link')
      .evaluateAll((l) =>
        l
          .map((a) => a.getAttribute('href'))
          .filter((h) => /^.settings.[a-z-]+$/.test(h))
          .map((h) => [h.slice(10), h]),
      );
  })()),
  ['notebook', '/settings/git-notebooks/' + nb.info.notebookId],
].filter((_, k) => k % parts === part);
const Q = 'button, [role=button], summary, select, [role=combobox], [aria-haspopup]';
const list = (scope) =>
  page.evaluate(
    ([q, scope]) => {
      const seen = new Set();
      return [...document.querySelectorAll(q)]
        .map((e, k) => {
          e.dataset.k = k;
          const r = e.getBoundingClientRect();
          const side = e.closest('aside, .sidebar, nav');
          if (
            r.width < 2 ||
            r.height < 2 ||
            e.disabled ||
            e.getAttribute('aria-disabled') === 'true'
          )
            return null;
          if (scope === 'main' && side) return null;
          const name = (e.getAttribute('aria-label') ?? e.innerText ?? '')
            .trim()
            .split('\n')[0]
            .slice(0, 40);
          const key = `${e.dataset.testid ?? ''}|${e.dataset.command ?? e.dataset.event ?? ''}|${name}`;
          const kind = `${e.dataset.testid ?? e.dataset.command ?? e.dataset.event ?? String(e.className).slice(0, 20)}`;
          if (seen.has(key)) return null;
          seen.add(key);
          return { key, kind, name, tag: e.tagName };
        })
        .filter(Boolean);
    },
    [Q, scope],
  );
const drawn = new Map();
const kinds = new Map();
for (const [where, path] of paths) {
  await visit(page, path);
  await page.waitForTimeout(500);
  const all = await list(where === 'home' || where === 'garden' ? 'all' : 'main');
  print('SCREEN', where, all.length, 'buttons');
  for (const b of all) {
    if (SKIP.test(b.name)) continue;
    const many = (kinds.get(where + b.kind) ?? 0) + 1;
    kinds.set(where + b.kind, many);
    if (many > 3) continue;
    await step(where + ' ' + b.name, async () => {
      await state.settle();
      if (new URL(page.url()).pathname !== path) {
        await visit(page, path);
        await page.waitForTimeout(200);
      }
      await list('all');
      const found = await page.evaluate(
        ([q, key]) => {
          for (const e of document.querySelectorAll(q)) {
            const r = e.getBoundingClientRect();
            if (r.width < 2) continue;
            const name = (e.getAttribute('aria-label') ?? e.innerText ?? '')
              .trim()
              .split('\n')[0]
              .slice(0, 40);
            if (
              `${e.dataset.testid ?? ''}|${e.dataset.command ?? e.dataset.event ?? ''}|${name}` ===
              key
            )
              return e.dataset.k;
          }
          return null;
        },
        [Q, b.key],
      );
      if (found === null) return print('GONE', where, b.key);
      if (b.tag === 'SELECT') return;
      const el = page.locator(`[data-k="${found}"]`).first();
      const n = page.context().pages().length;
      await el.click({ timeout: 2500 }).catch((e) =>
        print(
          'UNCLICKABLE',
          where,
          b.key,
          String(e.message)
            .split('\n')
            .filter((l) => /intercepts|outside|stable|visible/.test(l))
            .slice(0, 2)
            .join(' '),
        ),
      );
      await page.waitForTimeout(350);
      const s = await state.surfaces();
      const went = new URL(page.url()).pathname !== path ? new URL(page.url()).pathname : '';
      if (s.length) {
        const sig = s.join('+');
        const isNew = !drawn.has(sig);
        if (isNew) {
          drawn.set(sig, [where + ' / ' + b.name, await state.drawn()]);
          await snap('b-' + state.names(where + '-' + b.name));
          await state.check(where + ' ' + b.name);
        }
        await page.keyboard.press('Escape');
        await page.waitForTimeout(220);
        const left = await state.surfaces();
        const f = await state.focus();
        const back = await page.evaluate((k) => document.activeElement?.dataset?.k === k, found);
        print(
          'BTN',
          where,
          '|',
          b.key,
          '| opened',
          sig,
          '| Esc:',
          left.join('+') || 'closed',
          back ? 'focus back' : 'FOCUS ' + f,
        );
      } else print('BTN', where, '|', b.key, went ? '| went ' + went : '| -');
      for (const p of page.context().pages().slice(n))
        if (p !== page && p !== state.sheetPage) await p.close();
    });
    for (const e of errors.splice(0)) print('CONSOLE after', where, b.name, e.slice(0, 300));
    if (state.shots.length >= 12) await state.sheet(`buttons-${part}-${drawn.size}`, 3, 640);
  }
}
if (state.shots.length) await state.sheet(`buttons-${part}-last`, 3, 640);
for (const [, [t, d]] of drawn) for (const x of d) print('DRAWN', t, x);
