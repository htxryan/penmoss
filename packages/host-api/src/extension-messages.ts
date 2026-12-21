/**
 * Typed request/response map for browser extension runtime messages (PEN-407 / T5).
 *
 * Shared between the extension's web pages (`apps/web/src/extension/`) and MV3 background worker
 * (`apps/extension/src/`). Only production messages live here — test-only `penmoss:test:*` hooks
 * stay isolated in `apps/extension/src/test-hooks.ts`.
 */
import type { ClipReason } from '@penmoss/core/clip';
import type { WriterRecord } from '@penmoss/git-notebook';
import type { GitAnswer, GitNotebookInfo } from './git';

export type ExtensionBackendKind = 'mac' | 'relay' | 'fake' | 'none';

export interface ExtensionStatusSnapshot {
  readonly kind: ExtensionBackendKind;
  readonly label: string;
  readonly writerLabel: string;
  readonly relayUrl: string | null;
  readonly login: string | null;
  readonly macVersion: string | null;
  readonly macAppRunning: boolean;
  readonly version: string;
}

export type ContextMenuActionId =
  | 'penmoss.save-selection'
  | 'penmoss.add-selection-today'
  | 'penmoss.save-link'
  | 'penmoss.clip-linked-page'
  | 'penmoss.save-picture'
  | 'penmoss.clip-page';

interface TabSnapshot {
  readonly tabId: number;
  readonly url: string;
  readonly title: string;
  readonly html: string;
  readonly selection: string;
  readonly width: number;
  readonly height: number;
  readonly cut: boolean;
}

export interface PendingClipAction {
  readonly kind: ContextMenuActionId;
  readonly tabId?: number;
  readonly url: string;
  readonly title: string;
  readonly html?: string;
  readonly selection?: string;
  readonly linkUrl?: string;
  readonly srcUrl?: string;
  readonly width?: number;
  readonly height?: number;
  readonly cut?: boolean;
  readonly autoSave?: boolean;
}

export type ReadTabAnswer =
  | { readonly ok: true; readonly snapshot: TabSnapshot }
  | { readonly ok: false; readonly reason: ClipReason };

export type ScreenshotAnswer =
  | { readonly ok: true; readonly base64: string; readonly cut: boolean }
  | { readonly ok: false; readonly reason: 'screenshot'; readonly needsPermission?: boolean };

export type ExtensionClipPageResponse =
  | {
      readonly ok: true;
      readonly url: string;
      readonly contentType: string | null;
      readonly base64: string;
    }
  | { readonly ok: false; readonly reason: ClipReason; readonly status?: number };

export type ExtensionClipPictureResponse =
  | { readonly ok: true; readonly base64: string }
  | { readonly ok: false; readonly reason: ClipReason; readonly status?: number };

export type ExtensionRelaySignInResponse =
  | { readonly ok: true; readonly status: ExtensionStatusSnapshot }
  | { readonly ok: false; readonly error: string };

/** All 17 production runtime messages exchanged between extension pages and background worker. */
export interface ExtensionMessages {
  readonly 'penmoss:status': {
    readonly req: { readonly force?: boolean };
    readonly res: ExtensionStatusSnapshot;
  };
  readonly 'penmoss:list': {
    readonly req: Record<string, never>;
    readonly res: readonly GitNotebookInfo[];
  };
  readonly 'penmoss:gitOp': {
    readonly req: { readonly localId: string; readonly wire: string };
    readonly res: { readonly wire: string };
  };
  readonly 'penmoss:writerSecret': {
    readonly req: { readonly localId: string; readonly value?: string | undefined };
    readonly res: GitAnswer<string | null>;
  };
  readonly 'penmoss:resumeWriter': {
    readonly req: { readonly localId: string };
    readonly res: WriterRecord | null;
  };
  readonly 'penmoss:keepWriter': {
    readonly req: { readonly localId: string; readonly record: WriterRecord };
    readonly res: { readonly ok: boolean };
  };
  readonly 'penmoss:relay:signIn': {
    readonly req: { readonly relayUrl: string };
    readonly res: ExtensionRelaySignInResponse;
  };
  readonly 'penmoss:relay:signOut': {
    readonly req: Record<string, never>;
    readonly res: { readonly ok: true };
  };
  readonly 'penmoss:open': {
    readonly req: { readonly target: string };
    readonly res: { readonly opened: boolean };
  };
  readonly 'penmoss:openPanel': {
    readonly req: Record<string, never>;
    readonly res: { readonly ok: boolean };
  };
  readonly 'penmoss:analytics': {
    readonly req: { readonly call: Record<string, unknown> };
    readonly res: unknown;
  };
  readonly 'penmoss:clip:takePending': {
    readonly req: Record<string, never>;
    readonly res: PendingClipAction | null;
  };
  readonly 'penmoss:clip:readActiveTab': {
    readonly req: { readonly tabId?: number };
    readonly res: ReadTabAnswer;
  };
  readonly 'penmoss:clip:hasScreenshotPermission': {
    readonly req: Record<string, never>;
    readonly res: { readonly granted: boolean };
  };
  readonly 'penmoss:clip:screenshot': {
    readonly req: {
      readonly tabId?: number;
      readonly width?: number;
      readonly height?: number;
      readonly cut?: boolean;
    };
    readonly res: ScreenshotAnswer;
  };
  readonly 'penmoss:clipLinkedPage': {
    readonly req: { readonly url: string };
    readonly res: ExtensionClipPageResponse;
  };
  readonly 'penmoss:clipPicture': {
    readonly req: { readonly url: string };
    readonly res: ExtensionClipPictureResponse;
  };
}

export type ExtensionMessageType = keyof ExtensionMessages;

export type ExtensionMessageHandlers = {
  readonly [K in ExtensionMessageType]: (
    req: ExtensionMessages[K]['req'],
  ) => Promise<ExtensionMessages[K]['res']> | ExtensionMessages[K]['res'];
};

export interface ExtensionRuntimeLike {
  sendMessage(message: unknown): Promise<unknown>;
}

/** Sends a typed runtime message to the extension background worker. */
export function sendExtensionMessage<K extends ExtensionMessageType>(
  runtime: ExtensionRuntimeLike,
  type: K,
  ...args: Record<string, never> extends ExtensionMessages[K]['req']
    ? [payload?: ExtensionMessages[K]['req']]
    : [payload: ExtensionMessages[K]['req']]
): Promise<ExtensionMessages[K]['res']> {
  const payload = args[0];
  const message = payload ? { ...payload, type } : { type };
  const send = runtime.sendMessage.bind(runtime) as <R>(msg: unknown) => Promise<R>;
  return send<ExtensionMessages[K]['res']>(message);
}

/**
 * Dispatches an incoming runtime message against a typed handler table.
 * Returns `null` when `message` is malformed or has an unknown/prototype type key.
 */
export async function dispatchExtensionMessage(
  handlers: ExtensionMessageHandlers,
  message: unknown,
): Promise<unknown> {
  if (!message || typeof message !== 'object') return null;
  const raw = message as Record<string, unknown>;
  const type = raw['type'];
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(handlers, type)) {
    return null;
  }
  const handler = handlers[type as ExtensionMessageType] as (
    req: Record<string, unknown>,
  ) => unknown;
  return await handler(raw);
}
