import { describe, expect, it, vi } from 'vitest';
import {
  captureFullPageScreenshot,
  CONTEXT_MENU_ITEMS,
  isHttpUrl,
  readTabSnapshot,
  type ClipBrowserApi,
} from '../src/clip-capture';

describe('extension clip capture helpers (PEN-258 T5)', () => {
  it('defines the six right-click context menu actions (no Find Related Notes)', () => {
    expect(CONTEXT_MENU_ITEMS.map((item) => [item.id, item.title, item.contexts])).toEqual([
      ['penmoss.save-selection', 'Save Selection to Penmoss', ['selection']],
      ['penmoss.add-selection-today', 'Add Selection to Today’s Note', ['selection']],
      ['penmoss.save-link', 'Save Link to Penmoss', ['link']],
      ['penmoss.clip-linked-page', 'Clip Linked Page', ['link']],
      ['penmoss.save-picture', 'Save Picture to Penmoss', ['image']],
      ['penmoss.clip-page', 'Clip This Page', ['page']],
    ]);
  });

  it('rejects non-HTTP(S) URLs before scripting injection', async () => {
    expect(isHttpUrl('https://example.com/article')).toBe(true);
    expect(isHttpUrl('http://127.0.0.1:8080/page')).toBe(true);
    expect(isHttpUrl('chrome://extensions')).toBe(false);
    expect(isHttpUrl('about:blank')).toBe(false);

    const executeScript = vi.fn();
    const answer = await readTabSnapshot({ scripting: { executeScript } }, 42, 'chrome://settings');
    expect(answer).toEqual({ ok: false, reason: 'scheme' });
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('captures a full-page Chrome screenshot capped at 1280x16384 and always detaches debugger', async () => {
    const attach = vi.fn().mockResolvedValue(undefined);
    const detach = vi.fn().mockResolvedValue(undefined);
    const sendCommand = vi.fn().mockImplementation((_target: unknown, method: string) => {
      if (method === 'Page.getLayoutMetrics') {
        return Promise.resolve({ cssContentSize: { width: 1600, height: 22_000 } });
      }
      if (method === 'Page.captureScreenshot') {
        return Promise.resolve({ data: 'AQID' });
      }
      return Promise.resolve({});
    });
    const api: ClipBrowserApi = {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      debugger: { attach, detach, sendCommand },
    };

    const result = await captureFullPageScreenshot(api, { tabId: 7 });
    expect(result).toEqual({ ok: true, base64: 'AQID', cut: true });
    expect(attach).toHaveBeenCalledWith({ tabId: 7 }, '1.3');
    expect(sendCommand).toHaveBeenCalledWith(
      { tabId: 7 },
      'Page.captureScreenshot',
      expect.objectContaining({
        format: 'jpeg',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: 1280, height: 16_384, scale: 1 },
      }),
    );
    expect(detach).toHaveBeenCalledWith({ tabId: 7 });
  });

  it('reports needsPermission when Chrome optional debugger permission is not yet granted', async () => {
    const attach = vi.fn();
    const api: ClipBrowserApi = {
      permissions: { contains: vi.fn().mockResolvedValue(false) },
      debugger: { attach, detach: vi.fn(), sendCommand: vi.fn() },
    };

    const result = await captureFullPageScreenshot(api, { tabId: 7 });
    expect(result).toEqual({ ok: false, reason: 'screenshot', needsPermission: true });
    expect(attach).not.toHaveBeenCalled();
  });

  it('uses Firefox tabs.captureTab with full rectangle and falls back to captureVisibleTab on error', async () => {
    const captureTab = vi.fn().mockResolvedValue('data:image/jpeg;base64,/9j/4AAQ');
    const fxResult = await captureFullPageScreenshot(
      { tabs: { query: vi.fn(), captureTab } },
      { tabId: 9, width: 1024, height: 4200 },
    );
    expect(fxResult).toEqual({ ok: true, base64: '/9j/4AAQ', cut: false });
    expect(captureTab).toHaveBeenCalledWith(9, {
      format: 'jpeg',
      quality: 82,
      rect: { x: 0, y: 0, width: 1024, height: 4200 },
    });

    const failingCaptureTab = vi.fn().mockRejectedValue(new Error('rect too large'));
    const captureVisibleTab = vi.fn().mockResolvedValue('data:image/jpeg;base64,RkFMTEJBQ0s=');
    const fallbackResult = await captureFullPageScreenshot(
      { tabs: { query: vi.fn(), captureTab: failingCaptureTab, captureVisibleTab } },
      { tabId: 9, width: 1024, height: 4200 },
    );
    expect(fallbackResult).toEqual({ ok: true, base64: 'RkFMTEJBQ0s=', cut: true });
  });
});
