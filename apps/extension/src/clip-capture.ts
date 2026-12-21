/**
 * Active-tab DOM extraction, full-page screenshots, and right-click context menus (PEN-258 T5, A1912).
 *
 * The extension reads a page ONLY when the user explicitly clips it (Clip This Page, ⌥⇧S, or a
 * right-click menu item), using `activeTab` + `scripting`. Chrome full-page screenshots request
 * the optional `debugger` permission the first time Save Screenshot is ticked, run a single
 * `Page.captureScreenshot` beyond the viewport (≤1280 px wide, JPEG, cut at 16,384 px), and
 * detach immediately. Firefox uses `tabs.captureTab` for the full-page rectangle with a visible
 * viewport fallback if a page cannot be captured beyond the viewport.
 */
import { CLIP_LIMITS, type ClipReason } from '@penmoss/core/clip';
import { bestEffort } from '@penmoss/core/best-effort';

export type ContextMenuActionId =
  | 'penmoss.save-selection'
  | 'penmoss.add-selection-today'
  | 'penmoss.save-link'
  | 'penmoss.clip-linked-page'
  | 'penmoss.save-picture'
  | 'penmoss.clip-page';

export interface ContextMenuSpec {
  readonly id: ContextMenuActionId;
  readonly title: string;
  readonly contexts: readonly ('selection' | 'link' | 'image' | 'page')[];
}

export const CONTEXT_MENU_ITEMS: readonly ContextMenuSpec[] = [
  { id: 'penmoss.save-selection', title: 'Save Selection to Penmoss', contexts: ['selection'] },
  {
    id: 'penmoss.add-selection-today',
    title: 'Add Selection to Today’s Note',
    contexts: ['selection'],
  },
  { id: 'penmoss.save-link', title: 'Save Link to Penmoss', contexts: ['link'] },
  { id: 'penmoss.clip-linked-page', title: 'Clip Linked Page', contexts: ['link'] },
  { id: 'penmoss.save-picture', title: 'Save Picture to Penmoss', contexts: ['image'] },
  { id: 'penmoss.clip-page', title: 'Clip This Page', contexts: ['page'] },
];

interface TabSnapshot {
  readonly tabId: number;
  readonly url: string;
  readonly title: string;
  readonly html: string;
  readonly selection: string;
  readonly width: number;
  readonly height: number;
  readonly cut: boolean;
}

export interface PendingClipAction {
  readonly kind: ContextMenuActionId;
  readonly tabId?: number;
  readonly url: string;
  readonly title: string;
  readonly html?: string;
  readonly selection?: string;
  readonly linkUrl?: string;
  readonly srcUrl?: string;
  readonly width?: number;
  readonly height?: number;
  readonly cut?: boolean;
  readonly autoSave?: boolean;
}

export interface ClipBrowserApi {
  readonly scripting?: {
    executeScript<T>(injection: {
      readonly target: { readonly tabId: number };
      readonly func: () => T;
    }): Promise<readonly { readonly result?: T }[]>;
  };
  readonly tabs?: {
    query(queryInfo: {
      readonly active?: boolean;
      readonly currentWindow?: boolean;
      readonly lastFocusedWindow?: boolean;
    }): Promise<
      readonly { readonly id?: number; readonly url?: string; readonly title?: string }[]
    >;
    captureTab?(
      tabId: number,
      options: {
        readonly format?: 'jpeg' | 'png';
        readonly quality?: number;
        readonly rect?: {
          readonly x: number;
          readonly y: number;
          readonly width: number;
          readonly height: number;
        };
      },
    ): Promise<string>;
    captureVisibleTab?(
      windowId?: number,
      options?: { readonly format?: 'jpeg' | 'png'; readonly quality?: number },
    ): Promise<string>;
  };
  readonly permissions?: {
    contains(permissions: { readonly permissions: readonly string[] }): Promise<boolean>;
  };
  readonly debugger?: {
    attach(target: { readonly tabId: number }, requiredVersion: string): Promise<void>;
    detach(target: { readonly tabId: number }): Promise<void>;
    sendCommand<T = unknown>(
      target: { readonly tabId: number },
      method: string,
      commandParams?: Record<string, unknown>,
    ): Promise<T>;
  };
}

export function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Function injected into the active tab via `scripting.executeScript` (must remain self-contained). */
function extractRenderedTabDom(): {
  url: string;
  title: string;
  html: string;
  selection: string;
  width: number;
  height: number;
  cut: boolean;
} {
  const maxWidth = 1280;
  const maxHeight = 16_384;
  const maxBytes = 5 * 1024 * 1024;
  const docEl = document.documentElement;
  const rawHtml = docEl ? docEl.outerHTML : '';
  const html = rawHtml.length > maxBytes ? rawHtml.slice(0, maxBytes) : rawHtml;
  const rawW = Math.max(docEl?.scrollWidth ?? 0, window.innerWidth || 0, 1);
  const rawH = Math.max(docEl?.scrollHeight ?? 0, window.innerHeight || 0, 1);
  const selection = window.getSelection()?.toString()?.trim() ?? '';
  return {
    url: window.location.href,
    title: document.title || '',
    html,
    selection,
    width: Math.min(maxWidth, Math.ceil(rawW)),
    height: Math.min(maxHeight, Math.ceil(rawH)),
    cut: rawH > maxHeight,
  };
}

