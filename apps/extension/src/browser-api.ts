/**
 * Minimal MV3 browser extension API types and in-memory storage fallback shared across the
 * background worker, handlers, and tests (PEN-407 / T5).
 */
import type { ClipBrowserApi } from './clip-capture';
import type { NativePort } from './native-backend';
import type { ExtensionIdentityApi, ExtensionStorageArea } from './relay-backend';

export interface ExtensionGlobal {
  readonly chrome?: BrowserApi;
  readonly browser?: BrowserApi;
}

export interface ContextMenuClickInfo {
  readonly menuItemId: string | number;
  readonly selectionText?: string;
  readonly linkUrl?: string;
  readonly srcUrl?: string;
  readonly pageUrl?: string;
}

export interface BrowserTabInfo {
  readonly id?: number;
  readonly url?: string;
  readonly title?: string;
}

export interface BrowserApi extends ClipBrowserApi {
  readonly runtime?: {
    readonly id?: string;
    getManifest(): { readonly version?: string };
    getURL?(path: string): string;
    connectNative?(hostName: string): NativePort;
    onInstalled?: { addListener(listener: () => void): void };
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: unknown,
          sendResponse: (response: unknown) => void,
        ) => boolean | void,
      ): void;
    };
  };
  readonly storage?: {
    readonly local: ExtensionStorageArea;
  };
  readonly identity?: ExtensionIdentityApi;
  readonly action?: {
    openPopup?(): Promise<void>;
  };
  readonly contextMenus?: {
    removeAll(callback?: () => void): Promise<void> | void;
    create(props: {
      readonly id: string;
      readonly title: string;
      readonly contexts: readonly string[];
    }): void;
    onClicked: {
      addListener(listener: (info: ContextMenuClickInfo, tab?: BrowserTabInfo) => void): void;
    };
  };
  readonly tabs?: ClipBrowserApi['tabs'] & {
    create?(createProperties: { readonly url: string }): Promise<{ readonly id?: number }>;
  };
  readonly commands?: {
    onCommand: {
      addListener(listener: (command: string, tab?: { readonly windowId?: number }) => void): void;
    };
  };
  readonly sidePanel?: {
    open(options: { readonly windowId: number }): Promise<void>;
  };
  readonly sidebarAction?: {
    open(): Promise<void>;
  };
  readonly windows?: {
    getCurrent(): Promise<{ readonly id?: number }>;
  };
}

/** In-memory `storage.local` fallback when running outside a full browser extension host. */
export function createMemoryStorage(): ExtensionStorageArea {
  const map = new Map<string, unknown>();
  return {
    get: (keys) => {
      const list: readonly string[] = typeof keys === 'string' ? [keys] : keys;
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (map.has(k)) out[k] = map.get(k);
      }
      return Promise.resolve(out);
    },
    set: (items) => {
      for (const [k, v] of Object.entries(items)) map.set(k, v);
      return Promise.resolve();
    },
    remove: (keys) => {
      const list: readonly string[] = typeof keys === 'string' ? [keys] : keys;
      for (const k of list) map.delete(k);
      return Promise.resolve();
    },
  };
}
