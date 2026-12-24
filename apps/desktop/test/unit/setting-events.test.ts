import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { eventProblem, settingValueProps, type Props } from '@penmoss/analytics';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCaptureHotkey } from '../../src/capture-hotkey';
import { registerGitIpc } from '../../src/ipc/git';
import { registerMeaningIpc } from '../../src/ipc/meaning';
import { createTitleBarController } from '../../src/mac-window-control';
import type { Preferences } from '../../src/preferences';
import { createSettingRecorder } from '../../src/setting-events';
import { createTrayControl } from '../../src/tray-control';
import { Updates } from '../../src/updater';
import { createIpcHarness } from './ipc-test-kit';

// PEN-175 ac13: the nine settings the Mac's main process writes itself are recorded by main,
// `setting <name>` with what the value may say, once the write succeeds, and never when it fails.
// Every dependency is injected directly — zero module mocks.

const record = vi.fn<(kind: string, name: string, props: Props) => void>();
const recordSetting = createSettingRecorder(record);
const savePreferences = vi.fn<(file: string, preferences: Preferences) => void>();
const gitUpdate = vi.fn();
const meaningSetEnabled = vi.fn();
const registerShortcut = vi.fn<(accelerator: string, run: () => void) => boolean>(() => true);
const showMessageBox = vi.fn(() => Promise.resolve({ response: 0 }));

const state: {
  preferences: Preferences;
  holdingInput: boolean;
  reopening: boolean;
  quitting: boolean;
  saveMainState: (() => void) | null;
} = {
  preferences: {},
  holdingInput: false,
  reopening: false,
  quitting: false,
  saveMainState: null,
};

/** The settings main recorded, as `name` and props. */
const settings = () =>
  record.mock.calls
    .filter(([kind]) => kind === 'setting')
    .map(([, name, props]) => ({ name, props }));

/** Each recorded setting passes core's check, as main stores it. */
function expectValid(): void {
  for (const { name, props } of settings()) {
    const problem = eventProblem({
      session: '0123456789abcdef',
      seq: 0,
      at: 1,
      client: 'mac',
      actor: 'person',
      version: '1.4.0',
      channel: 'stable',
      os: 'macos',
      osVersion: '26.1',
      kind: 'setting',
      name,
      props,
    });
    expect(problem, name).toBeNull();
  }
}

const failSave = () =>
  savePreferences.mockImplementationOnce(() => {
    throw new Error('disk full');
  });

beforeEach(() => {
  record.mockClear();
  savePreferences.mockReset();
  gitUpdate.mockReset();
  meaningSetEnabled.mockReset();
  registerShortcut.mockReset();
  registerShortcut.mockReturnValue(true);
  showMessageBox.mockClear();
  state.preferences = {};
  state.holdingInput = false;
  state.reopening = false;
  state.quitting = false;
  state.saveMainState = null;
});
afterEach(() => expectValid());

describe('settingValueProps (core, shared with the page)', () => {
  it('sends a switch, a whole number and a listed word as themselves, other text as changed', () => {
    expect(settingValueProps('menuBar.icon', false)).toEqual({ value: false });
    expect(settingValueProps('git.pushAfter', 30)).toEqual({ value: 30 });
    expect(settingValueProps('updates.channel', 'alpha')).toEqual({ value: 'alpha' });
    expect(settingValueProps('updates.channel', 'nightly')).toEqual({ changed: true });
    expect(settingValueProps('capture.hotkey', 'Control+Alt+Space')).toEqual({ changed: true });
    expect(settingValueProps('capture.hotkey', null)).toEqual({ changed: true });
  });
});

describe('menuBar.icon (tray-control.ts)', () => {
  const makeTray = () =>
    createTrayControl({
      mac: false,
      macWindows: false,
      state,
      preferencesFile: () => '/nowhere/preferences.json',
      savePreferences,
      currentHotkey: () => ({
        accelerator: 'Control+Alt+Space',
        registered: false,
        certain: false,
      }),
      recordSetting,
      recordMenu: () => undefined,
      showCapture: () => undefined,
      openInMain: () => ({}) as BrowserWindow,
      deliverToMain: () => undefined,
      createTray: () => ({ setContextMenu: () => undefined, destroy: () => undefined }),
      log: () => undefined,
    });

  it('is recorded once Show in the Menu Bar is saved', () => {
    const tray = makeTray();
    expect(tray.setMenuBarIcon(false)).toBe(false);
    expect(savePreferences).toHaveBeenCalledOnce();
    expect(settings()).toEqual([{ name: 'menuBar.icon', props: { value: false } }]);
    expect(tray.setMenuBarIcon(true)).toBe(true);
    expect(settings().at(-1)).toEqual({ name: 'menuBar.icon', props: { value: true } });
  });

  it('records nothing when the save fails, or nothing changes', () => {
    const tray = makeTray();
    failSave();
    expect(tray.setMenuBarIcon(false)).toBe(true);
    expect(tray.setMenuBarIcon(true)).toBe(true);
    expect(settings()).toEqual([]);
  });
});

