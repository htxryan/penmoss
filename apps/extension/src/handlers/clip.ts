/**
 * Runtime message handlers and context-menu/command coordination for Web Clipper actions
 * (PEN-407 / T5).
 */
import { bestEffort } from '@penmoss/core/best-effort';
import type {
  ExtensionClipPageResponse,
  ExtensionClipPictureResponse,
  ExtensionMessageHandlers,
} from '@penmoss/host-api/extension-messages';
import type { BackendSelector } from '../backends/selector';
import type { BrowserApi, BrowserTabInfo, ContextMenuClickInfo } from '../browser-api';
import {
  captureFullPageScreenshot,
  CONTEXT_MENU_ITEMS,
  isHttpUrl,
  readTabSnapshot,
  type ContextMenuActionId,
  type PendingClipAction,
} from '../clip-capture';

type ClipMessageHandlers = Pick<
  ExtensionMessageHandlers,
  | 'penmoss:clip:takePending'
  | 'penmoss:clip:readActiveTab'
  | 'penmoss:clip:hasScreenshotPermission'
  | 'penmoss:clip:screenshot'
  | 'penmoss:clipLinkedPage'
  | 'penmoss:clipPicture'
>;

export interface ClipTestOverrides {
  getScreenshotBase64(): string | null;
  fetchLocalhostPage(url: string): Promise<ExtensionClipPageResponse | null>;
  fetchLocalhostPicture(url: string): Promise<ExtensionClipPictureResponse | null>;
}

export async function findTargetHttpTab(
  api: BrowserApi | undefined,
  preferredTabId?: number,
): Promise<{ readonly id: number; readonly url: string; readonly title: string } | null> {
  if (!api?.tabs?.query) return null;
  const activeTabs = await api.tabs
    .query({ active: true, lastFocusedWindow: true })
    .catch(() => []);
  const pickHttp = (list: readonly BrowserTabInfo[]) => {
    for (const tab of list) {
      if (tab.id !== undefined && tab.url && isHttpUrl(tab.url)) {
        return { id: tab.id, url: tab.url, title: tab.title ?? '' };
      }
    }
    return null;
  };
  if (preferredTabId !== undefined) {
    const all = await api.tabs.query({}).catch(() => []);
    const byId = all.find((t) => t.id === preferredTabId);
    if (byId?.id !== undefined) {
      return { id: byId.id, url: byId.url ?? '', title: byId.title ?? '' };
    }
  }
  const active = pickHttp(activeTabs);
  if (active) return active;
  const all = await api.tabs.query({}).catch(() => []);
  const fallback = pickHttp(all);
  if (fallback) return fallback;
  const firstActive = activeTabs[0];
  if (firstActive?.id !== undefined) {
    return { id: firstActive.id, url: firstActive.url ?? '', title: firstActive.title ?? '' };
  }
  return null;
}

async function openClipPopup(api: BrowserApi | undefined): Promise<void> {
  if (api?.action?.openPopup) {
    const openPopup = api.action.openPopup.bind(api.action);
    const opened = await bestEffort(async () => {
      await openPopup();
      return true;
    });
    if (opened) return;
  }
  if (api?.tabs?.create && api.runtime?.getURL) {
    await api.tabs.create({ url: api.runtime.getURL('popup.html?clip=1') }).catch(() => null);
  }
}

export async function buildContextMenuPending(
  api: BrowserApi | undefined,
  info: ContextMenuClickInfo,
  tab?: BrowserTabInfo,
): Promise<PendingClipAction | null> {
  const id = String(info.menuItemId) as ContextMenuActionId;
  const valid = CONTEXT_MENU_ITEMS.some((item) => item.id === id);
  if (!valid) return null;
  const pageUrl = info.pageUrl ?? tab?.url ?? '';
  const title = tab?.title ?? '';

  if (id === 'penmoss.save-selection' || id === 'penmoss.add-selection-today') {
    const given = info.selectionText?.trim() ?? '';
    // The menu gives the text on one line, and Firefox only its start: the page has it whole. Text
    // picked in a frame or a field isn't the page's own selection, so the menu's is kept.
    const read = tab?.id !== undefined && api ? await readTabSnapshot(api, tab.id, pageUrl) : null;
    const whole = read?.ok ? read.snapshot.selection : '';
    const flat = (text: string) => text.replace(/\s+/g, '');
    return {
      kind: id,
      ...(tab?.id !== undefined ? { tabId: tab.id } : {}),
      url: pageUrl,
      title,
      selection: given && flat(whole).startsWith(flat(given)) ? whole : given,
      autoSave: true,
    };
  }
  if (id === 'penmoss.save-link') {
    return {
      kind: id,
      ...(tab?.id !== undefined ? { tabId: tab.id } : {}),
      url: info.linkUrl ?? pageUrl,
      linkUrl: info.linkUrl ?? pageUrl,
      title: title || (info.linkUrl ?? pageUrl),
      autoSave: true,
    };
  }
  if (id === 'penmoss.clip-linked-page') {
    return {
      kind: id,
      ...(tab?.id !== undefined ? { tabId: tab.id } : {}),
      url: info.linkUrl ?? pageUrl,
      linkUrl: info.linkUrl ?? pageUrl,
      title: info.linkUrl ?? title,
      autoSave: false,
    };
  }
  if (id === 'penmoss.save-picture') {
    return {
      kind: id,
      ...(tab?.id !== undefined ? { tabId: tab.id } : {}),
      url: pageUrl || (info.srcUrl ?? ''),
      ...(info.srcUrl ? { srcUrl: info.srcUrl } : {}),
      title,
      autoSave: true,
    };
  }
  if (tab?.id !== undefined && api) {
    const read = await readTabSnapshot(api, tab.id, pageUrl);
    if (read.ok) {
      return {
        kind: 'penmoss.clip-page',
        tabId: read.snapshot.tabId,
        url: read.snapshot.url,
        title: read.snapshot.title,
        html: read.snapshot.html,
        selection: read.snapshot.selection,
        width: read.snapshot.width,
        height: read.snapshot.height,
        cut: read.snapshot.cut,
        autoSave: false,
      };
    }
  }
  return {
    kind: 'penmoss.clip-page',
    ...(tab?.id !== undefined ? { tabId: tab.id } : {}),
    url: pageUrl,
    title,
    autoSave: false,
  };
}

