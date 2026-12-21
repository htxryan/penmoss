import { describe, expect, it, vi } from 'vitest';
import type { WriterRecord } from '@penmoss/git-notebook';
import { extensionContentSecurityPolicy } from '@penmoss/host-api/csp';
import { isHostGit, onExtension, onMac, onRelay, type GitNotebookInfo } from '@penmoss/host-api';
import { emptyExtensionBackend, type ExtensionBackend } from '../../src/extension/backend';
import { extensionDesktop } from '../../src/extension/bridge';

const NOTEBOOK: GitNotebookInfo = {
  localId: 'nb-1',
  notebookId: '01JTESTNOTEBOOK00000000001',
  name: 'Personal',
  create: false,
  remote: 'https://github.com/htxryan/notes.git',
  repository: 'github.com/htxryan/notes',
  host: 'github.com',
  branch: 'main',
  dir: '',
  pushDelayS: 5,
  pullEveryMin: 1,
  sign: false,
  author: null,
  hasToken: true,
  filterIgnored: false,
};

function makeChannelPair() {
  const listenersA: Array<(event: MessageEvent) => void> = [];
  const listenersB: Array<(event: MessageEvent) => void> = [];
  const a = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: (data: unknown) => {
      const event = { data } as MessageEvent;
      b.onmessage?.(event);
      for (const listener of listenersB) listener(event);
    },
    close: () => undefined,
  } as unknown as BroadcastChannel;
  const b = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: (data: unknown) => {
      const event = { data } as MessageEvent;
      a.onmessage?.(event);
      for (const listener of listenersA) listener(event);
    },
    close: () => undefined,
  } as unknown as BroadcastChannel;
  return { a, b };
}

describe('extensionDesktop (PEN-254 T1)', () => {
  it('sets platform to extension and keeps onMac false', () => {
    const bridge = extensionDesktop({ backend: emptyExtensionBackend('0.1.0'), channel: null });
    expect(bridge.platform).toBe('extension');
    expect(bridge.version).toBe('0.1.0');
    expect(onExtension(bridge)).toBe(true);
    expect(onMac(bridge)).toBe(false);
    expect(onRelay(bridge)).toBe(false);
    // Extension host exposes only the portable git core, never Mac-only shell stubs.
    expect(bridge.menu).toBeUndefined();
    expect(bridge.theme).toBeUndefined();
    expect(bridge.capture).toBeUndefined();
    expect(bridge.gitManage).toBeUndefined();
    expect(bridge.gitOwnerChecks).toBeUndefined();
    expect(bridge.github).toBeUndefined();
    expect(bridge.agents).toBeUndefined();
    expect(bridge.cli).toBeUndefined();
  });

  it('delegates list, git.op, writerSecret, writers and cancel to the pluggable backend', async () => {
    let secret: string | null = null;
    let kept: WriterRecord | null = null;
    const cancelled: string[] = [];
    const onChangeCallbacks = new Set<() => void>();

    const backend: ExtensionBackend = {
      kind: 'fake',
      label: 'Test Backend',
      writerLabel: 'Chrome on this Mac',
      relayUrl: null,
      login: null,
      version: '1.2.3',
      listNotebooks: () => Promise.resolve([NOTEBOOK]),
      gitOp: vi.fn((localId: string, name: string, args: readonly unknown[]) =>
        Promise.resolve({ ok: true as const, value: { localId, name, args } }),
      ),
      cancel: (localId) => {
        cancelled.push(localId);
        return Promise.resolve();
      },
      writerSecret: (_localId, value) => {
        if (value !== undefined) secret = value;
        return Promise.resolve({ ok: true, value: secret });
      },
      resumeWriter: () => Promise.resolve(kept),
      keepWriter: (_localId, record) => {
        kept = record;
        return Promise.resolve();
      },
      onChange: (listener) => {
        onChangeCallbacks.add(listener);
        return () => onChangeCallbacks.delete(listener);
      },
    };

    const bridge = extensionDesktop({ backend, channel: null });
    expect(isHostGit(bridge.git)).toBe(true);
    if (!isHostGit(bridge.git)) throw new Error('expected HostGit');
    const git = bridge.git;
    expect(await git.list()).toEqual([NOTEBOOK]);
    expect(await git.op('nb-1', 'list', ['prefix'])).toEqual({
      ok: true,
      value: { localId: 'nb-1', name: 'list', args: ['prefix'] },
    });
    expect(git.writers?.label).toBe('Chrome on this Mac');
    expect(await git.writerSecret('nb-1', 'sec-1')).toEqual({ ok: true, value: 'sec-1' });
    expect(await git.writerSecret('nb-1')).toEqual({ ok: true, value: 'sec-1' });

    const record: WriterRecord = {
      id: 'w-1',
      secretHash: '0'.repeat(64),
      kind: 'device',
      label: 'Chrome on this Mac',
    };
    await git.writers?.keep('nb-1', record);
    expect(await git.writers?.resume('nb-1')).toEqual(record);

    await git.cancel('nb-1');
    expect(cancelled).toEqual(['nb-1']);

    const listSpy = vi.fn();
    const off = git.onChange(listSpy);
    for (const cb of onChangeCallbacks) cb();
    expect(listSpy).toHaveBeenCalledTimes(1);
    off();
  });

  it('syncs stored record announcements across extension pages over BroadcastChannel', () => {
    const { a, b } = makeChannelPair();
    const pageA = extensionDesktop({ backend: emptyExtensionBackend(), channel: a });
    const pageB = extensionDesktop({ backend: emptyExtensionBackend(), channel: b });

    const seen: Array<readonly string[] | undefined> = [];
    const off = pageB.onStoreChanged?.((ids) => seen.push(ids));
    pageA.stored?.(['nb-1/note-42']);
    expect(seen).toEqual([['nb-1/note-42']]);
    off?.();
  });

  it('produces a valid MV3 extension_pages CSP without unsafe-eval or remote scripts', () => {
    const csp = extensionContentSecurityPolicy();
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'self'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("base-uri 'none'");
  });
});
