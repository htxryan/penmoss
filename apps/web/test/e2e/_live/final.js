const { step, snap, esc, focus } = state;
await page.setViewportSize({ width: 1280, height: 800 });
if (!nb || !ids['Dune']) {
  await step('empty', async () => {
    await snap('e-home');
    print('title', await page.title(), 'url', page.url(), 'focus', await focus());
    for (const p of ['/tags', '/tasks', '/properties', '/trash', '/graph', '/settings/templates']) {
      await visit(page, p);
      await snap('e' + p.replace(/\//g, '-'));
    }
    await visit(page, '/');
    for (const [n, k] of [
      ['palette', 'ControlOrMeta+k'],
      ['search', 'ControlOrMeta+Shift+f'],
      ['quickopen', 'ControlOrMeta+p'],
      ['capture', 'ControlOrMeta+Shift+k'],
    ]) {
      await page.keyboard.press(k);
      await page.waitForTimeout(400);
      await snap('e-' + n);
      await esc();
      await esc();
    }
    await newNote(page, 'First Note', 'Hello [[');
    await page.waitForTimeout(500);
    await snap('e-first-link');
    await esc();
    await page.keyboard.press('ControlOrMeta+k');
    await page.waitForTimeout(400);
    await snap('e-palette-one');
    await esc();
    await page.keyboard.press('ControlOrMeta+d');
    await page.waitForTimeout(1200);
    await snap('e-today');
    print('after today', page.url(), await focus());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await step('empty-phone', async () => {
    await visit(page, '/');
    await snap('e-ph-home');
    await visit(page, '/tasks');
    await snap('e-ph-tasks');
  });
  await state.sheet('empty', 3, 620);
} else {
  await step('palette', async () => {
    await visit(page, '/notes/' + ids['Garden Plan']);
    await visit(page, '/notes/' + ids['Dune']);
    await page.keyboard.press('ControlOrMeta+k');
    await page.waitForTimeout(400);
    await snap('palette');
    print('options', (await page.getByRole('option').allInnerTexts()).slice(0, 6));
    await esc();
  });
  await step('trash', async () => {
    await visit(page, '/notes/' + ids['Outline']);
    await page.getByRole('button', { name: 'Note Actions' }).click();
    await page.getByRole('menuitem', { name: /Move to Trash/ }).click();
    await page.waitForTimeout(500);
    await visit(page, '/trash');
    await snap('trash');
    await visit(page, '/notes/' + ids['Outline']);
    await page.waitForTimeout(800);
    await snap('trashed-note');
    print('tabs', await page.getByRole('tab').allInnerTexts());
  });
  await step('cards', async () => {
    await visit(page, '/notes/' + ids['Books']);
    await page.getByRole('tab', { name: /^Cards/ }).click();
    await snap('cards');
    await page.getByRole('tab', { name: /^Board/ }).click();
    await snap('board');
  });
  await step('prompt', async () => {
    await visit(page, '/settings/ai-descriptions');
    await page.getByTestId('ai-prompt').scrollIntoViewIfNeeded();
    await snap('prompt');
    await visit(page, '/settings/agent-activity');
    await snap('activity');
  });
  await step('dash', async () => {
    await visit(page, '/notes/' + ids['Garden Dashboard']);
    await page.waitForTimeout(1000);
    await snap('dash');
  });
  await step('drag', async () => {
    const tree = page.getByRole('tree', { name: 'Folders and notes' });
    await tree
      .getByRole('treeitem', { name: 'Errands', exact: true })
      .dragTo(tree.getByRole('treeitem', { name: 'Work', exact: true }));
    await page.waitForTimeout(400);
    await snap('moved');
    print('toast', await page.getByTestId('moved-toast').innerText());
    await page.getByTestId('moved-undo').click();
    await page.waitForTimeout(400);
    print(
      'level',
      await tree.getByRole('treeitem', { name: 'Errands', exact: true }).getAttribute('aria-level'),
    );
  });
  await step('time', async () => {
    const tree = page.getByRole('tree', { name: 'Folders and notes' });
    for (const n of ['Garden Plan', 'Long Read', 'Shelf Notes', 'Diagram', 'Dune']) {
      const t = await page.evaluate(() => performance.now());
      await tree.getByRole('treeitem', { name: n, exact: true }).click();
      await page.waitForFunction(
        (x) =>
          [...document.querySelectorAll('[data-testid=note-title]')].some(
            (e) => e.getClientRects().length && e.value === x,
          ),
        n,
        { polling: 'raf' },
      );
      print('open', n, Math.round((await page.evaluate(() => performance.now())) - t), 'ms');
    }
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await step('phone', async () => {
    for (const [n, p] of [
      ['garden', '/notes/' + ids['Garden Plan']],
      ['trash', '/trash'],
      ['tasks', '/tasks'],
      ['prompt', '/settings/ai-descriptions'],
    ]) {
      await visit(page, p);
      await snap('ph-' + n);
    }
  });
  await state.sheet('final', 3, 620);
}
