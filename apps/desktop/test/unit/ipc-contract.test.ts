import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { DEFAULT_LIMITS } from '@penmoss/analytics';
import { describe, expect, it, vi } from 'vitest';
import { IpcHandlers, sendEvent } from '../../src/ipc';
import { EVENT, INVOKE, NEEDS_A_PERSON, SEND, type Caller } from '../../src/ipc-contract';
import { registerAgentsIpc } from '../../src/ipc/agents';
import { registerAiIpc } from '../../src/ipc/ai';
import { registerAnalyticsIpc } from '../../src/ipc/analytics';
import { registerClipIpc } from '../../src/ipc/clip';
import { registerFeedbackIpc } from '../../src/ipc/feedback';
import { registerFramesIpc } from '../../src/ipc/frames';
import { registerGitIpc } from '../../src/ipc/git';
import { registerGitHubIpc } from '../../src/ipc/github';
import { registerMeaningIpc } from '../../src/ipc/meaning';
import { registerPageFolderIpc } from '../../src/ipc/page-folders';
import { registerUpdatesIpc } from '../../src/ipc/updates';
import { registerWindowIpc } from '../../src/ipc/window';
import { createIpcHarness, fakeEvent } from './ipc-test-kit';

// The IPC contract (A224, A503, A712, A1479): policy lives once in `apps/desktop/src/ipc-contract.ts`
// (so adding an IPC call touches at most 4 files), while this suite verifies its structural rules,
// complete handler registration across all 12 IPC modules, and `IpcHandlers` guard/gesture mechanics.

const VALID_CALLERS = new Set<Caller>(['app', 'window', 'main', 'mac']);

function registerAllIpc(harness: ReturnType<typeof createIpcHarness>): void {
  const noop = vi.fn();
  registerAgentsIpc(harness.ipc, {
    localAgents: {
      list: noop,
      disconnect: noop,
      cliStatus: noop,
      installCli: noop,
      removeCli: noop,
    },
    nativeHostInstaller: { status: noop, connect: noop, disconnect: noop },
  });
  registerAiIpc(harness.ipc, {
    aiProviders: {
      status: noop,
      saveKey: noop,
      removeKey: noop,
      markAsked: noop,
      test: noop,
      describe: noop,
    },
  });
  registerAnalyticsIpc(harness.ipc, {
    analytics: {
      recordPage: noop,
      status: noop,
      answer: noop,
      setSharing: noop,
      resetId: noop,
      forget: noop,
      page: noop,
      preview: noop,
      setLimits: noop,
      limits: DEFAULT_LIMITS,
    },
    logFile: {
      path: '/tmp/penmoss.log',
      write: noop,
      flushed: () => Promise.resolve(undefined),
      report: noop,
    },
    showItemInFolder: noop,
  });
  registerClipIpc(harness.ipc, { clipPage: noop, clipPicture: noop, clipRender: noop });
  registerFeedbackIpc(harness.ipc, { fileFeedback: noop, log: noop });
  registerFramesIpc(harness.ipc, { signFrame: noop });
  registerGitIpc(harness.ipc, {
    gitNotebooks: {
      list: noop,
      add: noop,
      remove: noop,
      update: noop,
      setToken: noop,
      purgeCheck: noop,
      restoreCheck: noop,
      purgesToConfirm: noop,
      writerSecret: noop,
      op: noop,
      cancel: noop,
      identity: noop,
      forAgents: noop,
    },
    githubToken: { logins: noop, token: noop },
    fromMainWindow: () => true,
    recordSetting: noop,
  });
  registerGitHubIpc(harness.ipc, {
    githubBrowse: {
      repos: noop,
      folders: noop,
      branches: noop,
      owners: noop,
      create: noop,
      gitLogin: noop,
      pluginLatest: noop,
      plugin: noop,
    },
    githubSignIn: { available: false, state: noop, start: noop, cancel: noop },
    githubToken: { status: noop, save: noop, remove: noop, makePrimary: noop },
  });
  registerMeaningIpc(harness.ipc, { meaning: null, recordSetting: noop });
  registerPageFolderIpc(harness.ipc, {
    openPageFolder: noop,
    writePageFolder: noop,
    closePageFolder: noop,
    pageFolderApps: noop,
    openPageFolderIn: noop,
    launchClaudeCode: noop,
  });
  registerUpdatesIpc(harness.ipc, {
    updates: {
      current: noop,
      check: noop,
      setAuto: noop,
      setChannel: noop,
      install: noop,
      acknowledge: noop,
    },
    releaseNotes: { refresh: noop, current: noop },
  });
  registerWindowIpc(harness.ipc, {
    state: { preferences: {}, mainMenus: null },
    windows: { main: null, all: () => [], windowOf: () => null, setMenus: () => false },
    mainInbox: { take: () => null },
    themeWriter: { schedule: noop },
    clipboardGate: { allows: () => false },
    hotkeyGate: { check: () => null },
    writeClipboard: noop,
    setMenus: noop,
    applyMode: noop,
    applyBackground: noop,
    notifyOthers: noop,
    captureWindow: () => null,
    hideCapture: noop,
    showContextMenu: noop,
    print: noop,
    macWindowOf: () => null,
    windowState: noop,
    keepOnTop: noop,
    setCompactTitleBar: noop,
    setMenuBarIcon: noop,
    setQuickAccess: noop,
    currentHotkey: noop,
    setHotkey: noop,
  });
}