export type ReadTabAnswer =
  | { readonly ok: true; readonly snapshot: TabSnapshot }
  | { readonly ok: false; readonly reason: ClipReason };

/** Reads the rendered DOM, URL, title and selection from `tabId` on explicit user action. */
export async function readTabSnapshot(
  api: ClipBrowserApi,
  tabId: number,
  knownUrl?: string,
): Promise<ReadTabAnswer> {
  if (knownUrl && !isHttpUrl(knownUrl)) {
    return { ok: false, reason: 'scheme' };
  }
  if (!api.scripting) {
    return { ok: false, reason: 'network' };
  }
  try {
    const results = await api.scripting.executeScript({
      target: { tabId },
      func: extractRenderedTabDom,
    });
    const data = results[0]?.result;
    if (!data || !data.url) {
      return { ok: false, reason: 'network' };
    }
    if (!isHttpUrl(data.url)) {
      return { ok: false, reason: 'scheme' };
    }
    return {
      ok: true,
      snapshot: {
        tabId,
        url: data.url,
        title: data.title,
        html: data.html,
        selection: data.selection,
        width: data.width,
        height: data.height,
        cut: data.cut,
      },
    };
  } catch {
    return { ok: false, reason: knownUrl && !isHttpUrl(knownUrl) ? 'scheme' : 'network' };
  }
}

export type ScreenshotAnswer =
  | { readonly ok: true; readonly base64: string; readonly cut: boolean }
  | { readonly ok: false; readonly reason: 'screenshot'; readonly needsPermission?: boolean };

function stripDataUrlPrefix(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

/**
 * Takes a full-page JPEG screenshot of `tabId` (capped at `CLIP_LIMITS.screenshotWidth` ×
 * `CLIP_LIMITS.screenshotHeight`). Uses Chrome's optional `debugger` (`Page.captureScreenshot`
 * beyond viewport, detaching immediately) or Firefox's `tabs.captureTab` (with visible fallback).
 */
export async function captureFullPageScreenshot(
  api: ClipBrowserApi,
  options: {
    readonly tabId: number;
    readonly width?: number;
    readonly height?: number;
    readonly cut?: boolean;
  },
): Promise<ScreenshotAnswer> {
  const { tabId } = options;

  if (api.debugger) {
    if (api.permissions) {
      const granted = await api.permissions
        .contains({ permissions: ['debugger'] })
        .catch(() => false);
      if (!granted) {
        return { ok: false, reason: 'screenshot', needsPermission: true };
      }
    }
    const target = { tabId };
    let attached = false;
    try {
      await api.debugger.attach(target, '1.3');
      attached = true;
      const metrics = await api.debugger
        .sendCommand<{
          readonly cssContentSize?: { readonly width: number; readonly height: number };
          readonly contentSize?: { readonly width: number; readonly height: number };
        }>(target, 'Page.getLayoutMetrics')
        .catch(() => null);
      const rawSize = metrics?.cssContentSize ?? metrics?.contentSize;
      const fullW = Math.max(
        1,
        Math.ceil(rawSize?.width ?? options.width ?? CLIP_LIMITS.screenshotWidth),
      );
      const fullH = Math.max(1, Math.ceil(rawSize?.height ?? options.height ?? 900));
      const width = Math.min(CLIP_LIMITS.screenshotWidth, fullW);
      const height = Math.min(CLIP_LIMITS.screenshotHeight, fullH);
      const cut = fullH > CLIP_LIMITS.screenshotHeight;
      const shot = await api.debugger.sendCommand<{ readonly data?: string }>(
        target,
        'Page.captureScreenshot',
        {
          format: 'jpeg',
          quality: 82,
          clip: { x: 0, y: 0, width, height, scale: 1 },
          captureBeyondViewport: true,
        },
      );
      if (!shot?.data) return { ok: false, reason: 'screenshot' };
      return { ok: true, base64: shot.data, cut };
    } catch {
      return { ok: false, reason: 'screenshot' };
    } finally {
      if (attached) {
        await bestEffort(api.debugger.detach(target));
      }
    }
  }

  // Firefox path: `tabs.captureTab` with full page rectangle, falling back to visible viewport.
  if (api.tabs?.captureTab) {
    const width = Math.min(
      CLIP_LIMITS.screenshotWidth,
      Math.max(1, options.width ?? CLIP_LIMITS.screenshotWidth),
    );
    const height = Math.min(CLIP_LIMITS.screenshotHeight, Math.max(1, options.height ?? 900));
    const cut = options.cut === true || (options.height ?? 0) > CLIP_LIMITS.screenshotHeight;
    const captureTab = api.tabs.captureTab.bind(api.tabs);
    const dataUrl = await bestEffort(() =>
      captureTab(tabId, {
        format: 'jpeg',
        quality: 82,
        rect: { x: 0, y: 0, width, height },
      }),
    );
    if (dataUrl) return { ok: true, base64: stripDataUrlPrefix(dataUrl), cut };
  }

  if (api.tabs?.captureVisibleTab) {
    const captureVisibleTab = api.tabs.captureVisibleTab.bind(api.tabs);
    const dataUrl = await bestEffort(() =>
      captureVisibleTab(undefined, { format: 'jpeg', quality: 82 }),
    );
    if (dataUrl) return { ok: true, base64: stripDataUrlPrefix(dataUrl), cut: true };
  }

  return { ok: false, reason: 'screenshot' };
}
