// Temporary, never merged: walks the Mac app on GitHub's Mac and photographs its windows.
import { test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GitHost } from '../../../web/test/e2e/support/git-host';
import { SEED } from '../../../web/test/e2e/_live_seed';
import {
  body,
  capturePage,
  firstRunPasteUrl,
  go,
  launch,
  mainBounds,
  newNote,
  turnOnPlugins,
} from './support';

const OUT = process.env['LIVE_OUT']!;
const PART = process.env['LIVE_PART'] ?? 'look';
mkdirSync(OUT, { recursive: true });
const print = (...a: unknown[]) =>
  console.log('[mac]', ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));

interface Win {
  id: string;
  title: string;
  visible: boolean;
  focused: boolean;
  minimized: boolean;
  bounds: Electron.Rectangle;
  url: string;
  full: boolean;
}

test('mac', async () => {
  test.setTimeout(0);
  const host = new GitHost();
  const seeded = await host.seed(SEED);
  const ids = Object.fromEntries((SEED.notes ?? []).map((n, i) => [n.title, seeded.noteIds[i]!]));
  const t0 = Date.now();
  const { app, page } = await launch({ macWindow: false });
  print('TIME launch to page', Date.now() - t0);
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  const listen = (p: Page, who: string) => {
    p.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) errors.push(`${who} ${m.type()}: ${m.text()}`);
    });
    p.on('pageerror', (e) => errors.push(`${who} throw: ${e.stack ?? e.message}`));
  };
  listen(page, 'main');

  const windows = (): Promise<Win[]> =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => ({
        id: w.getMediaSourceId(),
        title: w.getTitle(),
        visible: w.isVisible(),
        focused: w.isFocused(),
        minimized: w.isMinimized(),
        bounds: w.getBounds(),
        url: w.webContents.getURL(),
        full: w.isFullScreen(),
      })),
    );
  const isMain = (w: Win) => !/window|capture/.test(w.url);
  const isNote = (w: Win) => /window\/notes/.test(w.url);
  const isCapture = (w: Win) => /capture/.test(w.url);
  const shot = async (name: string, match: (w: Win) => boolean = isMain) => {
    await new Promise((r) => setTimeout(r, 450));
    const w = (await windows()).filter((x) => x.visible).find(match);
    if (!w) return print('no window for', name, await windows());
    execFileSync('screencapture', [
      '-x',
      '-o',
      `-l${w.id.split(':')[1]}`,
      join(OUT, `${name}.png`),
    ]);
  };
  const screen = async (name: string) => {
    await new Promise((r) => setTimeout(r, 450));
    execFileSync('screencapture', ['-x', join(OUT, `screen-${name}.png`)]);
  };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    print('STEP', name);
    try {
      await fn();
    } catch (e) {
      print('STEP FAILED', name, String((e as Error).message).slice(0, 500));
      await shot(`fail-${name}`).catch(() => {});
      await page.keyboard.press('Escape').catch(() => {});
    }
    for (const e of errors.splice(0)) print('CONSOLE', name, e.slice(0, 500));
  };
  const focus = (p: Page = page) =>
    p.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return 'BODY';
      return `${e.tagName.toLowerCase()}[${e.getAttribute('data-testid') ?? e.getAttribute('data-command') ?? e.getAttribute('aria-label') ?? (e.textContent ?? '').slice(0, 20)}]`;
    });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const open = async (title: string) => {
    await go(page, `/notes/${ids[title]}`);
    await wait(500);
  };
  /** Chooses a menu item by id, as a click does; says so when it is off or missing. */
  const choose = (id: string) =>
    app.evaluate(({ Menu }, itemId) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
      if (!item) return `NO ITEM ${itemId}`;
      if (!item.enabled) return `OFF ${itemId}`;
      (item as unknown as { click(): void }).click();
      return 'ok';
    }, id);
  const menus = () =>
    app.evaluate(({ Menu }) => {
      const walk = (items: Electron.MenuItem[], depth: number): string[] =>
        items.flatMap((i) => [
          `${'  '.repeat(depth)}${i.type === 'separator' ? '---' : `${i.label || `(${i.role})`}${i.accelerator ? `  [${String(i.accelerator)}]` : ''}${i.enabled ? '' : '  (off)'}${i.visible ? '' : '  (hidden)'}${i.checked ? '  ✓' : ''}`}`,
          ...(i.submenu ? walk(i.submenu.items, depth + 1) : []),
        ]);
      return walk(Menu.getApplicationMenu()!.items, 0);
    });
  let lastMenus: string[] = [];
  /** The menu bar as it stands: whole the first time, then only what differs from the first. */
  const dumpMenus = async (name: string) => {
    const now = await menus();
    if (!lastMenus.length) {
      lastMenus = now;
      print('MENU', name);
      console.log(now.join('\n'));
      return;
    }
    print('MENU', name, 'differs from the first:');
    const a = new Set(lastMenus);
    const b = new Set(now);
    console.log(
      [
        ...now.filter((l) => !a.has(l)).map((l) => `+ ${l}`),
        ...lastMenus.filter((l) => !b.has(l)).map((l) => `- ${l}`),
      ].join('\n'),
    );
  };
  const clipboard = (data: { text?: string; html?: string }) =>
    app.evaluate(async ({ clipboard: c, ClipboardItem: Item }, d) => {
      const entry: Record<string, string> = {};
      if (d.text !== undefined) entry['text/plain'] = d.text;
      if (d.html !== undefined) entry['text/html'] = d.html;
      await c.write([new Item(entry)]);
    }, data);
  const readClipboard = () =>
    app.evaluate(async ({ clipboard: c }) => {
      const items = await c.read();
      const get = async (type: string) => {
        for (const item of items)
          if (item.types.includes(type)) return ((await item.getType(type)) as Blob).text();
        return '';
      };
      return {
        formats: items.flatMap((i) => [...i.types]),
        text: await get('text/plain'),
        html: (await get('text/html')).slice(0, 700),
      };
    });
  /** The note's Markdown as Copy Note as Markdown gives it. */
  const markdown = async () => {
    print('copy', await choose('note.copyMarkdown'));
    await wait(500);
    return (await readClipboard()).text;
  };

  await step('firstrun', async () => {
    await mainBounds(app, { x: 40, y: 60, width: 1280, height: 800 });
    await firstRunPasteUrl(page, seeded.remote);
    await page.locator('#app-sidebar').waitFor({ timeout: 60_000 });
    await turnOnPlugins(page, ['app.penmoss.pages']);
    await wait(800);
  });

  if (PART === 'look') {
    for (const mode of ['Light', 'Dark']) {
      await step(`theme-${mode}`, async () => {
        await go(page, '/settings/appearance');
        await page.getByTestId('theme-mode').getByText(mode, { exact: true }).click();
        await wait(300);
      });
      const m = mode.toLowerCase();
      for (const t of ['Garden Plan', 'Every Block', 'Books', 'Shelf Notes', 'Garden Dashboard'])
        await step(`${m}-${t}`, async () => {
          await open(t);
          await wait(700);
          await shot(`${m}-1-${t.replace(/ /g, '')}`);
        });
      await step(`${m}-settings`, async () => {
        await go(page, '/settings');
        await wait(600);
        const links = await page
          .getByRole('navigation', { name: 'Settings Sections' })
          .getByRole('link')
          .evaluateAll((l) => l.map((a) => a.getAttribute('href')!));
        print('settings', links);
        for (const href of links) {
          await go(page, href);
          await wait(300);
          const name =
            href
              .replace(/^\/settings\/?/, '')
              .replace(/[0-9A-Z]{26}/g, 'ID')
              .replace(/[^\w-]/g, '-') || 'index';
          await shot(`${m}-2-${name}`);
          // The rest of a long page, a screen at a time.
          for (let i = 1; i < 5; i += 1) {
            const more = await page.evaluate(() => {
              const s = [...document.querySelectorAll<HTMLElement>('main, main *')]
                .filter(
                  (e) =>
                    e.scrollHeight > e.clientHeight + 8 &&
                    /auto|scroll/.test(getComputedStyle(e).overflowY) &&
                    e.clientHeight > 300,
                )
                .sort((a, b) => b.clientHeight - a.clientHeight)[0];
              if (!s) return false;
              const was = s.scrollTop;
              s.scrollTop += s.clientHeight - 60;
              return s.scrollTop > was + 4;
            });
            if (!more) break;
            await shot(`${m}-2-${name}-${i}`);
          }
        }
      });
    }
    await step('sizes', async () => {
      for (const [w, h] of [
        [480, 360],
        [640, 560],
        [900, 640],
        [1720, 960],
      ] as const) {
        await mainBounds(app, { x: 20, y: 40, width: w, height: h }).catch((e) =>
          print(String(e).slice(0, 200)),
        );
        for (const t of ['Garden Plan', 'Books']) {
          await open(t);
          await shot(`size-${w}-${t.replace(' ', '')}`);
        }
        await go(page, '/settings/appearance');
        await shot(`size-${w}-settings`);
      }
      await mainBounds(app, { x: 40, y: 60, width: 1280, height: 800 });
    });
    await step('fullscreen', async () => {
      await open('Garden Plan');
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find((w) => w.isVisible())!
          .setFullScreen(true);
      });
      await wait(3000);
      await screen('fullscreen');
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find((w) => w.isFullScreen())
          ?.setFullScreen(false);
      });
      await wait(3000);
      await shot('after-fullscreen');
      print('after full screen', (await windows()).find(isMain)?.bounds);
    });
    await step('zoom', async () => {
      print(
        'zoom items',
        (await menus()).filter((l) => /zoom|actual size|text size|bigger|smaller/i.test(l)),
      );
      for (const key of ['Meta+Equal', 'Meta+Equal', 'Meta+Minus', 'Meta+Digit0']) {
        await page.keyboard.press(key);
        await wait(250);
        print(
          key,
          await page.evaluate(() => [
            devicePixelRatio,
            innerWidth,
            getComputedStyle(document.querySelector('.ProseMirror') ?? document.body).fontSize,
          ]),
        );
      }
    });
  }

  if (PART === 'windows') {
    await step('menus', async () => {
      await open('Garden Plan');
      await body(page).getByText('Every other day.').click();
      await wait(400);
      await dumpMenus('in a note');
      await page.getByTestId('note-title').click();
      await wait(300);
      await dumpMenus('in the title');
      await open('Books');
      await wait(500);
      await dumpMenus('in a base');
      await go(page, '/settings/appearance');
      await wait(400);
      await dumpMenus('in Settings');
      await go(page, '/');
      await wait(400);
      await dumpMenus('at Home');
      await page.keyboard.press('Meta+KeyK');
      await wait(400);
      await dumpMenus('with the palette open');
      await shot('palette');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Meta+KeyT');
      await wait(400);
      await shot('new-tab');
      await dumpMenus('in a new tab');
      await page.keyboard.press('Meta+KeyW');
      await wait(300);
    });
    await step('tabs', async () => {
      const tree = page.getByRole('tree', { name: 'Folders and notes' });
      await open('Errands');
      for (const n of [
        'Long Read',
        'Outline',
        'Diagram',
        'Stock Table',
        'Nothing Here',
        '🌱 Seedlings',
      ])
        await tree
          .getByRole('treeitem', { name: n, exact: true })
          .click({ modifiers: ['Meta'] })
          .catch((e) => print('tab', n, String(e).slice(0, 120)));
      await shot('tabs-many');
      await page.keyboard.press('Meta+Digit2');
      await wait(300);
      print('⌘2', await page.title(), await focus());
      await page.keyboard.press('Meta+Digit9');
      await wait(300);
      print('⌘9', await page.title(), await focus());
      await page.keyboard.press('Control+Tab');
      await wait(300);
      print('⌃Tab', await page.title(), await focus());
      print('split', await choose('pane.splitRight'));
      await wait(500);
      await shot('split-right');
      print('split', await choose('pane.splitDown'));
      await wait(500);
      await shot('split-down');
      print('focus next', await choose('pane.focusNext'), await focus());
      print('stack', await choose('pane.stack'));
      await shot('stack');
      print('close', await choose('pane.close'));
      print('close', await choose('pane.close'));
      await wait(300);
      await shot('one-pane');
      print('all tabs', await choose('tab.all'));
      await wait(400);
      await shot('all-tabs');
      await page.keyboard.press('Escape');
    });
    await step('notewindow', async () => {
      await open('Garden Plan');
      const [win] = await Promise.all([
        app.waitForEvent('window'),
        page.keyboard.press('Meta+Alt+KeyO'),
      ]);
      listen(win, 'note window');
      win.setDefaultTimeout(8000);
      await win.getByTestId('note-title').waitFor();
      await shot('note-window', isNote);
      await screen('note-window');
      print('focus in the note window', await focus(win));
      await dumpMenus('in a note window');
      // The panels and Find in it.
      await win.keyboard.press('Meta+KeyF');
      await wait(300);
      await win.keyboard.type('spring');
      await shot('note-window-find', isNote);
      await win.keyboard.press('Escape');
      print('info', await choose('note.togglePanel'));
      await wait(400);
      await shot('note-window-info', isNote);
      print('info', await choose('note.togglePanel'));
      print('comments', await choose('note.comments'));
      await wait(400);
      await shot('note-window-comments', isNote);
      print('comments', await choose('note.comments'));
      print('pin', await choose('window.keepOnTop'));
      await wait(300);
      await shot('note-window-pinned', isNote);
      print('unpin', await choose('window.keepOnTop'));
      // Typed at once in both: each shows the other's words.
      await body(win).getByText('Every other day.').click();
      await win.keyboard.press('End');
      await win.keyboard.type(' Typed in the note window.');
      await wait(900);
      print(
        'main has the edit',
        (await body(page).innerText()).includes('Typed in the note window'),
      );
      await win.keyboard.press('Meta+KeyZ');
      await wait(700);
      print(
        'main after Undo there',
        (await body(page).innerText()).includes('Typed in the note window'),
      );
      // The title changed in one: the other, its tab, the tree and the window's title follow.
      const title = win.getByTestId('note-title');
      await title.click();
      await win.keyboard.press('End');
      await win.keyboard.type(' Renamed');
      await win.keyboard.press('Enter');
      await wait(900);
      print(
        'titles',
        (await windows()).map((w) => w.title),
        await page.getByTestId('note-title').inputValue(),
      );
      // A link from the note window.
      await win
        .getByRole('link', { name: 'Seed Order' })
        .first()
        .click()
        .catch(async () => {
          await win.getByText('Seed Order').first().click();
        });
      await wait(800);
      print(
        'after a link in the note window',
        (await windows()).map((w) => [w.title, w.url, w.focused]),
      );
      await shot('note-window-link', isNote);
      // Trashed in the main window while the note window shows it.
      await open('Outline');
      const [two] = await Promise.all([app.waitForEvent('window'), choose('note.openInNewWindow')]);
      listen(two, 'second note window');
      await two.getByTestId('note-title').waitFor();
      print(
        'cascade',
        (await windows()).map((w) => w.bounds),
      );
      await app.evaluate(() =>
        (
          globalThis as never as {
            penmossDesktop: { mainWindow(): Electron.BrowserWindow };
          }
        ).penmossDesktop
          .mainWindow()
          .focus(),
      );
      await wait(400);
      print('trash', await choose('note.delete'));
      await wait(1000);
      await shot('trashed-main');
      await shot('trashed-in-note-window', (w) => isNote(w) && w.url.includes(ids['Outline']!));
      print(
        'windows after Trash',
        (await windows()).map((w) => [w.title, w.visible]),
      );
      await page
        .getByRole('button', { name: 'Undo' })
        .first()
        .click()
        .catch((e) => print('no Undo', String(e).slice(0, 100)));
      await wait(700);
      await shot('untrashed-in-note-window', (w) => isNote(w) && w.url.includes(ids['Outline']!));
      await two.keyboard.press('Meta+KeyW');
      await win.keyboard.press('Meta+KeyW');
      await wait(900);
      print(
        'after closing both',
        (await windows()).map((w) => [w.title, w.visible, w.focused]),
        await focus(),
      );
    });
    await step('base window', async () => {
      await open('Books');
      const [win] = await Promise.all([
        app.waitForEvent('window', { timeout: 5000 }),
        choose('note.openInNewWindow').then((r) => print('open base in a window', r)),
      ]);
      listen(win, 'base window');
      await wait(1500);
      await shot('base-window', isNote);
      await dumpMenus('in a base window');
      await win.keyboard.press('Meta+KeyW');
      await wait(600);
    });
    await step('move tab to a window', async () => {
      await open('Long Read');
      const [win] = await Promise.all([
        app.waitForEvent('window', { timeout: 5000 }),
        choose('note.openInNewWindow').then((r) => print('move tab', r)),
      ]);
      await win.getByTestId('note-title').waitFor();
      await wait(500);
      print('main after the tab moved', await page.title());
      await shot('main-after-move');
      // Minimized, then the main window closed, then a deep link and the Dock.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.minimize());
      await wait(1200);
      print(
        'minimized',
        (await windows()).map((w) => [w.title, w.visible, w.minimized]),
      );
      await dumpMenus('with a window minimized');
      await app.evaluate(({ app: a }) => void a.emit('activate', {}, false));
      await wait(1000);
      print(
        'after the Dock',
        (await windows()).map((w) => [w.title, w.visible, w.minimized, w.focused]),
      );
    });
    await step('deep link', async () => {
      await app.evaluate(
        ({ app: a }, url) => void a.emit('open-url', { preventDefault() {} }, url),
        `penmoss://note/${ids['Dune']}`,
      );
      await wait(900);
      print(
        'deep link',
        await page.title(),
        (await windows()).map((w) => [w.title, w.focused]),
      );
      await app.evaluate(
        ({ app: a }) =>
          void a.emit(
            'open-url',
            { preventDefault() {} },
            'penmoss://note/01JAAAAAAAAAAAAAAAAAAAAAAA',
          ),
      );
      await wait(900);
      await shot('deep-link-missing');
      await app.evaluate(
        ({ app: a }) => void a.emit('open-url', { preventDefault() {} }, 'penmoss://capture'),
      );
      await wait(1200);
      await shot('deep-link-capture', isCapture);
    });
    await step('capture', async () => {
      const cap = await capturePage(app);
      listen(cap, 'capture');
      print('focus in capture', await focus(cap));
      await cap.keyboard.type('Buy twine\nand a trowel #garden');
      await shot('capture-typed', isCapture);
      await cap.keyboard.press('Escape');
      await wait(500);
      print(
        'capture visible after Escape',
        (await windows()).filter((w) => isCapture(w) && w.visible).length,
      );
      const show = () =>
        app.evaluate(() =>
          (
            globalThis as never as { penmossDesktop: { showCapture(): void } }
          ).penmossDesktop.showCapture(),
        );
      await show();
      await wait(900);
      await shot('capture-draft-back', isCapture);
      await cap.keyboard.press('Meta+Enter');
      await wait(1200);
      await screen('capture-saved');
      print(
        'after saving',
        (await windows()).map((w) => [w.title, w.visible, w.focused]),
      );
      await show();
      await wait(900);
      await shot('capture-empty-again', isCapture);
      for (let i = 0; i < 14; i += 1) await cap.keyboard.type(`Line ${i}\n`);
      await shot('capture-long', isCapture);
      await cap.keyboard.press('Meta+KeyA');
      await cap.keyboard.press('Backspace');
      await cap.keyboard.press('Escape');
      await wait(500);
    });
    await step('tray', async () => {
      const read = () =>
        app.evaluate(() => {
          const d = (
            globalThis as never as { penmossDesktop: { trayShown(): boolean; trayMenu(): unknown } }
          ).penmossDesktop;
          return [d.trayShown(), d.trayMenu()];
        });
      print('tray', await read());
      await screen('menu-bar');
    });
    await step('close and reopen', async () => {
      await open('Garden Plan');
      await body(page).getByText('Raised beds').click();
      await page.keyboard.press('Meta+Shift+KeyW');
      await wait(1500);
      print(
        'closed',
        (await windows()).map((w) => [w.title, w.visible]),
      );
      await dumpMenus('with no window');
      print('new note from the menu with no window', await choose('note.new'));
      await wait(3000);
      print(
        'opened',
        (await windows()).map((w) => [w.title, w.url, w.visible, w.focused]),
      );
      const again = app
        .windows()
        .filter((w) => !w.isClosed() && !/capture/.test(w.url()))
        .at(-1)!;
      listen(again, 'again');
      print('focus', await focus(again));
      await shot('reopened');
    });
  }

  if (PART === 'typing') {
    const note = async (title: string, md = '') => {
      await newNote(page, title, md || undefined);
      if (!md) await page.keyboard.press('Enter');
      await wait(300);
    };
    await step('paste html', async () => {
      const pages: [string, string][] = [
        [
          'Google Docs',
          '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h1 dir="ltr"><span style="font-size:20pt;font-weight:400">Plan</span></h1><p dir="ltr"><span style="font-weight:400">Some </span><span style="font-weight:700">bold</span><span style="font-weight:400"> and </span><span style="font-style:italic">italic</span><span style="font-weight:400"> and a </span><a href="https://example.com"><span style="text-decoration:underline">link</span></a></p><ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>One</span></p></li><ul><li dir="ltr" aria-level="2"><p dir="ltr"><span>Under one</span></p></li></ul><li dir="ltr" aria-level="1"><p dir="ltr"><span>Two</span></p></li></ul><br><div dir="ltr"><table><colgroup><col width="100"><col width="100"></colgroup><tbody><tr><td><p dir="ltr"><span>A</span></p></td><td><p dir="ltr"><span>B</span></p></td></tr><tr><td><p dir="ltr"><span>1</span></p></td><td><p dir="ltr"><span>2</span></p></td></tr></tbody></table></div></b><br class="Apple-interchange-newline">',
        ],
        [
          'Safari',
          '<h2 style="font-family:-webkit-standard">Heading</h2><p>First <strong>bold</strong> <code>code</code></p><pre><code class="language-js">const a = 1;\nconst b = 2;</code></pre><blockquote><p>Quoted</p></blockquote><hr><ol start="3"><li>Three</li><li>Four</li></ol><p><img src="https://example.com/a.png" alt="A picture"></p>',
        ],
        [
          'Excel',
          '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><!--StartFragment--><table><tr height=20><td height=20 width=87>Item</td><td>Qty</td></tr><tr><td>Beans</td><td align=right>3</td></tr></table><!--EndFragment--></body></html>',
        ],
        [
          'Slack',
          '<meta charset="utf-8"><b>Ann</b><span> </span><span>Hello</span><br><span>second line</span><ul><li>point</li></ul>',
        ],
        [
          'Word',
          '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment--><p class=MsoNormal><b>Title</b><o:p></o:p></p><p class=MsoListParagraphCxSpFirst style="text-indent:-.25in;mso-list:l0 level1 lfo1"><![if !supportLists]><span style="mso-list:Ignore">·<span style="font:7.0pt">&nbsp;&nbsp;&nbsp;</span></span><![endif]>Alpha<o:p></o:p></p><p class=MsoListParagraphCxSpLast style="text-indent:-.25in;mso-list:l0 level1 lfo1"><![if !supportLists]><span style="mso-list:Ignore">·<span>&nbsp;&nbsp;</span></span><![endif]>Beta<o:p></o:p></p><!--EndFragment--></body></html>',
        ],
        [
          'Checklist',
          '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked disabled> Done thing</li><li class="task-list-item"><input type="checkbox" disabled> Open thing</li></ul>',
        ],
      ];
      for (const [from, html] of pages) {
        await note(`Pasted from ${from}`);
        await clipboard({ html, text: 'plain' });
        await page.keyboard.press('Meta+KeyV');
        await wait(700);
        await shot(`paste-${from.replace(' ', '')}`);
        print('PASTED', from);
        console.log(await markdown());
      }
    });
    await step('paste text', async () => {
      const texts: [string, string][] = [
        ['Markdown', '## Head\n\n- a\n- b\n\n| x | y |\n| - | - |\n| 1 | 2 |\n\n`code`'],
        ['TSV', 'Item\tQty\nBeans\t3\nCarrots\t9'],
        ['Code', 'function a() {\n  if (b) {\n    return c;\n  }\n}'],
        ['Address', '12 High Street\nLondon\n\nW1'],
        ['URL', 'https://example.com/a_b_c?x=1&y=*2*'],
        ['Windows', 'one\r\ntwo\r\n\r\nthree'],
      ];
      for (const [kind, text] of texts) {
        await note(`Text ${kind}`);
        await clipboard({ text });
        await page.keyboard.press('Meta+KeyV');
        await wait(600);
        print('TEXT', kind);
        console.log(await markdown());
      }
      await shot('paste-text-last');
    });
    await step('paste image', async () => {
      await note('Picture');
      execFileSync('screencapture', ['-x', '-c']);
      await page.keyboard.press('Meta+KeyV');
      await wait(3500);
      await shot('paste-image');
      print('IMAGE', (await markdown()).slice(0, 300));
    });
    await step('copy', async () => {
      await open('Every Block');
      await body(page).click();
      await page.keyboard.press('Meta+KeyA');
      await wait(300);
      await shot('select-all');
      await page.keyboard.press('Meta+KeyC');
      await wait(500);
      const c = await readClipboard();
      print('COPIED formats', c.formats);
      console.log('--- text\n' + c.text.slice(0, 1800) + '\n--- html\n' + c.html);
      print('rich', await choose('note.copyRich'));
      await wait(600);
      const r = await readClipboard();
      print('RICH formats', r.formats);
      console.log('--- text\n' + r.text.slice(0, 500) + '\n--- html\n' + r.html);
    });
    await step('mac keys', async () => {
      await note('Keys', 'alpha beta gamma\ndelta epsilon zeta');
      const at = () =>
        page.evaluate(() => {
          const s = getSelection()!;
          return [s.anchorNode?.textContent, s.anchorOffset, s.focusOffset];
        });
      for (const key of [
        'Control+KeyA',
        'Control+KeyE',
        'Control+KeyB',
        'Alt+ArrowLeft',
        'Alt+ArrowRight',
        'Meta+ArrowLeft',
        'Meta+ArrowRight',
        'Meta+ArrowUp',
        'Meta+ArrowDown',
        'Alt+Shift+ArrowLeft',
        'Control+KeyP',
        'Control+KeyN',
        'Alt+Backspace',
        'Meta+Backspace',
        'Control+KeyT',
        'Control+KeyO',
      ]) {
        await page.keyboard.press(key);
        await wait(120);
        print(key, await at(), (await body(page).innerText()).slice(0, 80));
      }
    });
    await step('ime', async () => {
      await note('Composition');
      const cdp = await page.context().newCDPSession(page);
      for (const text of ['n', 'に', 'にh', 'にほ', 'にほn', 'にほん'])
        await cdp.send('Input.imeSetComposition', {
          text,
          selectionStart: text.length,
          selectionEnd: text.length,
        });
      await wait(300);
      await shot('ime-composing');
      await cdp.send('Input.insertText', { text: '日本' });
      await wait(300);
      print('IME', await body(page).innerText());
      // A dead key after a list marker and inside bold.
      await page.keyboard.press('Enter');
      await page.keyboard.type('- caf');
      await cdp.send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 });
      await cdp.send('Input.insertText', { text: 'é' });
      await page.keyboard.type(' **bold');
      await cdp.send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 });
      await cdp.send('Input.insertText', { text: 'é' });
      await page.keyboard.type('** after');
      await wait(400);
      console.log(await markdown());
      // The title too, and Return while composing must not leave it.
      await page.getByTestId('note-title').click();
      await page.keyboard.press('End');
      await cdp.send('Input.imeSetComposition', {
        text: 'にほ',
        selectionStart: 2,
        selectionEnd: 2,
      });
      await page.keyboard.press('Enter');
      await wait(300);
      print(
        'title while composing',
        await focus(),
        await page.getByTestId('note-title').inputValue(),
      );
      await cdp.send('Input.insertText', { text: '日本' });
      await wait(300);
      print('title after', await focus(), await page.getByTestId('note-title').inputValue());
      // The palette and Find.
      await page.keyboard.press('Meta+KeyK');
      await wait(400);
      await cdp.send('Input.imeSetComposition', { text: '庭', selectionStart: 1, selectionEnd: 1 });
      await wait(500);
      await shot('ime-palette');
      await page.keyboard.press('Enter');
      await wait(400);
      print('palette after Return while composing', await focus());
      await cdp.send('Input.insertText', { text: '庭' });
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    });
    await step('spelling', async () => {
      await note('Spelling', 'I recieve teh parcel today and definately like it.');
      await wait(1500);
      await shot('spelling');
      const word = await body(page).getByText('recieve').boundingBox();
      await page.mouse.click(word!.x + 25, word!.y + word!.height / 2, { button: 'right' });
      await wait(700);
      await screen('spelling-menu');
      print('spell menu', await page.getByRole('menu').allInnerTexts());
      await page.keyboard.press('Escape');
      const field = page.getByTestId('note-title');
      await field.click({ button: 'right' });
      await wait(600);
      await screen('title-menu');
      print('title menu', await page.getByRole('menu').allInnerTexts());
      await page.keyboard.press('Escape');
    });
    await step('drop files', async () => {
      await note('Dropped');
      const dir = join(OUT, '..', 'drop');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'notes.txt'), 'Plain words');
      const drop = async (files: { name: string; type: string; data: string }[]) => {
        const dt = await page.evaluateHandle((list) => {
          const t = new DataTransfer();
          for (const f of list)
            t.items.add(
              new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, {
                type: f.type,
              }),
            );
          return t;
        }, files);
        const target = body(page);
        const b = (await target.boundingBox())!;
        const where = { clientX: b.x + 60, clientY: b.y + 8, dataTransfer: dt };
        await target.dispatchEvent('dragenter', where);
        await target.dispatchEvent('dragover', where);
        await wait(300);
        await shot(`dragging-${files[0]!.name}`);
        await target.dispatchEvent('drop', where);
        await wait(2000);
        await shot(`dropped-${files[0]!.name}`);
      };
      const b64 = (s: string) => Buffer.from(s).toString('base64');
      await drop([{ name: 'notes.txt', type: 'text/plain', data: b64('Plain words') }]);
      await drop([
        { name: 'a.pdf', type: 'application/pdf', data: b64('%PDF-1.4\n%%EOF') },
        { name: 'b.csv', type: 'text/csv', data: b64('a,b\n1,2') },
      ]);
      await drop([{ name: 'empty.txt', type: 'text/plain', data: '' }]);
      console.log(await markdown());
    });
    await step('print', async () => {
      await open('Every Block');
      await wait(1200);
      print(
        'print items',
        (await menus()).filter((l) => /print|pdf|export/i.test(l)),
      );
      const pdf = await app.evaluate(async () => {
        const w = (
          globalThis as never as { penmossDesktop: { mainWindow(): Electron.BrowserWindow } }
        ).penmossDesktop.mainWindow();
        return (await w.webContents.printToPDF({})).toString('base64');
      });
      writeFileSync(join(OUT, 'print.pdf'), Buffer.from(pdf, 'base64'));
      execFileSync('sips', [
        '-s',
        'format',
        'png',
        join(OUT, 'print.pdf'),
        '--out',
        join(OUT, 'print.png'),
      ]);
    });
    await step('timing', async () => {
      const tree = page.getByRole('tree', { name: 'Folders and notes' });
      for (const n of ['Garden Plan', 'Long Read', 'Shelf Notes', 'Diagram', 'Dune', 'Long Read'])
        await open(n);
      for (const n of ['Long Read', 'Shelf Notes', 'Diagram', 'Errands']) {
        const t = await page.evaluate(() => performance.now());
        await tree.getByRole('treeitem', { name: n, exact: true }).click();
        await page.waitForFunction(
          (name) =>
            [...document.querySelectorAll<HTMLTextAreaElement>('[data-testid=note-title]')].some(
              (e) => e.getClientRects().length && e.value === name,
            ),
          n,
          { polling: 'raf' },
        );
        print('TIME open', n, Math.round((await page.evaluate(() => performance.now())) - t));
      }
      await open('Long Read');
      await body(page).click();
      await page.evaluate(() => {
        const w = window as never as { __ev: number[] };
        w.__ev = [];
        new PerformanceObserver((l) => {
          for (const e of l.getEntries())
            if (e.name === 'keydown') w.__ev.push(Math.round(e.duration));
        }).observe({ type: 'event', durationThreshold: 16 } as never);
      });
      await page.keyboard.type('The quick brown fox jumps over the lazy dog', { delay: 40 });
      await wait(500);
      print('KEYDOWN', await page.evaluate(() => (window as never as { __ev: number[] }).__ev));
    });
  }

  if (PART === 'keys') {
    // Real key presses, through macOS and the menu bar, which Playwright's own go around.
    const osa = (script: string) => {
      try {
        return execFileSync(
          'osascript',
          ['-e', `tell application "System Events" to ${script}`],
          { encoding: 'utf8', timeout: 15000 },
        ).trim();
      } catch (e) {
        return `OSA FAILED ${String((e as Error).message).slice(0, 300)}`;
      }
    };
    const type = async (text: string) => {
      const r = osa(`keystroke "${text}"`);
      if (r) print(r);
      await wait(350);
    };
    const key = async (k: string, ...mods: string[]) => {
      const using = mods.length ? ` using {${mods.map((m) => `${m} down`).join(', ')}}` : '';
      const r = osa(k.length > 1 ? `key code ${k}${using}` : `keystroke "${k}"${using}`);
      if (r) print(k, mods, r);
      await wait(450);
    };
    const ESC = '53';
    const RETURN = '36';
    const front = () =>
      app.evaluate(({ BrowserWindow, app: a }) => {
        a.focus({ steal: true });
        const d = (
          globalThis as never as {
            penmossDesktop: { mainWindow(): Electron.BrowserWindow | null };
          }
        ).penmossDesktop;
        d.mainWindow()?.show();
        d.mainWindow()?.focus();
        return BrowserWindow.getFocusedWindow()?.getTitle() ?? 'none';
      });
    const title = () => page.getByTestId('note-title').filter({ visible: true }).first();
    const note = () => body(page).filter({ visible: true }).first();
    const text = async () => (await note().innerText()).slice(0, 160);
    const brief = async () => (await windows()).map((w) => [w.title, w.visible, w.focused]);
    await step('undo in the body', async () => {
      print('front', await front());
      await open('Nothing Here');
      await note().click();
      await type('body words');
      print('typed', await text());
      await key('z', 'command');
      print('⌘Z', await text());
      await key('z', 'command', 'shift');
      print('⇧⌘Z', await text());
    });
    await step('undo in the title', async () => {
      await title().click();
      await page.keyboard.press('End');
      await type(' extra');
      print('title', await title().inputValue());
      await key('z', 'command');
      print('⌘Z title', await title().inputValue(), 'body', await text(), await focus());
      await key('z', 'command', 'shift');
      print('⇧⌘Z title', await title().inputValue(), 'body', await text());
      print('menu Undo with the title focused', await choose('editor.undo'));
      await wait(400);
      print('→ title', await title().inputValue(), 'body', await text());
    });
    await step('undo in fields', async () => {
      const starts: [string, () => Promise<unknown>][] = [
        ['palette', () => key('k', 'command')],
        [
          'find',
          async () => {
            await note().click();
            await key('f', 'command');
          },
        ],
        [
          'settings',
          async () => {
            await go(page, '/settings/templates');
            await wait(400);
            await page.getByPlaceholder('Search Settings').first().click();
          },
        ],
      ];
      for (const [name, start] of starts) {
        await open('Nothing Here');
        await start();
        await type('hello');
        const value = () =>
          page.evaluate(
            () => (document.activeElement as HTMLInputElement | null)?.value ?? 'none',
          );
        const before = await value();
        await key('z', 'command');
        print(name, before, '→ ⌘Z →', await value());
        await key(ESC);
        await key(ESC);
      }
    });
    await step('keys in Quick Capture', async () => {
      await open('Garden Plan');
      await body(page).getByText('Every other day.').click();
      await type('MAIN');
      const has = async () => (await note().innerText()).includes('MAIN');
      const show = () =>
        app.evaluate(() =>
          (
            globalThis as never as { penmossDesktop: { showCapture(): void } }
          ).penmossDesktop.showCapture(),
        );
      await show();
      const cap = await capturePage(app);
      await wait(900);
      await type('captured');
      const value = () =>
        cap.evaluate(() => (document.activeElement as HTMLTextAreaElement).value);
      print('capture', await value(), 'main has MAIN', await has());
      await key('z', 'command');
      print('⌘Z in capture', await value(), 'main has MAIN', await has());
      await type('again');
      await key('b', 'command');
      print('⌘B in capture: main bold', (await note().innerHTML()).includes('<strong>'));
      await key('w', 'command');
      print('⌘W in capture', await brief(), 'main at', page.url());
      await shot('keys-after-capture-w');
      await key(ESC);
    });
    await step('windows by keys', async () => {
      await front();
      await open('Garden Plan');
      await key('o', 'command', 'option');
      await wait(1500);
      print('⌥⌘O', await brief());
      await key('w', 'command');
      await wait(900);
      print('⌘W in the note window', await brief(), 'main at', page.url());
      await key('t', 'command');
      await shot('keys-new-tab');
      await key('w', 'command');
      await wait(400);
      await shot('keys-new-tab-w');
      print('⌘W over New Tab', await focus(), page.url());
      await key(ESC);
      await key(',', 'command');
      await wait(500);
      print('⌘,', page.url());
      await key(ESC);
      print('Escape', page.url());
      await key('n', 'command', 'option');
      await wait(700);
      print('⌥⌘N', page.url(), await focus());
      await type('Made by keys');
      await key(RETURN);
      await type('and words');
      print(await title().inputValue(), await text());
      await key('=', 'command');
      await key('=', 'command');
      print('⌘=', await page.evaluate(() => [devicePixelRatio, innerWidth]));
    });
    await step('full screen keeps the size', async () => {
      const at = async () => (await windows()).find(isMain)!.bounds;
      await mainBounds(app, { x: 60, y: 80, width: 1000, height: 700 });
      await wait(600);
      print('before', await at());
      await key('f', 'command', 'control');
      await wait(3000);
      print('full', await at());
      await key('f', 'command', 'control');
      await wait(3000);
      print('after', await at());
      // And as a person drags it: AppleScript sets the size.
      print(
        osa(
          'tell (first process whose frontmost is true) to set size of window 1 to {1100, 720}',
        ),
      );
      await wait(600);
      print('resized', await at());
      await key('f', 'command', 'control');
      await wait(3000);
      await key('f', 'command', 'control');
      await wait(3000);
      print('after', await at());
    });
    await step('real spelling menu', async () => {
      await open('Nothing Here');
      await note().click();
      await type('I recieve teh parcel ');
      await wait(1200);
      await shot('keys-spelling');
      const word = await page.evaluate(() => {
        const p = [...document.querySelectorAll('.ProseMirror p')].find(
          (e) => e.textContent?.includes('recieve') && e.getClientRects().length,
        )!;
        const r = document.createRange();
        const t = p.firstChild!;
        const at = t.textContent!.indexOf('recieve');
        r.setStart(t, at);
        r.setEnd(t, at + 7);
        const b = r.getBoundingClientRect();
        return [b.x + b.width / 2, b.y + b.height / 2] as const;
      });
      const DOWN = '125';
      const rightClick = (x: number, y: number) =>
        Promise.race([page.mouse.click(x, y, { button: 'right' }), wait(1500)]);
      await rightClick(word[0], word[1]);
      await wait(900);
      await screen('spelling-menu');
      await key(DOWN);
      await key(RETURN);
      await wait(500);
      print('after the first suggestion', await text());
      await shot('keys-spelling-fixed');
      await key('z', 'command');
      print('⌘Z', await text());
      // A word spelled right: Insert Block, and no toolbar or selection left.
      await key('124');
      const parcel = await page.evaluate(() => {
        const p = [...document.querySelectorAll('.ProseMirror p')].find(
          (e) => e.textContent?.includes('parcel') && e.getClientRects().length,
        )!;
        const r = document.createRange();
        const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (let t = w.nextNode(); t; t = w.nextNode()) {
          const at = t.textContent!.indexOf('parcel');
          if (at < 0) continue;
          r.setStart(t, at);
          r.setEnd(t, at + 6);
          const b = r.getBoundingClientRect();
          return [b.x + b.width / 2, b.y + b.height / 2] as const;
        }
        return [0, 0] as const;
      });
      const before = Date.now();
      await rightClick(parcel[0], parcel[1]);
      await page.getByTestId('slash-menu').waitFor({ timeout: 3000 });
      print('Insert Block after', Date.now() - before, 'ms');
      await wait(400);
      await shot('keys-insert-block');
      print(
        'selected',
        await page.evaluate(() => getSelection()?.toString()),
        'toolbar',
        await page.getByTestId('selection-toolbar').count(),
      );
      // Again: the text's own menu.
      await rightClick(parcel[0], parcel[1]);
      await wait(900);
      await screen('second-right-click');
      await key(ESC);
      await title().dblclick();
      const t = (await title().boundingBox())!;
      await rightClick(t.x + 30, t.y + t.height / 2);
      await wait(900);
      await screen('title-menu');
      await key(ESC);
      // Several words selected.
      await note().click();
      await key('a', 'command');
      await rightClick(parcel[0], parcel[1]);
      await wait(900);
      await screen('selected-menu');
      await key(ESC);
    });
    await step('⌘W with a dialog open', async () => {
      await front();
      await open('Garden Plan');
      await key('k', 'command');
      await key('w', 'command');
      print('⌘W over the palette', await focus(), page.url(), await brief());
      await key('p', 'command');
      await key(',', 'command');
      await wait(500);
      print('⌘, over Quick Open', page.url(), 'dialogs', await page.getByRole('dialog').count());
      await shot('keys-settings-over-picker');
    });
  }
  await step('quit', async () => {
    const t = Date.now();
    await app.close();
    print('TIME quit', Date.now() - t);
  });
  await host.close();
});
