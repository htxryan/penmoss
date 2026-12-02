/**
 * The bridge between the Android app and the editor WebView (T32, A282; T33, A300).
 *
 * Every message is one JSON string on the `penmossNative` WebMessageListener,
 * which the app registers for the asset loader's origin only: the page posts
 * with `penmossNative.postMessage`, and the app answers through the listener's
 * reply proxy (`penmossNative.onmessage`). Yjs updates travel as base64 and
 * Kotlin never reads them (A11): it stores them, uploads them through
 * `/sync/batch` and hands them back. The WebView owns the open document.
 *
 * The app and the page ship in one APK, so version 1 grows by adding messages
 * (A300); a change to a message's meaning would be version 2.
 *
 * `apps/android/contract/bridge-v1.json` holds an example of every message;
 * this file's tests and the Kotlin `BridgeProtocol` tests both check it.
 */

import { BRIDGE_VERSION } from './protocol-basics';
import { type FromEditor } from './from-editor';

export * from './protocol-basics';
export * from './to-editor';
export * from './from-editor';
export * from './parse-to-editor';

/**
 * The `click` message for one use of a tracked control in the note (PEN-175): its id, and for a
 * switch or a check box which way it went, as @penmoss/ui's click listener hands them over.
 */
export function clickMessage(id: string, state: 'on' | 'off' | undefined): FromEditor {
  return state === undefined
    ? { v: BRIDGE_VERSION, type: 'click', id }
    : { v: BRIDGE_VERSION, type: 'click', id, state };
}

export function encodeFromEditor(message: FromEditor): string {
  return JSON.stringify(message);
}
