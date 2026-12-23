import { fromBase64, toBase64 } from '@penmoss/core/base64';
import { decodeWire, encodeWire } from '@penmoss/git-notebook';
import type { GitNotebookInfo } from '@penmoss/host-api';
import { describe, expect, it, vi } from 'vitest';
import { createBackgroundController } from '../src/background';
import type { BrowserApi } from '../src/browser-api';
import { createTestHooks } from '../src/test-hooks';

const NOTEBOOK: GitNotebookInfo = {
  localId: 'nb-test',
  notebookId: '01NB0000000000000000000002',
  name: 'Work',
  create: false,
  remote: 'https://github.com/owner/work.git',
  repository: 'github.com/owner/work',
  host: 'github.com',
  branch: 'main',
  dir: '',
  pushDelayS: 12,
  pullEveryMin: 1,
  sign: false,
  author: null,
  hasToken: true,
  filterIgnored: false,
};

function makeApi(overrides: Partial<BrowserApi> = {}): BrowserApi {
  return {
    runtime: {
      id: 'ext-1',
      getManifest: () => ({ version: '1.0.0' }),
      getURL: (p) => `chrome-extension://ext-1/${p}`,
      onMessage: { addListener: vi.fn() },
    },
    tabs: {
      query: vi.fn(() =>
        Promise.resolve([{ id: 7, url: 'https://example.com/article', title: 'Article' }]),
      ),
      create: vi.fn(() => Promise.resolve({ id: 8 })),
    },
    scripting: {
      executeScript: <T>() =>
        Promise.resolve([
          {
            result: {
              url: 'https://example.com/article',
              title: 'Article',
              html: '<html><body><p>Hello</p></body></html>',
              selection: 'Hello',
              width: 1024,
              height: 800,
              cut: false,
            } as T,
          },
        ]),
    },
    permissions: {
      contains: vi.fn(() => Promise.resolve(false)),
    },
    action: {
      openPopup: vi.fn(() => Promise.resolve()),
    },
    sidePanel: {
      open: vi.fn(() => Promise.resolve()),
    },
    windows: {
      getCurrent: vi.fn(() => Promise.resolve({ id: 42 })),
    },
    ...overrides,
  };
}

