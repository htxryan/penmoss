/**
 * Web clips' IPC (PEN-213): a page, a picture or a screenshot, asked for by an app page (the
 * capture window's too) and fetched by main through the clip session (`clip.ts`).
 */
import { CLIP_LIMITS, type ClipRefusal } from '@penmoss/core/clip';
import { clipPage, clipPicture, clipRender } from '../clip';
import type { IpcHandlers } from '../ipc';

const SCHEME: ClipRefusal = { ok: false, reason: 'scheme' };

/** An address a page sent: a string of a sane length, else null. */
function address(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= CLIP_LIMITS.address
    ? value
    : null;
}

export function registerClipIpc(ipc: IpcHandlers): void {
  ipc.handle('clipPage', (_call, url) => {
    const checked = address(url);
    return checked ? clipPage(checked) : SCHEME;
  });
  ipc.handle('clipPicture', (_call, url) => {
    const checked = address(url);
    return checked ? clipPicture(checked) : SCHEME;
  });
  ipc.handle('clipRender', (_call, url, want) => {
    const checked = address(url);
    if (!checked) return SCHEME;
    const asked = (want ?? {}) as { html?: unknown; screenshot?: unknown };
    return clipRender(checked, {
      html: asked.html === true,
      screenshot: asked.screenshot === true,
    });
  });
}
