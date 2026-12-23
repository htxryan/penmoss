/**
 * Extension MV3 background worker / script (PEN-254 T1, PEN-255 T2, PEN-256 T3, PEN-407 / T5).
 *
 * Thin composition root wiring:
 * - Backend adapters (`NativeBackgroundBackend`, `RelayBackgroundBackend`) under `BackendSelector`,
 * - Typed runtime message handlers (`createBackendHandlers`, `createClipController`) dispatched
 *   through `@penmoss/host-api/extension-messages`,
 * - Context menus, keyboard commands, and periodic Mac native-host probing.
 */
import { EXTENSION_BROADCAST_CHANNEL, postTabBroadcast } from '@penmoss/host-api/broadcast';
import {
  dispatchExtensionMessage,
  type ExtensionMessageHandlers,
} from '@penmoss/host-api/extension-messages';
import { NativeBackgroundBackend, PROBE_INTERVAL_MS } from './backends/native';
import { RelayBackgroundBackend } from './backends/relay';
import { BackendSelector } from './backends/selector';
import { createMemoryStorage, type BrowserApi, type ExtensionGlobal } from './browser-api';
import { createBackendHandlers, openSidePanel } from './handlers/backend';
import { createClipController, registerContextMenus } from './handlers/clip';
import type { ExtensionStorageArea } from './relay-backend';
import { createTestHooks, type BackgroundTestHooks } from './test-hooks';

function defaultBroadcastBackendChanged(): void {
  postTabBroadcast(EXTENSION_BROADCAST_CHANNEL, { kind: 'backend' });
  postTabBroadcast(EXTENSION_BROADCAST_CHANNEL, { kind: 'list' });
}

export interface BackgroundControllerOptions {
  readonly api?: BrowserApi;
  readonly version?: string;
  readonly storage?: ExtensionStorageArea;
  readonly fetch?: typeof fetch;
  readonly broadcastBackendChanged?: () => void;
  readonly testHooks?: BackgroundTestHooks | null;
}

export interface BackgroundController {
  readonly selector: BackendSelector;
  readonly native: NativeBackgroundBackend;
  readonly relay: RelayBackgroundBackend;
  readonly handlers: ExtensionMessageHandlers;
  handleMessage(message: unknown): Promise<unknown>;
  handleContextMenuClick: ReturnType<typeof createClipController>['handleContextMenuClick'];
  handleCommand(command: string, windowId?: number): Promise<void>;
}

/** Composes the extension background worker for both MV3 runtime wiring and unit tests. */
export function createBackgroundController(
  opts: BackgroundControllerOptions = {},
): BackgroundController {
  const api = opts.api;
  const version = opts.version ?? api?.runtime?.getManifest().version ?? '0.0.0';
  const storage = opts.storage ?? api?.storage?.local ?? createMemoryStorage();
  const broadcastBackendChanged = opts.broadcastBackendChanged ?? defaultBroadcastBackendChanged;
  const testHooks = opts.testHooks ?? null;

  const native = new NativeBackgroundBackend({
    connect: (hostName) =>
      testHooks
        ? testHooks.connectNative(hostName)
        : api?.runtime?.connectNative
          ? api.runtime.connectNative(hostName)
          : null,
    storage,
    onAvailabilityChanged: broadcastBackendChanged,
  });

  const relay = new RelayBackgroundBackend({
    storage,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });

  const selector = new BackendSelector({
    version,
    native,
    relay,
    fake: testHooks?.fake ?? null,
  });

  const clip = createClipController({
    api,
    selector,
    overrides: testHooks?.clipOverrides ?? null,
  });

  const handlers: ExtensionMessageHandlers = {
    ...createBackendHandlers({ api, selector }),
    ...clip.handlers,
  };

  return {
    selector,
    native,
    relay,
    handlers,
    async handleMessage(message: unknown): Promise<unknown> {
      if (testHooks) {
        const intercepted = await testHooks.handleMessage(message, {
          native,
          relay,
          clip,
          broadcastBackendChanged,
        });
        if (intercepted.handled) return intercepted.response;
      }
      return dispatchExtensionMessage(handlers, message);
    },
    handleContextMenuClick: (info, tab) => clip.handleContextMenuClick(info, tab),
    async handleCommand(command: string, windowId?: number): Promise<void> {
      if (command === 'open-panel') {
        await openSidePanel(api, windowId);
        return;
      }
      if (command === 'clip-page') {
        await clip.handleClipPageCommand();
      }
    },
  };
}

const g = globalThis as ExtensionGlobal;
const api = g.browser ?? g.chrome;

if (api?.runtime) {
  const controller = createBackgroundController({
    api,
    testHooks: __PENMOSS_TEST_HOOKS__ ? createTestHooks(api) : null,
  });
  void controller.selector.probeMac(true);
  setInterval(() => {
    void controller.selector.probeMac(true);
  }, PROBE_INTERVAL_MS);
  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    void controller.handleMessage(message).then(sendResponse);
    return true;
  });
  api.runtime.onInstalled?.addListener(() => {
    registerContextMenus(api);
  });
  registerContextMenus(api);

  if (api.contextMenus) {
    api.contextMenus.onClicked.addListener((info, tab) => {
      void controller.handleContextMenuClick(info, tab);
    });
  }

  if (api.commands) {
    api.commands.onCommand.addListener((command, tab) => {
      void controller.handleCommand(command, tab?.windowId);
    });
  }
}
