/**
 * One typed cross-tab `BroadcastChannel` hub shared by the browser extension and relay Browser
 * App (PEN-407 / T5). Replaces ad-hoc `new BroadcastChannel(...)` instances so one channel name
 * opens at most one listener per hub and gracefully falls back to `.onmessage` on test doubles
 * that omit `addEventListener`.
 */
import { bestEffort } from '@penmoss/core/best-effort';
import type { DesktopAnalyticsStatus } from './analytics';

export const EXTENSION_BROADCAST_CHANNEL = 'penmoss-extension';
export const RELAY_APP_BROADCAST_CHANNEL = 'penmoss-app';

type TabBroadcastMessage =
  | { readonly kind: 'list' }
  | { readonly kind: 'stored'; readonly ids: readonly string[] | null }
  | { readonly kind: 'analytics'; readonly status: DesktopAnalyticsStatus }
  | { readonly kind: 'backend' }
  | { readonly kind: 'prefs' };

type TabBroadcastKind = TabBroadcastMessage['kind'];

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  close?(): void;
  addEventListener?(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  removeEventListener?(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
}

export interface TabBroadcastHub {
  post(message: TabBroadcastMessage): void;
  subscribe<K extends TabBroadcastKind>(
    kind: K,
    listener: (message: Extract<TabBroadcastMessage, { readonly kind: K }>) => void,
  ): () => void;
  close(): void;
}

function isTabMessage(value: unknown): value is TabBroadcastMessage {
  if (!value || typeof value !== 'object') return false;
  const kind = (value as { kind?: unknown }).kind;
  return (
    kind === 'list' ||
    kind === 'stored' ||
    kind === 'analytics' ||
    kind === 'backend' ||
    kind === 'prefs'
  );
}

/**
 * Creates a typed cross-tab broadcast hub over `channelName` (or an injected test channel).
 * Passing `channel: null` creates an inert hub when running in environments without
 * `BroadcastChannel`.
 */
export function createTabBroadcastHub(
  channelName: string,
  channel?: BroadcastChannelLike | null,
): TabBroadcastHub {
  const active: BroadcastChannelLike | null =
    channel !== undefined
      ? channel
      : typeof BroadcastChannel === 'undefined'
        ? null
        : (bestEffort(() => new BroadcastChannel(channelName)) ?? null);

  const listeners = new Map<TabBroadcastKind, Set<(msg: TabBroadcastMessage) => void>>();

  const dispatch = (event: MessageEvent<unknown>) => {
    if (!isTabMessage(event.data)) return;
    const set = listeners.get(event.data.kind);
    if (!set) return;
    for (const listener of [...set]) listener(event.data);
  };

  let attachedWithAddEventListener = false;
  if (active) {
    if (typeof active.addEventListener === 'function') {
      active.addEventListener('message', dispatch);
      attachedWithAddEventListener = true;
    } else {
      active.onmessage = dispatch;
    }
  }

  return {
    post: (message) => {
      bestEffort(() => {
        active?.postMessage(message);
      });
    },
    subscribe: (kind, listener) => {
      const set = listeners.get(kind) ?? new Set();
      const wrapped = listener as (msg: TabBroadcastMessage) => void;
      set.add(wrapped);
      listeners.set(kind, set);
      return () => {
        set.delete(wrapped);
      };
    },
    close: () => {
      listeners.clear();
      if (!active) return;
      if (attachedWithAddEventListener) {
        active.removeEventListener?.('message', dispatch);
      } else if (active.onmessage === dispatch) {
        active.onmessage = null;
      }
      bestEffort(() => {
        active.close?.();
      });
    },
  };
}

/** Fire-and-forget broadcast for short-lived writers (background worker, pref savers). */
export function postTabBroadcast(channelName: string, message: TabBroadcastMessage): void {
  bestEffort(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(channelName);
    channel.postMessage(message);
    channel.close();
  });
}
