import { describe, expect, it, vi } from 'vitest';
import {
  dispatchExtensionMessage,
  sendExtensionMessage,
  type ExtensionMessageHandlers,
  type ExtensionStatusSnapshot,
} from '../src/extension-messages';

const STATUS: ExtensionStatusSnapshot = {
  kind: 'mac',
  label: 'Through This Mac',
  writerLabel: 'Chrome on this Mac',
  relayUrl: null,
  login: null,
  macVersion: '1.0.0',
  macAppRunning: true,
  version: '1.0.0',
};

function stubHandlers(): ExtensionMessageHandlers {
  return {
    'penmoss:status': vi.fn(() => STATUS),
    'penmoss:list': vi.fn(() => []),
    'penmoss:gitOp': vi.fn(({ wire }: { readonly wire: string }) => ({ wire })),
    'penmoss:writerSecret': vi.fn(() => ({ ok: true as const, value: 'secret' })),
    'penmoss:resumeWriter': vi.fn(() => null),
    'penmoss:keepWriter': vi.fn(() => ({ ok: true })),
    'penmoss:relay:signIn': vi.fn(() => ({ ok: true as const, status: STATUS })),
    'penmoss:relay:signOut': vi.fn(() => ({ ok: true as const })),
    'penmoss:open': vi.fn(() => ({ opened: true })),
    'penmoss:openPanel': vi.fn(() => ({ ok: true })),
    'penmoss:analytics': vi.fn(() => ({ enabled: true })),
    'penmoss:clip:takePending': vi.fn(() => null),
    'penmoss:clip:readActiveTab': vi.fn(() => ({
      ok: false as const,
      reason: 'scheme' as const,
    })),
    'penmoss:clip:hasScreenshotPermission': vi.fn(() => ({ granted: true })),
    'penmoss:clip:screenshot': vi.fn(() => ({ ok: true as const, base64: 'AA==', cut: false })),
    'penmoss:clipLinkedPage': vi.fn(() => ({ ok: false as const, reason: 'network' as const })),
    'penmoss:clipPicture': vi.fn(() => ({ ok: true as const, base64: 'AA==' })),
  };
}

describe('extension-messages', () => {
  it('sends typed messages and dispatches them to matching handlers', async () => {
    const handlers = stubHandlers();
    const runtime = {
      sendMessage: (message: unknown) => dispatchExtensionMessage(handlers, message),
    };

    expect(await sendExtensionMessage(runtime, 'penmoss:status')).toEqual(STATUS);
    expect(await sendExtensionMessage(runtime, 'penmoss:status', { force: true })).toEqual(STATUS);
    expect(handlers['penmoss:status']).toHaveBeenCalledWith({
      type: 'penmoss:status',
      force: true,
    });

    expect(await sendExtensionMessage(runtime, 'penmoss:list')).toEqual([]);
    expect(
      await sendExtensionMessage(runtime, 'penmoss:gitOp', { localId: 'nb1', wire: 'AQ==' }),
    ).toEqual({ wire: 'AQ==' });
    expect(await sendExtensionMessage(runtime, 'penmoss:openPanel')).toEqual({ ok: true });
    expect(
      await sendExtensionMessage(runtime, 'penmoss:clipPicture', {
        url: 'https://example.com/a.png',
      }),
    ).toEqual({ ok: true, base64: 'AA==' });
  });

  it('returns null for malformed, unknown, or prototype-key messages', async () => {
    const handlers = stubHandlers();
    expect(await dispatchExtensionMessage(handlers, null)).toBeNull();
    expect(await dispatchExtensionMessage(handlers, 'penmoss:status')).toBeNull();
    expect(await dispatchExtensionMessage(handlers, {})).toBeNull();
    expect(await dispatchExtensionMessage(handlers, { type: 'penmoss:unknown' })).toBeNull();
    expect(await dispatchExtensionMessage(handlers, { type: 'toString' })).toBeNull();
    expect(await dispatchExtensionMessage(handlers, { type: 'constructor' })).toBeNull();
  });
});
