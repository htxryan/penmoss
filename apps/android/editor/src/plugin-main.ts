/**
 * The Android plugin page (PEN-296 T4, P6): a plugin's item in a WebView of its own, fed by the
 * app over `penmossNative`. Loaded from the APK through WebViewAssetLoader beside the editor page.
 */
import '@penmoss/ui/app/theme/defaults.css';
import '@penmoss/ui/app/shell/plugin-frame.css';
import './plugin.css';
import { PluginHost } from './plugin-host';
import { encodePlugin, type FromPlugin } from './plugin-protocol';
import { encodeFromEditor, type FromEditor } from './protocol';

interface NativePort {
  postMessage(message: string | ArrayBuffer): void;
  onmessage: ((event: { data: string }) => void) | null;
}

const port = (window as unknown as { penmossNative?: NativePort }).penmossNative;

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The plugin page has no #${id}`);
  return found;
}

const OWN = new Set([
  'frame',
  'ui',
  'shown',
  'askAccess',
  'pagePermissions',
  'savePageGrant',
  'data',
  'pageData',
]);

const host = new PluginHost(
  { viewer: element('viewer'), panel: element('panel'), problem: element('problem') },
  (message: FromEditor | FromPlugin) =>
    port?.postMessage(
      OWN.has(message.type)
        ? encodePlugin(message as FromPlugin)
        : encodeFromEditor(message as FromEditor),
    ),
  window,
  // A file's bytes travel as an ArrayBuffer of their own, right after their message (A304).
  (bytes) =>
    port?.postMessage(
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.slice().buffer,
    ),
);
if (port) port.onmessage = (event) => host.receive(String(event.data));
// Diagnostics through chrome://inspect: only on a debug build, which loads the page with ?debug.
if (new URLSearchParams(location.search).has('debug')) {
  (window as unknown as { penmossPlugin?: PluginHost }).penmossPlugin = host;
}
// The app may be stopped once in the background: send waiting edits first.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') host.flush();
});
window.addEventListener('pagehide', () => host.flush());
host.start();
