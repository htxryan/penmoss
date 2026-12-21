import { expect, type ElectronApplication, type JSHandle, type Page } from '@playwright/test';
import {
  NO_DRAG_CONTROLS,
  NO_DRAG_SURFACES,
  PICTURES,
  TITLE_BAR_ROWS,
  UNDER_ROWS,
} from '@penmoss/host-api/no-drag';
import { TITLE_BAR_ROW, TRAFFIC_LIGHTS } from '../../src/mac-window';
import { launch, type Launched, mainBounds } from './support';

export const mac = process.platform === 'darwin';
export const WINDOW = /^app:\/\/penmoss\/window\/notes\/[0-9A-HJKMNP-TV-Z]{26}$/;
export const runId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const opened: Launched[] = [];

export async function closeOpened(): Promise<void> {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
}

export async function start(options: Parameters<typeof launch>[0] = {}): Promise<Launched> {
  const launched = await launch({ macWindow: true, ...options });
  opened.push(launched);
  await mainBounds(launched.app, { x: 0, y: 0, width: 1100, height: 760 });
  return launched;
}

export async function quit(launched: Launched): Promise<void> {
  const index = opened.indexOf(launched);
  if (index >= 0) opened.splice(index, 1);
  await launched.app.close();
}

/** The main process's test hooks (main.ts). */
export interface Hooks {
  penmossDesktop: {
    mainWindow(): Electron.BrowserWindow | null;
    noteWindows(): Electron.BrowserWindow[];
    captureWindow(): Electron.BrowserWindow | null;
    titleBarOf(window: Electron.BrowserWindow): 'compact' | 'native' | null;
    holdingInput(): boolean;
  };
}

export type Which = 'main' | number;

/** The main window or a note window, in the main process. */
export const windowOf = (
  app: ElectronApplication,
  which: Which,
): Promise<JSHandle<Electron.BrowserWindow>> =>
  app.evaluateHandle((_electron, target) => {
    const hooks = (globalThis as unknown as Hooks).penmossDesktop;
    return target === 'main' ? hooks.mainWindow()! : hooks.noteWindows()[target]!;
  }, which);

export const onTop = async (app: ElectronApplication, which: Which) =>
  (await windowOf(app, which)).evaluate((window) => window.isAlwaysOnTop());

export const titleBarOf = async (app: ElectronApplication, which: Which) =>
  (await windowOf(app, which)).evaluate((window) =>
    (globalThis as unknown as Hooks).penmossDesktop.titleBarOf(window),
  );

export const boundsOf = async (app: ElectronApplication, which: Which) =>
  (await windowOf(app, which)).evaluate((window) => window.getBounds());

/** A window event, as macOS sends it (xvfb has no window manager): `focus`, full screen. */
export const emit = async (app: ElectronApplication, which: Which, event: string) =>
  (await windowOf(app, which)).evaluate((window, name) => void window.emit(name), event);

/** Brings a window to the front as macOS does. */
export const focus = (app: ElectronApplication, which: Which) => emit(app, which, 'focus');

/** Chooses a menu item, as a click on it would. */
export const chooseMenu = (app: ElectronApplication, id: string) =>
  app.evaluate(({ Menu }, itemId) => {
    (Menu.getApplicationMenu()?.getMenuItemById(itemId) as unknown as { click(): void }).click();
  }, id);

/** View → Keep on top's tick in the menu bar now. */
export const ticked = (app: ElectronApplication) =>
  app.evaluate(
    ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('window.keepOnTop')?.checked,
  );

