/**
 * Shared singleton cross-tab broadcast hub for browser extension pages (PEN-407 / T5).
 * Opens at most one `BroadcastChannel('penmoss-extension')` per extension document instead of
 * separate channels across `bridge.ts`, `start.ts`, and `prefs.ts`.
 */
import {
  createTabBroadcastHub,
  EXTENSION_BROADCAST_CHANNEL,
  type TabBroadcastHub,
} from '@penmoss/host-api/broadcast';

let shared: TabBroadcastHub | null = null;

/** Returns the document's shared extension broadcast hub. */
export function extensionBroadcastHub(): TabBroadcastHub {
  shared ??= createTabBroadcastHub(EXTENSION_BROADCAST_CHANNEL);
  return shared;
}