export function registerContextMenus(browserApi: BrowserApi | undefined): void {
  if (!browserApi?.contextMenus) return;
  let ran = false;
  const createAll = () => {
    if (ran) return;
    ran = true;
    for (const item of CONTEXT_MENU_ITEMS) {
      browserApi.contextMenus!.create({
        id: item.id,
        title: item.title,
        contexts: [...item.contexts],
      });
    }
  };
  const maybePromise = browserApi.contextMenus.removeAll(createAll);
  if (maybePromise && typeof maybePromise.then === 'function') {
    void bestEffort(maybePromise.then(createAll));
  }
}

export interface ClipController {
  readonly handlers: ClipMessageHandlers;
  setPending(action: PendingClipAction | null): void;
  handleContextMenuClick(info: ContextMenuClickInfo, tab?: BrowserTabInfo): Promise<void>;
  handleClipPageCommand(): Promise<void>;
}

export function createClipController(opts: {
  readonly api: BrowserApi | undefined;
  readonly selector: BackendSelector;
  readonly overrides?: ClipTestOverrides | null;
}): ClipController {
  const { api, selector, overrides } = opts;
  let pendingClipAction: PendingClipAction | null = null;

  const handlers: ClipMessageHandlers = {
    'penmoss:clip:takePending': () => {
      const next = pendingClipAction;
      pendingClipAction = null;
      return next;
    },
    'penmoss:clip:readActiveTab': async (req) => {
      const preferredTabId = typeof req.tabId === 'number' ? req.tabId : undefined;
      const tab = await findTargetHttpTab(api, preferredTabId);
      if (!tab) return { ok: false, reason: 'scheme' };
      if (!api) return { ok: false, reason: 'network' };
      return readTabSnapshot(api, tab.id, tab.url);
    },
    'penmoss:clip:hasScreenshotPermission': async () => {
      if (overrides?.getScreenshotBase64()) return { granted: true };
      if (!api?.permissions) return { granted: true };
      const granted = await api.permissions
        .contains({ permissions: ['debugger'] })
        .catch(() => false);
      return { granted };
    },
    'penmoss:clip:screenshot': async (req) => {
      const testShot = overrides?.getScreenshotBase64();
      if (testShot) return { ok: true, base64: testShot, cut: false };
      const tabId = typeof req.tabId === 'number' ? req.tabId : undefined;
      const resolvedTab = tabId !== undefined ? { id: tabId } : await findTargetHttpTab(api);
      if (!resolvedTab || !api) return { ok: false, reason: 'screenshot' };
      return captureFullPageScreenshot(api, {
        tabId: resolvedTab.id,
        ...(typeof req.width === 'number' ? { width: req.width } : {}),
        ...(typeof req.height === 'number' ? { height: req.height } : {}),
        ...(typeof req.cut === 'boolean' ? { cut: req.cut } : {}),
      });
    },
    'penmoss:clipLinkedPage': async (req) => {
      const url = typeof req.url === 'string' ? req.url : '';
      if (!url || !isHttpUrl(url)) return { ok: false, reason: 'scheme' };
      const local = overrides ? await overrides.fetchLocalhostPage(url) : null;
      if (local) return local;
      return selector.clipLinkedPage(url);
    },
    'penmoss:clipPicture': async (req) => {
      const url = typeof req.url === 'string' ? req.url : '';
      if (!url) return { ok: false, reason: 'scheme' };
      const local = overrides ? await overrides.fetchLocalhostPicture(url) : null;
      if (local) return local;
      return selector.clipPicture(url);
    },
  };

  return {
    handlers,
    setPending(action) {
      pendingClipAction = action;
    },
    async handleContextMenuClick(info, tab) {
      const action = await buildContextMenuPending(api, info, tab);
      if (!action) return;
      pendingClipAction = action;
      await openClipPopup(api);
    },
    async handleClipPageCommand() {
      const tab = await findTargetHttpTab(api);
      if (tab && api) {
        const read = await readTabSnapshot(api, tab.id, tab.url);
        pendingClipAction = read.ok
          ? {
              kind: 'penmoss.clip-page',
              tabId: read.snapshot.tabId,
              url: read.snapshot.url,
              title: read.snapshot.title,
              html: read.snapshot.html,
              selection: read.snapshot.selection,
              width: read.snapshot.width,
              height: read.snapshot.height,
              cut: read.snapshot.cut,
              autoSave: false,
            }
          : { kind: 'penmoss.clip-page', tabId: tab.id, url: tab.url, title: tab.title };
      }
      await openClipPopup(api);
    },
  };
}
