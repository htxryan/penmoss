/**
 * The runner's `window.penmoss` and Claude Artifacts `window.storage` APIs (PEN-296 T3, PEN-342).
 */
import { API_VERSION, type Answer, type Event, type FrameTheme, type Start } from './protocol';
import { createRequestChannel, type RequestChannel } from './runner-requests';
import { actionRequest, suggestRequest } from '@penmoss/core/plugin-api';
import { bestEffort } from '@penmoss/core/best-effort';

export interface BridgeHooks {
  readonly themeCss: (theme: FrameTheme) => string;
  readonly scrollToFragment: (raw: string) => void;
}

/** The page's `window.penmoss`: calls to the host, events from it, and what it was opened for. */
export function makeBridge(port: MessagePort, data: Start, hooks: BridgeHooks) {
  let next = 1;
  const waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  let theme = data.theme;
  port.onmessage = (event: MessageEvent<Answer | Event>) => {
    const message = event.data;
    if ('id' in message) {
      const call = waiting.get(message.id);
      if (!call) return;
      waiting.delete(message.id);
      if ('error' in message) {
        const error = new Error(message.error.message);
        // A call the page wasn't allowed: NotAllowed, as the guide says (PEN-297 T7).
        if (message.error.code === 'not_allowed') error.name = 'NotAllowed';
        call.reject(Object.assign(error, { code: message.error.code }));
      } else {
        call.resolve(message.result);
      }
      return;
    }
    if (message.event === 'theme') {
      theme = message.data as FrameTheme;
      const style = document.getElementById('penmoss-tokens');
      if (style) style.textContent = hooks.themeCss(theme);
      document.documentElement.dataset['theme'] = theme.dark ? 'dark' : 'light';
    } else if (message.event === 'fragment' && typeof message.data === 'string') {
      hooks.scrollToFragment(message.data);
    }
    for (const listener of listeners.get(message.event) ?? []) listener(message.data);
  };
  const call = (method: string, params?: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      port.postMessage({ id, method, params });
    });
  const on = (event: string, listener: (data: unknown) => void): (() => void) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  };
  const requests: RequestChannel = createRequestChannel({ call, on });
  const bridge = Object.freeze({
    api: API_VERSION,
    kind: data.kind,
    context: data.context,
    get theme() {
      return theme;
    },
    call,
    on,
    /**
     * The frame's own structured CRDT data (PEN-342 T2): Key-Value entries and field-level
     * Collection records, plus backwards-compatible 0-arg `get()` and 1-arg `set(value)`.
     */
    storage: Object.freeze({
      get: async (key?: string, options?: { shared?: boolean }) => {
        if (key === undefined) return call('storage.get');
        const res = (await call('storage.get', {
          key,
          ...(options?.shared ? { shared: true } : {}),
        })) as { exists: boolean; value: unknown };
        return res.exists ? res.value : null;
      },
      set: (...args: unknown[]) => {
        if (args.length <= 1) {
          return call('storage.set', { value: args[0] });
        }
        const [key, value, options] = args as [string, unknown, { shared?: boolean } | undefined];
        return call('storage.set', {
          key,
          value,
          ...(options?.shared ? { shared: true } : {}),
        });
      },
      delete: (key: string, options?: { shared?: boolean }) =>
        call('storage.delete', { key, ...(options?.shared ? { shared: true } : {}) }),
      list: (prefix?: string, options?: { shared?: boolean }) =>
        call('storage.list', {
          ...(prefix !== undefined ? { prefix } : {}),
          ...(options?.shared ? { shared: true } : {}),
        }),
      clear: () => call('storage.clear'),
      collections: () => call('storage.collections'),
      snapshot: () => call('storage.snapshot'),
      onChange: (
        listener: (event: {
          readonly keys: readonly string[];
          readonly sharedKeys: readonly string[];
          readonly collections: readonly string[];
          readonly local: boolean;
        }) => void,
      ) => on('storage.changed', listener as (data: unknown) => void),
      collection: (name: string) =>
        Object.freeze({
          add: (fields: Record<string, unknown>) =>
            call('storage.collection.add', { collection: name, fields }),
          get: (id: string) => call('storage.collection.get', { collection: name, id }),
          update: (id: string, patch: Record<string, unknown>) =>
            call('storage.collection.update', { collection: name, id, patch }),
          delete: (id: string) => call('storage.collection.delete', { collection: name, id }),
          list: (query?: Record<string, unknown>) =>
            call('storage.collection.list', { collection: name, ...(query ? { query } : {}) }),
          watch: async (
            listener: (rows: unknown[]) => void,
            query?: Record<string, unknown>,
          ): Promise<() => void> => {
            let active = true;
            const load = async () => {
              const rows = (await call('storage.collection.list', {
                collection: name,
                ...(query ? { query } : {}),
              })) as unknown[];
              if (active) listener(rows);
            };
            const off = on('storage.changed', (payload) => {
              const cols = (payload as { collections?: readonly string[] } | null)?.collections;
              if (Array.isArray(cols) && cols.includes(name)) void bestEffort(load());
            });
            await load();
            return () => {
              active = false;
              off();
            };
          },
        }),
    }),
    /** Page Chat bridge (PEN-342 T4): requires `"chat"` in page.json and user approval. */
    chat: Object.freeze({
      status: () => call('chat.status'),
      send: (message: string) => call('chat.send', { message }),
    }),
    /**
     * The notebook's data a page asked for in page.json and was allowed (PEN-297 T7). `watch`
     * calls back with the base's rows now and each time they change; it resolves with a
     * function that stops.
     */
    bases: Object.freeze({
      query: (base: string, view?: string) => call('bases.query', { base, view }),
      watch: async (
        base: string,
        listener: (result: unknown) => void,
        view?: string,
      ): Promise<() => void> => {
        const { watch, result } = (await call('bases.watch', { base, view })) as {
          watch: number;
          result: unknown;
        };
        const off = on('bases.watched', (data) => {
          const event = data as { watch: number; result: unknown };
          if (event.watch === watch) listener(event.result);
        });
        listener(result);
        return () => {
          off();
          void bestEffort(call('bases.unwatch', { watch }));
        };
      },
    }),
    notes: Object.freeze({
      search: (query: string, options?: { limit?: number }) =>
        call('notes.search', { query, limit: options?.limit }),
      read: (id: string) => call('notes.read', { id }),
    }),
    tags: Object.freeze({ list: () => call('tags.list') }),
    /** Answers the app's requests by name (API 2): `suggest:<id>`, `action:<id>`. */
    handle: requests.handle,
    /**
     * A plugin service's editor extension points (API 2): a suggester's options for what was
     * typed after its trigger, and an action's new table, list or selection.
     */
    editor: Object.freeze({
      onSuggest: (id: string, handler: (data: unknown) => unknown) =>
        requests.handle(suggestRequest(id), handler),
      onAction: (id: string, handler: (data: unknown) => unknown) =>
        requests.handle(actionRequest(id), handler),
    }),
    /** The plugin's settings on this device (API 2), each by id: its value or its default. */
    settings: Object.freeze({ get: () => call('settings.get') }),
  });
  return { bridge, markPageWritten: requests.markPageWritten };
}

