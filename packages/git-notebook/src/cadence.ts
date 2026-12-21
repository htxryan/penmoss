/**
 * Default git notebook sync cadence shared across Mac, Android, and the browser extension native
 * messaging host (A1013, A1987): push 12 s after edits settle, pull every 1 min while in front.
 * Kept DOM-free so Node hosts (`packages/cli`, `apps/desktop`) and browser/WebView hosts share
 * one source of truth.
 */
export const PUSH_DELAY_S = 12;
export const PULL_EVERY_MIN = 1;