describe('the IPC contract', () => {
  it('names every channel once under the penmoss: namespace', () => {
    const channels = [
      ...Object.values(INVOKE).map((rule) => rule.channel),
      ...Object.values(SEND).map((rule) => rule.channel),
      ...Object.values(EVENT),
    ];
    expect(new Set(channels).size).toBe(channels.length);
    for (const channel of channels) expect(channel).toMatch(/^penmoss:[a-z-]+(:[a-z-]+)?$/);
  });

  it('gives every invoke and send rule a valid caller and gesture shape', () => {
    for (const [name, rule] of Object.entries(INVOKE)) {
      expect(VALID_CALLERS.has(rule.from), `${name}.from`).toBe(true);
      if ('gesture' in rule) {
        const gesture = rule.gesture;
        expect(
          gesture === 'handler' || (typeof gesture === 'object' && 'refused' in gesture),
          `${name}.gesture`,
        ).toBe(true);
      }
    }
    const unguardedSends = Object.entries(SEND)
      .filter(([, rule]) => rule.from === null)
      .map(([name]) => name);
    expect(unguardedSends).toEqual(['saved']);
    for (const [name, rule] of Object.entries(SEND)) {
      if (rule.from !== null) expect(VALID_CALLERS.has(rule.from), `${name}.from`).toBe(true);
    }
  });

  it('registers a handler for every INVOKE and every guarded SEND, with no duplicates', () => {
    const harness = createIpcHarness();
    registerAllIpc(harness);

    expect(harness.duplicateHandles).toEqual([]);
    expect(harness.duplicateSends).toEqual([]);

    const expectedInvokes = Object.values(INVOKE)
      .map((rule) => rule.channel)
      .sort();
    expect([...harness.handles.keys()].sort()).toEqual(expectedInvokes);

    const expectedSends = Object.values(SEND)
      .filter((rule) => rule.from !== null)
      .map((rule) => rule.channel)
      .sort();
    expect([...harness.sends.keys()].sort()).toEqual(expectedSends);
  });
});