/**
 * Claude Artifacts compatible `window.storage` API (PEN-342 T2): backed by the same CRDT KV
 * store as `penmoss.storage`, returning `{ key, value, shared }` / `{ key, deleted, shared }` /
 * `{ keys, prefix?, shared }` shapes so Claude Artifacts run unmodified.
 */
export function makeClaudeStorage(call: (method: string, params?: unknown) => Promise<unknown>) {
  return Object.freeze({
    get: async (key: string, shared = false) => {
      const flag = Boolean(shared);
      const res = (await call('storage.get', { key, shared: flag })) as {
        exists: boolean;
        value: unknown;
      };
      if (!res.exists) return null;
      const value = typeof res.value === 'string' ? res.value : JSON.stringify(res.value);
      return { key, value, shared: flag };
    },
    set: async (key: string, value: unknown, shared = false) => {
      const flag = Boolean(shared);
      const str = typeof value === 'string' ? value : JSON.stringify(value ?? null);
      await call('storage.set', { key, value: str, shared: flag });
      return { key, value: str, shared: flag };
    },
    delete: async (key: string, shared = false) => {
      const flag = Boolean(shared);
      const deleted = Boolean(await call('storage.delete', { key, shared: flag }));
      return { key, deleted, shared: flag };
    },
    list: async (prefix?: string, shared = false) => {
      const flag = Boolean(shared);
      const keys = (await call('storage.list', {
        ...(prefix !== undefined ? { prefix } : {}),
        shared: flag,
      })) as string[];
      return {
        keys,
        ...(prefix !== undefined && prefix !== '' ? { prefix } : {}),
        shared: flag,
      };
    },
  });
}