describe('createBackgroundController message handlers', () => {
  it('handles production backend, panel, clip, and validation messages cleanly', async () => {
    const openSidePanelMock = vi.fn(() => Promise.resolve());
    const openPopupMock = vi.fn(() => Promise.resolve());
    const api = makeApi({
      sidePanel: { open: openSidePanelMock },
      action: { openPopup: openPopupMock },
    });
    const broadcast = vi.fn();
    const controller = createBackgroundController({
      api,
      version: '1.0.0',
      broadcastBackendChanged: broadcast,
    });

    // Offline status & list
    expect(await controller.handleMessage({ type: 'penmoss:status' })).toMatchObject({
      kind: 'none',
      version: '1.0.0',
    });
    expect(await controller.handleMessage({ type: 'penmoss:list' })).toEqual([]);

    // Invalid payloads rejected safely
    const badGit = (await controller.handleMessage({
      type: 'penmoss:gitOp',
      localId: 123,
    })) as { wire: string };
    expect(decodeWire(fromBase64(badGit.wire))).toMatchObject({
      ok: false,
      error: { code: 'invalid' },
    });
    expect(await controller.handleMessage({ type: 'penmoss:writerSecret', localId: 1 })).toEqual({
      ok: false,
      error: { code: 'invalid', message: '' },
    });
    expect(await controller.handleMessage({ type: 'penmoss:resumeWriter', localId: 1 })).toBeNull();
    expect(await controller.handleMessage({ type: 'penmoss:open', target: '' })).toEqual({
      opened: false,
    });
    expect(await controller.handleMessage({ type: 'penmoss:analytics', call: null })).toBeNull();
    expect(await controller.handleMessage({ type: 'penmoss:unknown' })).toBeNull();
    expect(await controller.handleMessage({ type: 'toString' })).toBeNull();

    // Open side panel via Chrome sidePanel + windows
    expect(await controller.handleMessage({ type: 'penmoss:openPanel' })).toEqual({ ok: true });
    expect(openSidePanelMock).toHaveBeenCalledWith({ windowId: 42 });
    // Refused (no click or key behind it): said, not hidden.
    openSidePanelMock.mockRejectedValueOnce(new Error('user gesture'));
    expect(await controller.handleMessage({ type: 'penmoss:openPanel' })).toEqual({ ok: false });
    // The shortcut opens it at once, in its tab's window: waiting for anything first loses the key.
    openSidePanelMock.mockClear();
    void controller.handleCommand('open-panel', 7);
    expect(openSidePanelMock).toHaveBeenCalledWith({ windowId: 7 });

    // Clip active tab + permission check + scheme validation
    expect(await controller.handleMessage({ type: 'penmoss:clip:readActiveTab' })).toMatchObject({
      ok: true,
      snapshot: { tabId: 7, title: 'Article' },
    });
    expect(
      await controller.handleMessage({ type: 'penmoss:clip:hasScreenshotPermission' }),
    ).toEqual({ granted: false });
    expect(
      await controller.handleMessage({ type: 'penmoss:clipLinkedPage', url: 'chrome://settings' }),
    ).toEqual({ ok: false, reason: 'scheme' });
    expect(await controller.handleMessage({ type: 'penmoss:clipPicture', url: '' })).toEqual({
      ok: false,
      reason: 'scheme',
    });

    // Context menu queues pending clip and opens popup, then takePending consumes it once
    await controller.handleContextMenuClick(
      {
        menuItemId: 'penmoss.save-selection',
        selectionText: '  Important quote  ',
        pageUrl: 'https://example.com/article',
      },
      { id: 7, url: 'https://example.com/article', title: 'Article' },
    );
    expect(openPopupMock).toHaveBeenCalledTimes(1);
    expect(await controller.handleMessage({ type: 'penmoss:clip:takePending' })).toMatchObject({
      kind: 'penmoss.save-selection',
      selection: 'Important quote',
      autoSave: true,
    });
    expect(await controller.handleMessage({ type: 'penmoss:clip:takePending' })).toBeNull();
  });

  it('saves a selection with the lines the page has, not the menu’s one line', async () => {
    const pending = async (onPage: string, inMenu: string) => {
      const api = makeApi({
        action: { openPopup: vi.fn(() => Promise.resolve()) },
        scripting: {
          executeScript: vi.fn(() =>
            Promise.resolve([
              {
                result: {
                  url: 'https://example.com/article',
                  title: 'Article',
                  html: '',
                  selection: onPage,
                  width: 1,
                  height: 1,
                  cut: false,
                },
              },
            ]),
          ) as never,
        },
      });
      const controller = createBackgroundController({ api, testHooks: null });
      await controller.handleContextMenuClick(
        { menuItemId: 'penmoss.save-selection', selectionText: inMenu },
        { id: 7, url: 'https://example.com/article', title: 'Article' },
      );
      return controller.handleMessage({ type: 'penmoss:clip:takePending' });
    };
    expect(await pending('One\n\nTwo\nThree', 'One Two')).toMatchObject({
      selection: 'One\n\nTwo\nThree',
    });
    // Picked in a frame: the page's own selection is another, or none.
    expect(await pending('Something else', 'In a frame')).toMatchObject({
      selection: 'In a frame',
    });
    expect(await pending('', 'In a frame')).toMatchObject({ selection: 'In a frame' });
  });

  it('supports test hooks when installed and ignores them when omitted', async () => {
    const openSidePanelMock = vi.fn(() => Promise.resolve());
    const openPopupMock = vi.fn(() => Promise.resolve());
    const api = makeApi({
      sidePanel: { open: openSidePanelMock },
      action: { openPopup: openPopupMock },
    });
    const withoutHooks = createBackgroundController({ api, testHooks: null });
    expect(
      await withoutHooks.handleMessage({
        type: 'penmoss:test:seed',
        notebook: NOTEBOOK,
        files: {},
      }),
    ).toBeNull();

    const withHooks = createBackgroundController({ api, testHooks: createTestHooks(api) });
    expect(
      await withHooks.handleMessage({
        type: 'penmoss:test:seed',
        label: 'Fixture',
        notebook: NOTEBOOK,
        files: { 'README.md': toBase64(new TextEncoder().encode('# Hi')) },
      }),
    ).toEqual({ ok: true });

    expect(await withHooks.handleMessage({ type: 'penmoss:status' })).toMatchObject({
      kind: 'fake',
      label: 'Fixture',
    });
    expect(await withHooks.handleMessage({ type: 'penmoss:list' })).toEqual([NOTEBOOK]);
    expect(
      await withHooks.handleMessage({
        type: 'penmoss:writerSecret',
        localId: 'nb-test',
        value: 's3cr3t',
      }),
    ).toEqual({ ok: true, value: 's3cr3t' });
    expect(
      await withHooks.handleMessage({
        type: 'penmoss:keepWriter',
        localId: 'nb-test',
        record: { writerId: 'w1', label: 'Chrome', lastCommit: 'abc' },
      }),
    ).toEqual({ ok: true });
    expect(
      await withHooks.handleMessage({ type: 'penmoss:resumeWriter', localId: 'nb-test' }),
    ).toEqual({ writerId: 'w1', label: 'Chrome', lastCommit: 'abc' });

    const files = await withHooks.handleMessage({
      type: 'penmoss:test:files',
      localId: 'nb-test',
    });
    expect(files).toEqual({ 'README.md': '# Hi' });

    // Simulated native host seed + open + disconnect + reset
    await withHooks.handleMessage({ type: 'penmoss:test:reset' });
    await withHooks.handleMessage({
      type: 'penmoss:test:native',
      action: 'seed',
      notebook: NOTEBOOK,
      files: {},
    });
    expect(await withHooks.handleMessage({ type: 'penmoss:status' })).toMatchObject({
      kind: 'mac',
      macAppRunning: true,
    });
    expect(
      await withHooks.handleMessage({ type: 'penmoss:open', target: 'penmoss://note/1' }),
    ).toEqual({ opened: true });
    expect(
      await withHooks.handleMessage({ type: 'penmoss:test:native', action: 'opened' }),
    ).toEqual(['penmoss://note/1']);

    // Test screenshot override
    await withHooks.handleMessage({ type: 'penmoss:test:clipScreenshot', base64: 'c2hvdA==' });
    expect(await withHooks.handleMessage({ type: 'penmoss:clip:hasScreenshotPermission' })).toEqual(
      { granted: true },
    );
    expect(await withHooks.handleMessage({ type: 'penmoss:clip:screenshot' })).toEqual({
      ok: true,
      base64: 'c2hvdA==',
      cut: false,
    });

    // Git op over fake backend
    await withHooks.handleMessage({ type: 'penmoss:test:reset' });
    await withHooks.handleMessage({
      type: 'penmoss:test:seed',
      notebook: NOTEBOOK,
      files: {},
    });
    const badOp = (await withHooks.handleMessage({
      type: 'penmoss:gitOp',
      localId: 'nb-test',
      wire: toBase64(encodeWire({ op: 'nope', args: [] })),
    })) as { wire: string };
    expect(decodeWire(fromBase64(badOp.wire))).toMatchObject({
      ok: false,
      error: { code: 'invalid' },
    });
  });
});
