/**
 * Relay backend adapter for the extension background worker (PEN-407 / T5).
 *
 * Reads the stored rolling bearer token from `storage.local`, proxies git/writer/clip/analytics
 * requests through `relay-backend.ts`, and clears stored auth when the relay replies 401.
 */
import { fromBase64 as base64ToBytes, toBase64 as bytesToBase64 } from '@penmoss/core/base64';
import type { WriterRecord } from '@penmoss/git-notebook';
import type { GitAnswer, GitNotebookInfo } from '@penmoss/host-api';
import type {
  ExtensionClipPageResponse,
  ExtensionClipPictureResponse,
} from '@penmoss/host-api/extension-messages';
import {
  clearRelayAuth,
  listRelayNotebooks,
  readRelayAuth,
  relayAnalyticsCall,
  relayClipPage,
  relayClipPicture,
  relayGitOp,
  relayWriterCall,
  saveRelayAuth,
  signInToRelay,
  signOutOfRelay,
  type ExtensionIdentityApi,
  type ExtensionStorageArea,
  type StoredRelayAuth,
} from '../relay-backend';
import { wireError, type BackgroundBackend } from './types';

export interface RelayBackgroundOptions {
  readonly storage: ExtensionStorageArea;
  readonly fetch?: typeof fetch;
}

export class RelayBackgroundBackend implements BackgroundBackend {
  private readonly http: typeof fetch;

  constructor(private readonly options: RelayBackgroundOptions) {
    this.http = options.fetch ?? fetch;
  }

  readAuth(): Promise<StoredRelayAuth | null> {
    return readRelayAuth(this.options.storage);
  }

  saveAuth(auth: StoredRelayAuth): Promise<void> {
    return saveRelayAuth(this.options.storage, auth);
  }

  clearAuth(): Promise<void> {
    return clearRelayAuth(this.options.storage);
  }

  signIn(opts: {
    readonly rawUrl: string;
    readonly extensionId: string;
    readonly origin: string;
    readonly identity: ExtensionIdentityApi;
    readonly label: string;
  }) {
    return signInToRelay({
      ...opts,
      storage: this.options.storage,
    });
  }

  signOut(): Promise<void> {
    return signOutOfRelay(this.options.storage, this.http);
  }

  async listNotebooks(): Promise<readonly GitNotebookInfo[]> {
    const auth = await this.readAuth();
    if (!auth) return [];
    const listed = await listRelayNotebooks(auth, this.http);
    if (listed.signedOut) await this.clearAuth();
    return listed.notebooks;
  }

  async gitOp(localId: string, wire: string): Promise<{ readonly wire: string }> {
    const auth = await this.readAuth();
    if (!auth) {
      return wireError('offline', 'Connect this Mac or sign in to your relay.');
    }
    const answer = await relayGitOp(auth, localId, base64ToBytes(wire), this.http);
    if (!answer) {
      return wireError('network', 'The relay can’t be reached. Check your connection.');
    }
    if (answer.status === 401) await this.clearAuth();
    return { wire: bytesToBase64(answer.bytes) };
  }

  async writerSecret(localId: string, value?: string): Promise<GitAnswer<string | null>> {
    const auth = await this.readAuth();
    if (!auth) {
      return { ok: false, error: { code: 'offline', message: 'Not connected.' } };
    }
    const call = typeof value === 'string' ? { action: 'set', secret: value } : { action: 'get' };
    return (await relayWriterCall(auth, localId, call, this.http)) as GitAnswer<string | null>;
  }

  async resumeWriter(localId: string): Promise<WriterRecord | null> {
    const auth = await this.readAuth();
    if (!auth) return null;
    const answer = await relayWriterCall(auth, localId, { action: 'resume' }, this.http);
    return answer.ok ? ((answer.value as WriterRecord | null | undefined) ?? null) : null;
  }

  async keepWriter(localId: string, record: WriterRecord): Promise<{ readonly ok: boolean }> {
    const auth = await this.readAuth();
    if (!auth) return { ok: false };
    await relayWriterCall(auth, localId, { action: 'keep', record }, this.http);
    return { ok: true };
  }

  async clipLinkedPage(url: string): Promise<ExtensionClipPageResponse> {
    const auth = await this.readAuth();
    if (!auth) return { ok: false, reason: 'network' };
    const fetched = await relayClipPage(auth, url, this.http);
    if (!fetched.ok) return fetched;
    return {
      ok: true,
      url: fetched.url,
      contentType: fetched.contentType,
      base64: bytesToBase64(fetched.bytes),
    };
  }

  async clipPicture(url: string): Promise<ExtensionClipPictureResponse> {
    const auth = await this.readAuth();
    if (!auth) return { ok: false, reason: 'network' };
    const answer = await relayClipPicture(auth, url, this.http);
    if (!answer.ok) return answer;
    return { ok: true, base64: bytesToBase64(answer.bytes) };
  }

  async analytics(call: Record<string, unknown>): Promise<unknown> {
    const auth = await this.readAuth();
    if (!auth) return null;
    return relayAnalyticsCall(auth, call, this.http);
  }
}
