import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { registerWindowIpc } from '../../../src/ipc/window';
import { EVENT } from '../../../src/ipc-contract';
import { createIpcHarness, fakeEvent } from '../ipc-test-kit';

describe('registerWindowIpc', () => {
  const setup = () => {
    const harness = createIpcHarness();
    const sent: unknown[][] = [];
    const mainContents = { id: 1, send: (...args: unknown[]) => sent.push(['main', ...args]) };
    const noteContents = { id: 2, send: (...args: unknown[]) => sent.push(['note', ...args]) };
    const captureContents = {
      id: 3,
      send: (...args: unknown[]) => sent.push(['capture', ...args]),
    };
    const mainWin = {
      webContents: mainContents,
      isDestroyed: () => false,
    } as unknown as BrowserWindow;
    const noteWin = {
      webContents: noteContents,
      isDestroyed: () => false,
    } as unknown as BrowserWindow;
    const captureWin = {
      webContents: captureContents,
      isDestroyed: () => false,
    } as unknown as BrowserWindow;

    const state = { preferences: {} as Record<string, unknown>, mainMenus: null as unknown };
    const deps = {
      state,
      windows: {
        main: mainWin,
        all: () => [mainWin, noteWin],
        windowOf: (sender: unknown) =>
          sender === mainContents ? mainWin : sender === noteContents ? noteWin : null,
        setMenus: vi.fn(() => true),
      },
      mainInbox: {
        take: vi.fn(() => ({ kind: 'command' as const, id: 'note.new' })),
      },
      themeWriter: { schedule: vi.fn() },
      clipboardGate: { allows: vi.fn(({ gesture }: { gesture: boolean }) => gesture) },
      hotkeyGate: { check: vi.fn(() => null as string | null) },
      writeClipboard: vi.fn(() => true),
      setMenus: vi.fn(),
      applyMode: vi.fn(),
      applyBackground: vi.fn(),
      notifyOthers: vi.fn(),
      captureWindow: () => captureWin,
      hideCapture: vi.fn(),
      showContextMenu: vi.fn(),
      print: vi.fn(() => Promise.resolve(true)),
      macWindowOf: (event: { sender?: unknown }) =>
        event.sender === mainContents ? mainWin : null,
      windowState: vi.fn(() => ({ keepOnTop: true, fullScreen: false, zoom: 1 })),
      keepOnTop: vi.fn((_w: BrowserWindow, on: boolean) => ({
        keepOnTop: on,
        fullScreen: false,
        zoom: 1,
      })),
      setCompactTitleBar: vi.fn((_w: BrowserWindow, compact: boolean) =>
        Promise.resolve({
          compact,
          reopened: true,
        }),
      ),
      setMenuBarIcon: vi.fn((shown: boolean) => shown),
      setQuickAccess: vi.fn(),
      currentHotkey: vi.fn(() => ({
        accelerator: 'Control+Alt+Space',
        registered: true,
        certain: false,
      })),
      setHotkey: vi.fn((accelerator: string) => ({
        accelerator,
        registered: true,
        certain: false,
      })),
    };
    registerWindowIpc(harness.ipc, deps as never);
    return { harness, deps, sent, mainContents, noteContents, captureContents, mainWin };
  };

  it('applies valid themeSet, broadcasts stored ids to other windows, and handles captureDone', () => {
    const { harness, deps, sent, mainContents, captureContents } = setup();
    harness.send(
      'themeSet',
      { caller: 'window' },
      { light: '#ffffff', dark: '#111111', mode: 'dark' },
    );
    expect(deps.themeWriter.schedule).toHaveBeenCalledOnce();
    expect(deps.applyMode).toHaveBeenCalledOnce();
    expect(deps.applyBackground).toHaveBeenCalledOnce();

    harness.send('stored', { event: fakeEvent('app', { sender: mainContents }) }, ['n1', 'n2']);
    expect(sent).toEqual([['note', EVENT.storeChanged, ['n1', 'n2']]]);

    harness.send('contextMenuShow', { event: fakeEvent('app', { sender: captureContents }) });
    expect(deps.showContextMenu).toHaveBeenCalledWith(captureContents);

    void harness.invoke('print', { event: fakeEvent('window', { sender: mainContents }) });
    expect(deps.print).toHaveBeenCalledWith(mainContents);

    harness.send('captureDone', { event: fakeEvent('app', { sender: mainContents }) }, true);
    expect(deps.hideCapture).not.toHaveBeenCalled();

    harness.send('captureDone', { event: fakeEvent('app', { sender: captureContents }) }, true);
    expect(deps.hideCapture).toHaveBeenCalledOnce();
    expect(deps.notifyOthers).toHaveBeenCalledWith(captureContents, 'storeChanged');
  });

  it('guards clipboardWrite, mac window controls, pending menu commands, and captureSetHotkey', async () => {
    const { harness, deps, mainContents, noteContents } = setup();
    expect(
      await harness.invoke('clipboardWrite', { caller: 'app', gesture: false }, { text: 'x' }),
    ).toBe(false);
    expect(
      await harness.invoke('clipboardWrite', { caller: 'app', gesture: true }, { text: 'x' }),
    ).toBe(true);

    const mainEvent = fakeEvent('mac', {
      sender: mainContents,
      senderFrame: { url: 'app://penmoss/settings/quick-capture' },
    });
    expect(await harness.invoke('windowState', { event: mainEvent })).toEqual({
      keepOnTop: true,
      fullScreen: false,
      zoom: 1,
    });
    expect(await harness.invoke('keepOnTop', { event: mainEvent }, true)).toEqual({
      keepOnTop: true,
      fullScreen: false,
      zoom: 1,
    });
    expect(
      await harness.invoke('compactTitleBar', { event: mainEvent, gesture: true }, false),
    ).toEqual({
      compact: false,
      reopened: true,
    });
    expect(await harness.invoke('menuBarIconGet', { event: mainEvent })).toBe(true);
    expect(await harness.invoke('menuBarIconSet', { event: mainEvent, gesture: true }, false)).toBe(
      false,
    );

    expect(
      await harness.invoke('menuCommandPending', {
        event: fakeEvent('app', { sender: noteContents }),
      }),
    ).toBeNull();
    expect(
      await harness.invoke('menuCommandPending', {
        event: fakeEvent('app', { sender: mainContents }),
      }),
    ).toBe('note.new');

    expect(
      await harness.invoke('captureSetHotkey', { event: mainEvent, gesture: true }, 42),
    ).toBeNull();
    deps.hotkeyGate.check.mockReturnValueOnce('blocked');
    expect(
      await harness.invoke('captureSetHotkey', { event: mainEvent, gesture: false }, 'Alt+Space'),
    ).toEqual({
      accelerator: 'Control+Alt+Space',
      registered: true,
      certain: false,
      error: 'blocked',
    });
    expect(
      await harness.invoke('captureSetHotkey', { event: mainEvent, gesture: true }, 'Alt+Space'),
    ).toEqual({ accelerator: 'Alt+Space', registered: true, certain: false });
  });
});
