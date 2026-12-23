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

/**
 * Opens the side panel (Firefox: sidebar), and says whether the browser did. With `windowId` (a
 * shortcut's tab says it) nothing is waited for first: the browser opens it only while it is
 * still answering the key or the click.
 */
export async function openSidePanel(
  api: BrowserApi | undefined,
  windowId?: number,
): Promise<{ readonly ok: boolean }> {
  const opened = (opening: Promise<void>) =>
    opening.then(
      () => ({ ok: true }),
      () => ({ ok: false }),
    );
  if (api?.sidebarAction) return opened(api.sidebarAction.open());
  if (!api?.sidePanel) return { ok: false };
  if (windowId !== undefined) return opened(api.sidePanel.open({ windowId }));
  const win = await api.windows?.getCurrent().catch(() => null);
  return win?.id === undefined ? { ok: false } : opened(api.sidePanel.open({ windowId: win.id }));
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
