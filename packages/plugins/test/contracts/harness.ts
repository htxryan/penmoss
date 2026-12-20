import {
  actionRequest,
  suggestRequest,
  type PenmossFrame,
  type PenmossService,
  type PluginAsked,
} from '@penmoss/core/plugin-api';
import type { Handler, StartedFrame } from '@penmoss/plugin-runner/host';

export const CLOCK_ASKED: PluginAsked = {
  today: '2026-12-20',
  now: '14:30',
  timeZone: 'America/Chicago',
  settings: {},
};

/** In-process `PenmossService` harness matching `packages/plugin-runner`'s request dispatch. */
export function makeServiceHarness() {
  const handlers = new Map<string, (data: unknown) => unknown>();
  const penmoss: PenmossService = {
    handle(name, handler) {
      handlers.set(name, handler);
      return () => handlers.delete(name);
    },
    editor: {
      onSuggest: (id, handler) => penmoss.handle(suggestRequest(id), handler),
      onAction: (id, handler) => penmoss.handle(actionRequest(id), handler),
    },
  };
  return {
    penmoss,
    handlers,
    request: async (name: string, data: unknown): Promise<unknown> => {
      const fn = handlers.get(name);
      if (!fn) throw new Error(`No handler registered for ${name}`);
      return await fn(data);
    },
  };
}

/** In-process `PenmossFrame` harness backed directly by real host `Handler` maps (`blockApi`, `baseViewApi`, `itemApi`, `commentsApi`). */
export function makeFrameHarness(
  handlers: Record<string, Handler>,
  extras: {
    readonly theme?: { readonly dark: boolean };
    readonly context?: { readonly item?: { readonly title: string } };
  } = {},
) {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const emit = (event: string, data?: unknown) => {
    for (const fn of listeners.get(event) ?? []) fn(data);
  };
  const penmoss: PenmossFrame = {
    ...(extras.theme ? { theme: extras.theme } : {}),
    ...(extras.context ? { context: extras.context } : {}),
    call: async (method, params) => {
      const fn = handlers[method];
      if (!fn) throw new Error(`Unknown host method: ${method}`);
      return await fn(params);
    },
    on: (event, listener) => {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
      return () => set.delete(listener);
    },
  };
  const startedFrame: StartedFrame = {
    emit,
    close: () => undefined,
  };
  return { penmoss, startedFrame, emit };
}