export async function openNoteWindow(app: ElectronApplication, title: string): Promise<Page> {
  const [window] = await Promise.all([
    app.waitForEvent('window'),
    chooseMenu(app, 'note.openInNewWindow'),
  ]);
  await expect(window).toHaveURL(WINDOW);
  await expect(window.getByTestId('note-title')).toHaveValue(title);
  await expect(window.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  return window;
}

/** Runs a command from the palette, as a person would. */
export async function fromPalette(page: Page, query: string, title: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill(query);
  await expect(palette.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

export function overLights(page: Page): Promise<string[]> {
  return page.evaluate(
    ([lights, margin]) => {
      const area = {
        left: lights.x - margin,
        top: lights.y - margin,
        right: lights.x + lights.width + margin,
        bottom: lights.y + lights.height + margin,
      };
      const shown = document.querySelectorAll<HTMLElement>(
        'button, a[href], input, textarea, select, [role="button"], [contenteditable="true"], .brand, .crumbs li, [role="tab"], .app-bar-title, .doc-title, h1, h2',
      );
      const over: string[] = [];
      for (const element of shown) {
        const style = getComputedStyle(element);
        if (style.visibility === 'hidden') continue;
        // What shows of it: clipped by every box that scrolls or hides its overflow.
        const rect = element.getBoundingClientRect();
        const box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        for (let up = element.parentElement; up; up = up.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(up);
          if (overflowX === 'visible' && overflowY === 'visible') continue;
          const clip = up.getBoundingClientRect();
          box.left = Math.max(box.left, clip.left);
          box.top = Math.max(box.top, clip.top);
          box.right = Math.min(box.right, clip.right);
          box.bottom = Math.min(box.bottom, clip.bottom);
        }
        const width = box.right - box.left;
        const height = box.bottom - box.top;
        if (width <= 0 || height <= 0) continue;
        if (element.closest('[inert], [hidden], .sr-only')) continue;
        const hits =
          box.left < area.right &&
          box.right > area.left &&
          box.top < area.bottom &&
          box.bottom > area.top;
        if (hits) {
          const name =
            element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 30) ?? '';
          over.push(
            `${element.tagName.toLowerCase()}.${element.className} "${name}" at ${Math.round(box.left)},${Math.round(box.top)} ${Math.round(width)}×${Math.round(height)}`,
          );
        }
      }
      return over;
    },
    [TRAFFIC_LIGHTS, 4] as const,
  );
}

export const region = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-app-region'));

export const draggable = (page: Page, top: boolean) =>
  page.evaluate(
    ([controls, surfaces, under, rows, row, onlyTop]) => {
      const found: string[] = [];
      const surface = surfaces.join(', ');
      const titleRow = rows.join(', ');
      for (const element of document.querySelectorAll<HTMLElement>(
        [...controls, ...surfaces].join(', '),
      )) {
        if (element.closest('[inert], [hidden]')) continue;
        // A row is meant to drag, though it may be a toolbar too (the graph's bar).
        if (element.matches(titleRow)) continue;
        // A note's own controls scroll under its top bar and set no region (A1123); the
        // hit-test below checks nothing in a row takes a click.
        if (!element.matches(surface) && element.closest(under.join(', '))) continue;
        if (getComputedStyle(element).visibility === 'hidden') continue;
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        if (onlyTop && box.top >= row) continue;
        const region = getComputedStyle(element).getPropertyValue('-webkit-app-region');
        if (region === 'no-drag') continue;
        const name = element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '';
        found.push(`${element.tagName.toLowerCase()}.${element.className} "${name.slice(0, 30)}"`);
      }
      return found;
    },
    [NO_DRAG_CONTROLS, NO_DRAG_SURFACES, UNDER_ROWS, TITLE_BAR_ROWS, TITLE_BAR_ROW, top] as const,
  );

export const regionAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([px, py]) => {
      let won = 'none';
      for (const element of document.querySelectorAll<HTMLElement>('body *')) {
        const style = getComputedStyle(element);
        const value = style.getPropertyValue('-webkit-app-region');
        if (value !== 'drag' && value !== 'no-drag') continue;
        if (style.visibility !== 'visible') continue;
        const box = element.getBoundingClientRect();
        if (px >= box.left && px < box.right && py >= box.top && py < box.bottom) won = value;
      }
      return won;
    },
    [x, y] as const,
  );

/** What the list-free check leaves in the page between its steps. */
interface RegionCheck {
  rows: Element[];
  candidates: Element[];
}
interface Probe {
  /** The drag region the point is in, and what is up the chain from the element hit there. */
  samples: { row: number; chain: number[] }[];
  /** Whether each candidate takes a click on its own looks: cursor, tab stop, React handler. */
  takes: boolean[];
}
const CLICKS = new Set(['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']);

/**
 * What takes a click in a drag region without being sure to be `no-drag` (A723), found without
 * `no-drag.ts`'s lists, so a control left out of them fails too. Every element whose computed
 * `-webkit-app-region` is `drag` (and whose parent's is not) is a drag region; every point of it 4 px apart is hit-tested,
 * and the first element up from what is hit (stopping at the region) that takes a click counts:
 * a pointer or text cursor, a tab stop, a React handler (React listens at the root, so its
 * handlers are read from the element's props) or a DOM click listener (CDP's
 * `DOMDebugger.getEventListeners`). That element must be `no-drag`, itself or from the nearest
 * ancestor that sets a region, and that region must be nested in the drag region or come after
 * it in the DOM: Electron applies later regions over earlier ones, so a `no-drag` before the
 * row is only safe if regions are collected in paint order, which nothing here relies on.
 */
async function clicksThatDrag(page: Page): Promise<string[]> {
  const probe = await page.evaluate((step): Probe => {
    const regionOf = (element: Element) =>
      getComputedStyle(element).getPropertyValue('-webkit-app-region');
    // A region is inherited: a drag region is the outermost element of a run that drags.
    const rows = [...document.querySelectorAll('body *')].filter((element) => {
      const box = element.getBoundingClientRect();
      const parent = element.parentElement;
      return (
        regionOf(element) === 'drag' &&
        !(parent && regionOf(parent) === 'drag') &&
        box.width > 0 &&
        box.height > 0
      );
    });
    const candidates: Element[] = [];
    const index = new Map<Element, number>();
    const add = (element: Element) => {
      if (!index.has(element)) {
        index.set(element, candidates.length);
        candidates.push(element);
      }
      return index.get(element)!;
    };
    const seen = new Set<string>();
    const samples: Probe['samples'] = [];
    rows.forEach((row, at) => {
      const box = row.getBoundingClientRect();
      const [left, top] = [Math.max(box.left, 0) + 1, Math.max(box.top, 0) + 1];
      const [right, bottom] = [Math.min(box.right, innerWidth), Math.min(box.bottom, innerHeight)];
      for (let y = top; y < bottom; y += step) {
        for (let x = left; x < right; x += step) {
          const chain: number[] = [];
          for (let up = document.elementFromPoint(x, y); up; up = up.parentElement) {
            if (up === document.body || up.id === 'root') break;
            chain.push(add(up));
            if (up === row) break;
          }
          const key = `${at}:${chain.join(',')}`;
          if (chain.length > 0 && !seen.has(key)) {
            seen.add(key);
            samples.push({ row: at, chain });
          }
        }
      }
    });
    (window as unknown as { penmossRegionCheck: RegionCheck }).penmossRegionCheck = {
      rows,
      candidates,
    };
    const handlers = ['onClick', 'onDoubleClick', 'onMouseDown', 'onMouseUp', 'onPointerDown'];
    const takes = candidates.map((element) => {
      const { cursor } = getComputedStyle(element);
      const key = Object.keys(element).find((name) => name.startsWith('__reactProps$'));
      const props = key ? (element as unknown as Record<string, Record<string, unknown>>)[key] : {};
      return (
        cursor === 'pointer' ||
        cursor === 'text' ||
        (element as HTMLElement).tabIndex >= 0 ||
        handlers.some((name) => typeof props?.[name] === 'function')
      );
    });
    return { samples, takes };
  }, 4);

  // DOM listeners, for what its looks did not already say takes a click.
  const asked = new Set<number>();
  for (const { chain } of probe.samples) {
    for (const at of chain) {
      if (probe.takes[at]) break;
      asked.add(at);
    }
  }
  const cdp = await page.context().newCDPSession(page);
  for (const at of asked) {
    const { result } = await cdp.send('Runtime.evaluate', {
      expression: `window.penmossRegionCheck.candidates[${at}]`,
    });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', {
      objectId: result.objectId!,
      depth: 0,
    });
    if (listeners.some((listener) => CLICKS.has(listener.type))) probe.takes[at] = true;
  }
  await cdp.detach();

  return page.evaluate(({ samples, takes }) => {
    const { rows, candidates } = (window as unknown as { penmossRegionCheck: RegionCheck })
      .penmossRegionCheck;
    const regionOf = (element: Element) =>
      getComputedStyle(element).getPropertyValue('-webkit-app-region');
    const name = (element: Element) =>
      `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''} "${(element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '').slice(0, 30)}"`;
    const found = new Set<string>();
    for (const { row: at, chain } of samples) {
      const first = chain.find((index) => takes[index]);
      if (first === undefined) continue;
      const row = rows[at]!;
      const element = candidates[first]!;
      let source: Element | null = element;
      while (source && !['drag', 'no-drag'].includes(regionOf(source))) {
        source = source.parentElement;
      }
      const why =
        !source || regionOf(source) !== 'no-drag'
          ? 'drags'
          : row.contains(source) ||
              (row.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
            ? null
            : `its no-drag (${name(source)}) comes before the row in the DOM`;
      if (why) found.add(`${name(element)} in ${name(row)}: ${why}`);
    }
    return [...found];
  }, probe);
}