describe('IpcHandlers', () => {
  /** Main's check, for a sender that is the window `caller` names (main ⊂ window ⊂ app). */
  const allows = (wanted: Caller, event: IpcMainEvent | IpcMainInvokeEvent) => {
    const caller = (event as unknown as { caller: Caller }).caller;
    const rank = { app: 0, window: 1, main: 2, mac: 1 } as const;
    return wanted === 'mac' ? caller === 'mac' : rank[caller] >= rank[wanted];
  };

  it('answers a call only from the windows its rule allows', async () => {
    const harness = createIpcHarness(allows);
    const calls: unknown[][] = [];
    harness.ipc.handle('agentsList', (_call, localId) => {
      calls.push([localId]);
      return null;
    });
    const handler = harness.handles.get(INVOKE.agentsList.channel)!;
    expect(await handler(fakeEvent('window'), 'n1')).toBeNull();
    expect(calls).toEqual([]);
    await handler(fakeEvent('main'), 'n1');
    expect(calls).toEqual([['n1']]);
  });

  it("answers a refused caller with the rule's own refusal", async () => {
    const harness = createIpcHarness(allows);
    harness.ipc.handle('meaningUpdate', () => ['n1']);
    harness.ipc.handle('clipboardWrite', () => true);
    const update = harness.handles.get(INVOKE.meaningUpdate.channel)!;
    expect(await update(fakeEvent('window'), 'b1', [])).toEqual(['n1']);
    expect(await update(fakeEvent('app'), 'b1', [])).toEqual([]);
    // Not one of the app's own pages at all.
    const write = harness.handles.get(INVOKE.clipboardWrite.channel)!;
    expect(await write(fakeEvent('elsewhere'), true, { text: 'x' })).toBe(false);
    expect(await write(fakeEvent('app'), true, { text: 'x' })).toBe(true);
  });

  it('takes the gesture off the front, and refuses without one where the rule says', async () => {
    const harness = createIpcHarness(allows);
    const seen: unknown[][] = [];
    harness.ipc.handle('gitRemove', ({ gesture }, localId, unpushed) => {
      seen.push([gesture, localId, unpushed]);
      return { ok: true, value: { notebookId: 'b1' } };
    });
    const remove = harness.handles.get(INVOKE.gitRemove.channel)!;
    expect(await remove(fakeEvent('window'), false, 'n1', 2)).toEqual(NEEDS_A_PERSON);
    expect(seen).toEqual([]);
    expect(await remove(fakeEvent('window'), true, 'n1', 2)).toEqual({
      ok: true,
      value: { notebookId: 'b1' },
    });
    expect(seen).toEqual([[true, 'n1', 2]]);
    // Only `true` is a gesture: a page cannot pass a truthy stand-in.
    expect(await remove(fakeEvent('window'), 'yes', 'n1', 2)).toEqual(NEEDS_A_PERSON);
  });

  it('hands the gesture to a handler that decides with it, and none to calls without one', async () => {
    const harness = createIpcHarness(allows);
    const seen: unknown[][] = [];
    harness.ipc.handle('gitUpdate', ({ gesture }, localId, patch) => {
      seen.push([gesture, localId, patch]);
      return null;
    });
    harness.ipc.handle('gitSecret', ({ gesture }, localId, value) => {
      seen.push([gesture, localId, value]);
      return null;
    });
    await harness.handles.get(INVOKE.gitUpdate.channel)!(fakeEvent('window'), false, 'n1', {
      sign: true,
    });
    await harness.handles.get(INVOKE.gitSecret.channel)!(fakeEvent('window'), 'n1', 'secret');
    expect(seen).toEqual([
      [false, 'n1', { sign: true }],
      [false, 'n1', 'secret'],
    ]);
  });

  it('drops a message from a window its rule does not allow', () => {
    const harness = createIpcHarness(allows);
    const seen: unknown[] = [];
    harness.ipc.on('quickAccessSet', (_call, pins) => seen.push(pins));
    const listener = harness.sends.get(SEND.quickAccessSet.channel)!;
    listener(fakeEvent('main'), [{ id: 'a', title: '' }]);
    listener(fakeEvent('mac'), [{ id: 'b', title: '' }]);
    expect(seen).toEqual([[{ id: 'b', title: '' }]]);
  });

  it('refuses to register a message main checks itself', () => {
    const { raw } = createIpcHarness(allows);
    expect(() => new IpcHandlers(raw, allows).on('saved', () => undefined)).toThrow();
  });

  it('sends events on their channel', () => {
    const sent: unknown[][] = [];
    const contents = { send: (...args: unknown[]) => sent.push(args) };
    sendEvent(contents, 'openPath', '/notes/x');
    sendEvent(contents, 'gitChanged');
    expect(sent).toEqual([[EVENT.openPath, '/notes/x'], [EVENT.gitChanged]]);
  });
});