describe('titleBar.compact (mac-window-control.ts)', () => {
  const from = { isDestroyed: () => false } as unknown as BrowserWindow;
  const makeTitleBar = () =>
    createTitleBarController({
      state,
      windows: {
        all: () => [],
        active: null,
        kindOf: () => 'main',
        remove: () => undefined,
      },
      showMessageBox,
      preferencesFile: () => '/nowhere/preferences.json',
      savePreferences,
      storeNow: () => Promise.resolve('saved'),
      windowState: () => ({ keepOnTop: false, fullScreen: false, zoom: 1 }),
      createMainWindow: () => ({ once: () => undefined }) as unknown as BrowserWindow,
      createNoteWindow: () => ({ once: () => undefined }) as unknown as BrowserWindow,
      recordSetting,
      log: () => undefined,
    });

  it('is recorded once saved, before the windows reopen', async () => {
    const titleBar = makeTitleBar();
    await expect(titleBar.setCompactTitleBar(from, false)).resolves.toEqual({
      compact: false,
      reopened: true,
    });
    expect(settings()).toEqual([{ name: 'titleBar.compact', props: { value: false } }]);
    // The windows reopen after the page has its answer, and the setting was recorded by then.
    expect(state.reopening).toBe(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(state.reopening).toBe(false);
  });

  it('records nothing when the save fails, or the person cancels', async () => {
    const titleBar = makeTitleBar();
    failSave();
    await expect(titleBar.setCompactTitleBar(from, false)).resolves.toEqual({
      compact: true,
      reopened: false,
    });
    showMessageBox.mockResolvedValueOnce({ response: 1 });
    await titleBar.setCompactTitleBar(from, false);
    expect(settings()).toEqual([]);
  });
});

describe('capture.hotkey (capture-hotkey.ts)', () => {
  const makeHotkey = () =>
    createCaptureHotkey({
      platform: 'darwin',
      globalShortcut: {
        register: registerShortcut,
        isRegistered: () => true,
        unregister: () => undefined,
      },
      state,
      preferencesFile: () => '/nowhere/preferences.json',
      savePreferences,
      recordSetting,
      recordCommand: () => undefined,
      showCapture: () => undefined,
      onChanged: () => undefined,
      log: () => undefined,
    });

  it('is recorded once saved, only as changed', () => {
    const hotkey = makeHotkey();
    expect(hotkey.set('Control+Shift+F7')).not.toHaveProperty('error');
    expect(savePreferences).toHaveBeenCalledOnce();
    expect(settings()).toEqual([{ name: 'capture.hotkey', props: { changed: true } }]);
  });

  it('records nothing when the keys are refused, taken or not saved', () => {
    const hotkey = makeHotkey();
    expect(hotkey.set('not keys')).toHaveProperty('error');
    registerShortcut.mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect(hotkey.set('Control+Shift+F8')).toHaveProperty('error');
    failSave();
    expect(() => hotkey.set('Control+Shift+F9')).toThrow('disk full');
    expect(settings()).toEqual([]);
  });
});

describe('git.pushAfter, git.pullEvery and git.signCommits (ipc/git.ts)', () => {
  const view = { localId: 'n1', pushDelayS: 30, pullEveryMin: 5, sign: false };
  const makeHarness = () => {
    const harness = createIpcHarness();
    registerGitIpc(harness.ipc, {
      gitNotebooks: {
        list: () => Promise.resolve([]),
        add: vi.fn(),
        remove: vi.fn(),
        update: gitUpdate,
        setToken: vi.fn(),
        purgeCheck: vi.fn(),
        restoreCheck: vi.fn(),
        purgesToConfirm: vi.fn(),
        writerSecret: vi.fn(),
        op: vi.fn(),
        cancel: vi.fn(),
        identity: vi.fn(),
        forAgents: () => Promise.resolve([]),
      },
      githubToken: { logins: () => Promise.resolve([]), token: () => Promise.resolve(null) },
      fromMainWindow: () => true,
      recordSetting,
    });
    return harness;
  };

  it('records each of the three once the notebook is written, as it now has it', async () => {
    const harness = makeHarness();
    gitUpdate.mockResolvedValue({ ok: true, value: view });
    await harness.invoke('gitUpdate', { caller: 'window', gesture: true }, 'n1', {
      pushDelayS: 30,
    });
    await harness.invoke('gitUpdate', { caller: 'window', gesture: true }, 'n1', {
      pullEveryMin: 5,
    });
    await harness.invoke('gitUpdate', { caller: 'window', gesture: true }, 'n1', { sign: false });
    expect(settings()).toEqual([
      { name: 'git.pushAfter', props: { value: 30 } },
      { name: 'git.pullEvery', props: { value: 5 } },
      { name: 'git.signCommits', props: { value: false } },
    ]);
  });

  it('records nothing when the write is refused, or for a rename, a branch or an identity', async () => {
    const harness = makeHarness();
    gitUpdate.mockResolvedValueOnce({ ok: false, error: { code: 'invalid_request' } });
    await harness.invoke('gitUpdate', { caller: 'window', gesture: true }, 'n1', { pushDelayS: 2 });
    gitUpdate.mockResolvedValue({ ok: true, value: view });
    await harness.invoke('gitUpdate', { caller: 'window', gesture: true }, 'n1', { name: 'Work' });
    await harness.invoke('gitUpdate', { caller: 'window', gesture: true }, 'n1', {
      branchName: 'Work',
    });
    await harness.invoke('gitUpdate', { caller: 'window', gesture: true }, 'n1', { author: null });
    expect(settings()).toEqual([]);
  });
});

describe('meaning.enabled (ipc/meaning.ts)', () => {
  const makeHarness = () => {
    const harness = createIpcHarness();
    registerMeaningIpc(harness.ipc, {
      meaning: {
        status: vi.fn(),
        update: vi.fn(),
        close: vi.fn(),
        search: vi.fn(),
        wake: vi.fn(),
        setEnabled: meaningSetEnabled,
        removeModel: vi.fn(),
        removeIndex: vi.fn(),
      },
      recordSetting,
    });
    return harness;
  };

  it('is recorded once the service has the switch', async () => {
    const harness = makeHarness();
    meaningSetEnabled.mockResolvedValue({ state: 'off', enabled: false });
    await expect(
      harness.invoke('meaningSetEnabled', { caller: 'main', gesture: true }, false),
    ).resolves.toEqual({ state: 'off', enabled: false });
    expect(settings()).toEqual([{ name: 'meaning.enabled', props: { value: false } }]);
  });

  it('records nothing when the write fails, or the value is not a switch', async () => {
    const harness = makeHarness();
    meaningSetEnabled.mockRejectedValueOnce(new Error('service gone'));
    await expect(
      harness.invoke('meaningSetEnabled', { caller: 'main', gesture: true }, true),
    ).rejects.toThrow('service gone');
    await expect(
      harness.invoke('meaningSetEnabled', { caller: 'main', gesture: true }, 'yes'),
    ).resolves.toBeNull();
    expect(settings()).toEqual([]);
  });
});

describe('updates.auto and updates.channel (updater.ts)', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'penmoss-setting-events-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const updates = (at: string) =>
    new Updates({
      mode: () => 'development',
      dir: at,
      log: () => undefined,
      recordSetting,
    });

  it('records the switch and the channel once updates.json is written', async () => {
    const kept = updates(dir);
    await kept.setAuto(true);
    await kept.setChannel('alpha');
    // The channel it already has: nothing written, nothing recorded.
    await kept.setChannel('alpha');
    expect(settings()).toEqual([
      { name: 'updates.auto', props: { value: true } },
      { name: 'updates.channel', props: { value: 'alpha' } },
    ]);
  });

  it('records nothing when updates.json cannot be written', async () => {
    // Its folder is a file: the write fails.
    const file = join(dir, 'not-a-folder');
    await writeFile(file, '');
    const kept = updates(file);
    await expect(kept.setAuto(true)).rejects.toThrow();
    await expect(kept.setChannel('alpha')).rejects.toThrow();
    expect(settings()).toEqual([]);
  });
});