/**
 * Waits for the page's CSS transitions to end. The hit-test reads where things are drawn, so it
 * must not run mid-slide: at 700 px and below the sidebar is a drawer, and the narrow window's
 * check once caught it sliding away over the app bar (PEN-112).
 */
async function transitionsEnded(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((animation) => animation instanceof CSSTransition)
            .filter((animation) => animation.playState === 'running').length,
      ),
    )
    .toBe(0);
}

/** Nothing that clicks drags: at the top of the window, and in the rows anywhere. */
export async function clicksEverywhere(
  page: Page,
  where: string,
  { stopped = [] }: { stopped?: readonly string[] } = {},
): Promise<void> {
  await transitionsEnded(page);
  expect(await draggable(page, true), where).toEqual([]);
  expect(await clicksThatDrag(page), where).toEqual([]);
  // The rows themselves drag, but for those a surface before them in the DOM is open over, and
  // those drawn in a picture of the app (a Settings preview, PICTURES).
  const rows = await page.evaluate(
    ([selectors, except, pictures]) =>
      [...document.querySelectorAll<HTMLElement>(selectors.join(', '))]
        .filter((row) => row.getBoundingClientRect().height > 0)
        .map((row) => [
          except.some((selector) => row.matches(selector)) ||
            row.closest(pictures.join(', ')) !== null,
          getComputedStyle(row).getPropertyValue('-webkit-app-region'),
        ]),
    [TITLE_BAR_ROWS, stopped, PICTURES] as const,
  );
  for (const [still, region] of rows) {
    expect(region, where).toBe(still ? 'no-drag' : 'drag');
  }
}

