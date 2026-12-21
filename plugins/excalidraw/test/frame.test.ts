import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveDownloads } from '../src/downloads';
import { facesFor, fontFamilies, prepareExcalidraw } from '../src/font-faces';
import type { PenmossFrame } from '@penmoss/core/plugin-api';

// PEN-296 T11: what Excalidraw's frame changes in its window, so it works sealed off.

const BASE = 'app://penmoss/plugins/excalidraw/';

describe('the frame’s fonts (A1850)', () => {
  it('keeps each face to the plugin’s own files, never the CDN, and records it', () => {
    const made: Array<{ family: string; source: unknown }> = [];
    class NativeFace {
      constructor(family: string, source: unknown) {
        made.push({ family, source });
      }
    }
    vi.stubGlobal('FontFace', NativeFace);
    prepareExcalidraw(BASE);
    const win = window as Window & { EXCALIDRAW_ASSET_PATH?: string };
    expect(win.EXCALIDRAW_ASSET_PATH).toBe(BASE);

    new FontFace(
      'Excalifont',
      `url(${BASE}fonts/Excalifont/a.woff2) format("woff2"), url(https://esm.sh/@excalidraw/a.woff2)`,
      { unicodeRange: 'U+0-FF' },
    );
    new FontFace('Nunito', 'url(https://esm.sh/@excalidraw/n.woff2)');
    expect(made).toEqual([
      { family: 'Excalifont', source: `url(${BASE}fonts/Excalifont/a.woff2) format("woff2")` },
      // A face with no file of its own is made as it was: the CSP refuses it.
      { family: 'Nunito', source: 'url(https://esm.sh/@excalidraw/n.woff2)' },
    ]);
    expect(facesFor(new Set(fontFamilies('Excalifont, "Segoe UI Emoji"')), 'Beds')).toEqual([
      { family: 'Excalifont', url: `${BASE}fonts/Excalifont/a.woff2`, unicodeRange: 'U+0-FF' },
    ]);
    expect(facesFor(new Set(['Excalifont']), '漢')).toEqual([]);
  });
});

describe('Save To… and Export Image… (A1447)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('hands a download link’s file to the app, and leaves any other link alone', async () => {
    const calls: Array<[string, unknown]> = [];
    const penmoss: PenmossFrame = {
      call: (method, params) => {
        calls.push([method, params]);
        return Promise.resolve(null);
      },
      on: () => () => {},
    };
    const native = vi.spyOn(HTMLElement.prototype, 'click');
    saveDownloads(penmoss);

    const link = document.createElement('a');
    link.href = 'data:image/svg+xml;base64,PHN2Zy8+';
    link.download = 'Garden.svg';
    link.click();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const [method, params] = calls[0]!;
    expect(method).toBe('ui.saveFile');
    const saved = params as { name: string; bytes: Uint8Array };
    expect(saved.name).toBe('Garden.svg');
    expect(new TextDecoder().decode(saved.bytes)).toBe('<svg/>');
    expect(native).not.toHaveBeenCalled();

    const plain = document.createElement('a');
    plain.href = 'https://example.com/';
    plain.click();
    expect(native).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
  });
});
