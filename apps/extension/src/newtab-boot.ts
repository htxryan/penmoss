/**
 * Synchronous early-boot script for `newtab.html` (PEN-261 T6, A1913).
 *
 * Runs in `<head>` before first paint so that when **Journal as New Tab** is off (the default),
 * the tab hands over immediately to the browser's native new tab page with zero visible flash.
 * Because `prefs.ts` mirrors `penmoss.ext.journalNewTab` synchronously to `localStorage`, no async
 * storage wait is needed before deciding whether to reveal or redirect.
 */
(() => {
  const KEY = 'penmoss.ext.journalNewTab';
  let enabled: boolean;
  try {
    enabled = globalThis.localStorage?.getItem(KEY) === 'true';
  } catch {
    enabled = false;
  }

  if (enabled) {
    document.documentElement.dataset['newtabReady'] = '1';
    return;
  }

  document.documentElement.style.visibility = 'hidden';

  const g = globalThis as unknown as {
    browser?: {
      tabs?: {
        getCurrent?(): Promise<{ readonly id?: number } | undefined>;
        update?(tabId: number | undefined, props: { url: string }): Promise<unknown>;
      };
    };
    chrome?: {
      tabs?: {
        getCurrent?(cb: (tab?: { readonly id?: number }) => void): void;
        update?(tabId: number | undefined, props: { url: string }): Promise<unknown>;
      };
    };
  };

  if (g.browser?.tabs?.update) {
    // Firefox blocks navigating extensions to privileged `about:newtab`; hand over cleanly.
    const update = g.browser.tabs.update.bind(g.browser.tabs);
    if (g.browser.tabs.getCurrent) {
      void g.browser.tabs
        .getCurrent()
        .then((tab) => update(tab?.id, { url: 'about:blank' }))
        .catch(() => undefined);
    } else {
      void update(undefined, { url: 'about:blank' }).catch(() => undefined);
    }
    return;
  }
  if (g.chrome?.tabs?.update) {
    const update = g.chrome.tabs.update.bind(g.chrome.tabs);
    if (g.chrome.tabs.getCurrent) {
      g.chrome.tabs.getCurrent((tab) => {
        void update(tab?.id, { url: 'chrome://new-tab-page' }).catch(() => undefined);
      });
    } else {
      void update(undefined, { url: 'chrome://new-tab-page' }).catch(() => undefined);
    }
  }
})();
