/**
 * Web clips' IPC (PEN-213): a page, a picture or a screenshot, asked for by an app page (the
 * capture window's too) and fetched by main through the clip session (`clip.ts`).
 */
import {
  CLIP_LIMITS,
  type ClipPageAnswer,
  type ClipPictureAnswer,
  type ClipRefusal,
  type ClipRenderAnswer,
} from '@penmoss/core/clip';
import type { IpcHandlers } from '../ipc';

export interface ClipIpcDeps {
  readonly clipPage: (url: string) => Promise<ClipPageAnswer>;
  readonly clipPicture: (url: string) => Promise<ClipPictureAnswer>;
  readonly clipRender: (
    url: string,
    want: { readonly html: boolean; readonly screenshot: boolean },
  ) => Promise<ClipRenderAnswer>;
}

const SCHEME: ClipRefusal = { ok: false, reason: 'scheme' };

/** An address a page sent: a string of a sane length, else null. */
function address(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= CLIP_LIMITS.address
    ? value
    : null;
}

export function registerClipIpc(ipc: IpcHandlers, deps: ClipIpcDeps): void {
  ipc.handle('clipPage', (_call, url) => {
    const checked = address(url);
    return checked ? deps.clipPage(checked) : SCHEME;
  });
  ipc.handle('clipPicture', (_call, url) => {
    const checked = address(url);
    return checked ? deps.clipPicture(checked) : SCHEME;
  });
  ipc.handle('clipRender', (_call, url, want) => {
    const checked = address(url);
    if (!checked) return SCHEME;
    const asked = (want ?? {}) as { html?: unknown; screenshot?: unknown };
    return deps.clipRender(checked, {
      html: asked.html === true,
      screenshot: asked.screenshot === true,
    });
  });
}
