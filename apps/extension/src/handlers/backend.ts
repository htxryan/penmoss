/**
 * Runtime message handlers for backend operations, relay auth, panel open, deep links, and usage
 * analytics (PEN-407 / T5).
 */
import type { ExtensionMessageHandlers } from '@penmoss/host-api/extension-messages';
import type { BackendSelector } from '../backends/selector';
import { wireError } from '../backends/types';
import type { BrowserApi } from '../browser-api';

export type BackendMessageHandlers = Pick<
  ExtensionMessageHandlers,
  | 'penmoss:status'
  | 'penmoss:list'
  | 'penmoss:gitOp'
  | 'penmoss:writerSecret'
  | 'penmoss:resumeWriter'
  | 'penmoss:keepWriter'
  | 'penmoss:relay:signIn'
  | 'penmoss:relay:signOut'
  | 'penmoss:open'
  | 'penmoss:openPanel'
  | 'penmoss:analytics'
>;

export async function openSidePanel(
  api: BrowserApi | undefined,
): Promise<{ readonly ok: boolean }> {
  if (api?.sidebarAction) {
    await api.sidebarAction.open().catch(() => null);
    return { ok: true };
  }
  if (api?.sidePanel && api.windows) {
    const win = await api.windows.getCurrent().catch(() => null);
    if (win?.id !== undefined) {
      await api.sidePanel.open({ windowId: win.id }).catch(() => null);
      return { ok: true };
    }
  }
  return { ok: false };
}

export function createBackendHandlers(opts: {
  readonly api: BrowserApi | undefined;
  readonly selector: BackendSelector;
}): BackendMessageHandlers {
  const { api, selector } = opts;
  return {
    'penmoss:status': (req) => selector.status(req.force === true),
    'penmoss:list': () => selector.listNotebooks(),
    'penmoss:gitOp': (req) => {
      if (typeof req.localId !== 'string' || typeof req.wire !== 'string') {
        return wireError('invalid', 'Invalid git op.');
      }
      return selector.gitOp(req.localId, req.wire);
    },
    'penmoss:writerSecret': (req) => {
      if (typeof req.localId !== 'string') {
        return { ok: false, error: { code: 'invalid', message: '' } };
      }
      return selector.writerSecret(req.localId, req.value);
    },
    'penmoss:resumeWriter': (req) => {
      if (typeof req.localId !== 'string') return null;
      return selector.resumeWriter(req.localId);
    },
    'penmoss:keepWriter': (req) => {
      if (typeof req.localId !== 'string' || !req.record) return { ok: true };
      return selector.keepWriter(req.localId, req.record);
    },
    'penmoss:relay:signIn': (req) => {
      const rawUrl = typeof req.relayUrl === 'string' ? req.relayUrl : '';
      if (!api?.identity) {
        return { ok: false, error: 'Browser identity sign-in is unavailable.' };
      }
      const extensionId = api.runtime?.id ?? '';
      const origin =
        typeof globalThis.location !== 'undefined'
          ? globalThis.location.origin
          : `chrome-extension://${extensionId}`;
      return selector.signInRelay({ rawUrl, extensionId, origin, identity: api.identity });
    },
    'penmoss:relay:signOut': async () => {
      await selector.signOutRelay();
      return { ok: true };
    },
    'penmoss:open': (req) => {
      const target = typeof req.target === 'string' ? req.target : '';
      return selector.open(target);
    },
    'penmoss:openPanel': () => openSidePanel(api),
    'penmoss:analytics': (req) => {
      if (!req.call || typeof req.call !== 'object') return null;
      return selector.analytics(req.call);
    },
  };
}
