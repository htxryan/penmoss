/**
 * Excalidraw's view in an agent's chat (PEN-296 T5): an MCP App view (SEP-1865) that shows the
 * drawing a block tool made, changed or read, from its result's `structuredContent.source`. It
 * draws the scene as its picture, read-only, in the chat client's sealed-off frame: one HTML file
 * with everything inline, since the client's frame loads nothing from elsewhere (and no fonts:
 * text shows in the system's).
 */
import { renderScene } from './scene';

const drawing = document.getElementById('drawing')!;
const note = document.getElementById('note')!;
/** `ui/initialize`'s request id: the one request the view makes. */
const INITIALIZE = 1;
let shown: string | null = null;

const post = (message: Record<string, unknown>) =>
  window.parent.postMessage({ jsonrpc: '2.0', ...message }, '*');

/** Tells the client the view's height, so the chat makes room for the drawing. */
function sized(): void {
  post({
    method: 'ui/notifications/size-changed',
    params: { width: document.body.scrollWidth, height: document.body.scrollHeight },
  });
}

async function show(source: unknown): Promise<void> {
  if (typeof source !== 'string') {
    if (shown === null) note.textContent = 'This result holds no drawing.';
    sized();
    return;
  }
  if (source === shown) return;
  shown = source;
  try {
    drawing.innerHTML = await renderScene(source, { fonts: false });
    note.textContent = '';
  } catch {
    drawing.replaceChildren();
    note.textContent = "This drawing's file couldn't be read.";
  }
  sized();
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  const message = event.data as {
    id?: number;
    method?: string;
    result?: unknown;
    params?: { structuredContent?: { source?: unknown } };
  };
  if (message.id === INITIALIZE && 'result' in message) {
    post({ method: 'ui/notifications/initialized', params: {} });
    return;
  }
  if (message.method === 'ui/notifications/tool-result') {
    void show(message.params?.structuredContent?.source);
  } else if (message.method === 'ui/resource-teardown' && typeof message.id === 'number') {
    post({ id: message.id, result: {} });
  }
});

new ResizeObserver(sized).observe(document.body);
post({
  id: INITIALIZE,
  method: 'ui/initialize',
  params: {
    protocolVersion: '2026-01-26',
    appCapabilities: { availableDisplayModes: ['inline'] },
    clientInfo: { name: 'penmoss-excalidraw-view', version: '1.0.0' },
  },
});