export const scrollAround = (page: Page, selector: string, by: number) =>
  page
    .locator(selector)
    .first()
    .evaluate((element, distance) => {
      for (let up: Element | null = element; up; up = up.parentElement) {
        const { overflowY } = getComputedStyle(up);
        if ((overflowY === 'auto' || overflowY === 'scroll') && up.scrollHeight > up.clientHeight) {
          up.scrollTop += distance;
          return up.scrollTop;
        }
      }
      const root = document.scrollingElement!;
      root.scrollTop += distance;
      return root.scrollTop;
    }, by);

export const compactNow = (page: Page) =>
  page.evaluate(() => document.documentElement.dataset['titlebar'] ?? null);

export async function shownWindows(app: ElectronApplication, count: number): Promise<Page[]> {
  const find = () =>
    app
      .windows()
      .filter((view) => !view.isClosed() && !view.url().endsWith('/capture'))
      .filter((view) => view.url().startsWith('app://penmoss/'));
  await expect.poll(() => find().length, { timeout: 20_000 }).toBe(count);
  return find();
}

export const answerDialog = (app: ElectronApplication, answer: 0 | 1) =>
  app.evaluate(({ dialog }, button) => {
    const asked = ((globalThis as { asked?: string[] }).asked ??= []);
    dialog.showMessageBox = ((_window: unknown, options: Electron.MessageBoxOptions) => {
      asked.push(options.message);
      return Promise.resolve({ response: button, checkboxChecked: false });
    }) as typeof dialog.showMessageBox;
  }, answer);

export const askedSoFar = (app: ElectronApplication) =>
  app.evaluate(() => [...((globalThis as { asked?: string[] }).asked ?? [])]);

export async function openView(app: ElectronApplication, page: Page): Promise<void> {
  const panel = page.getByTestId('history-panel');
  // A reopened window may bring its tab's panel back open (A1497): the command would close it.
  if (!(await panel.isVisible())) await chooseMenu(app, 'note.history');
  await expect(panel).toBeVisible();
  const version = panel.getByRole('list', { name: 'Versions' }).locator('.history-entry').first();
  await expect(version).toBeVisible({ timeout: 40_000 });
  await version.click();
  await panel.getByRole('button', { name: 'View This Version' }).click();
  await expect(page.getByTestId('history-view')).toBeVisible();
  // The newest version is the note as it is now, so Diff (the default, A1597) may show no sides,
  // only "No changes from now": what this test needs is the view's head.
  await expect(page.locator('.history-view-head')).toBeVisible();
  await expect(
    page.getByTestId('history-view-left').or(page.getByTestId('history-view-no-changes')),
  ).toBeVisible();
}

export const stallSaves = (app: ElectronApplication, which: Which, stalled: boolean) =>
  windowOf(app, which).then((handle) =>
    handle.evaluate((target, on) => {
      const contents = target.webContents as Electron.WebContents & {
        realSend?: typeof target.webContents.send;
      };
      contents.realSend ??= contents.send.bind(contents);
      contents.send = on
        ? (channel: string, ...args: unknown[]) => {
            if (channel !== 'penmoss:save') contents.realSend!(channel, ...args);
          }
        : contents.realSend;
    }, stalled),
  );
