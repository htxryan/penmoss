/**
 * Priority backend selector and failover coordinator for the extension background worker
 * (PEN-407 / T5).
 *
 * Priority order:
 * 1. Optional test fake backend (when active),
 * 2. Mac native messaging host (`app.penmoss.mac`),
 * 3. Owner's Penmoss relay over a stored rolling bearer token,
 * 4. Offline (`kind: 'none'`).
 *
 * When a Mac native request fails mid-flight, the selector marks the Mac backend disconnected,
 * broadcasts a backend/list change to open extension pages, and fails over cleanly to Relay.
 */
import type { WriterRecord } from '@penmoss/git-notebook';
import type { GitAnswer, GitNotebookInfo } from '@penmoss/host-api';
import type {
  ExtensionClipPageResponse,
  ExtensionClipPictureResponse,
  ExtensionRelaySignInResponse,
  ExtensionStatusSnapshot,
} from '@penmoss/host-api/extension-messages';
import { detectMacWriterLabel } from '../native-backend';
import { detectExtensionLabel, type ExtensionIdentityApi } from '../relay-backend';
import type { FakeBackgroundBackend } from './fake';
import type { NativeBackgroundBackend } from './native';
import type { RelayBackgroundBackend } from './relay';

export interface BackendSelectorOptions {
  readonly version: string;
  readonly native: NativeBackgroundBackend;
  readonly relay: RelayBackgroundBackend;
  readonly fake?: FakeBackgroundBackend | null;
  readonly relayWriterLabel?: () => string;
  readonly macWriterLabel?: () => string;
}

export class BackendSelector {
  private readonly relayWriterLabel: () => string;
  private readonly macWriterLabel: () => string;

  constructor(private readonly options: BackendSelectorOptions) {
    this.relayWriterLabel = options.relayWriterLabel ?? (() => detectExtensionLabel());
    this.macWriterLabel = options.macWriterLabel ?? (() => detectMacWriterLabel());
  }

  private get fake(): FakeBackgroundBackend | null {
    const fake = this.options.fake;
    return fake?.isActive ? fake : null;
  }

  probeMac(force = false) {
    if (this.fake) return Promise.resolve(null);
    return this.options.native.probe(force);
  }

  async status(force = false): Promise<ExtensionStatusSnapshot> {
    const version = this.options.version;
    const fake = this.fake;
    if (fake) {
      return {
        kind: 'fake',
        label: fake.label,
        writerLabel: 'Test Extension',
        relayUrl: null,
        login: null,
        macVersion: null,
        macAppRunning: false,
        version,
      };
    }
    const [mac, relayAuth] = await Promise.all([
      this.options.native.probe(force),
      this.options.relay.readAuth(),
    ]);
    if (mac) {
      return {
        kind: 'mac',
        label: 'Through This Mac',
        writerLabel: this.macWriterLabel(),
        relayUrl: relayAuth?.relayUrl ?? null,
        login: relayAuth?.login ?? null,
        macVersion: mac.version,
        macAppRunning: mac.appRunning,
        version,
      };
    }
    if (relayAuth) {
      return {
        kind: 'relay',
        label: 'Through Your Relay',
        writerLabel: this.relayWriterLabel(),
        relayUrl: relayAuth.relayUrl,
        login: relayAuth.login,
        macVersion: null,
        macAppRunning: false,
        version,
      };
    }
    return {
      kind: 'none',
      label: 'Not Connected',
      writerLabel: this.relayWriterLabel(),
      relayUrl: null,
      login: null,
      macVersion: null,
      macAppRunning: false,
      version,
    };
  }

  async signInRelay(opts: {
    readonly rawUrl: string;
    readonly extensionId: string;
    readonly origin: string;
    readonly identity: ExtensionIdentityApi;
  }): Promise<ExtensionRelaySignInResponse> {
    const label = this.relayWriterLabel();
    const result = await this.options.relay.signIn({ ...opts, label });
    if (!result.ok) return result;
    const mac = await this.probeMac();
    return {
      ok: true,
      status: mac
        ? {
            kind: 'mac',
            label: 'Through This Mac',
            writerLabel: this.macWriterLabel(),
            relayUrl: result.auth.relayUrl,
            login: result.auth.login,
            macVersion: mac.version,
            macAppRunning: mac.appRunning,
            version: this.options.version,
          }
        : {
            kind: 'relay',
            label: 'Through Your Relay',
            writerLabel: label,
            relayUrl: result.auth.relayUrl,
            login: result.auth.login,
            macVersion: null,
            macAppRunning: false,
            version: this.options.version,
          },
    };
  }

  signOutRelay(): Promise<void> {
    return this.options.relay.signOut();
  }

  async listNotebooks(): Promise<readonly GitNotebookInfo[]> {
    const fake = this.fake;
    if (fake) return fake.listNotebooks();
    const mac = await this.options.native.probe();
    if (mac) return mac.notebooks;
    return this.options.relay.listNotebooks();
  }

  private async tryMacThenRelay<T>(macOp: () => Promise<T>, relayOp: () => Promise<T>): Promise<T> {
    if (this.options.native.isConnected) {
      try {
        return await macOp();
      } catch {
        this.options.native.markDisconnected();
      }
    }
    return relayOp();
  }

  async gitOp(localId: string, wire: string): Promise<{ readonly wire: string }> {
    const fake = this.fake;
    if (fake) return fake.gitOp(localId, wire);
    return this.tryMacThenRelay(
      () => this.options.native.gitOp(localId, wire),
      () => this.options.relay.gitOp(localId, wire),
    );
  }

  async writerSecret(localId: string, value?: string): Promise<GitAnswer<string | null>> {
    const fake = this.fake;
    if (fake) return fake.writerSecret(localId, value);
    return this.tryMacThenRelay(
      () => this.options.native.writerSecret(localId, value),
      () => this.options.relay.writerSecret(localId, value),
    );
  }

  async resumeWriter(localId: string): Promise<WriterRecord | null> {
    const fake = this.fake;
    if (fake) return fake.resumeWriter(localId);
    return this.tryMacThenRelay(
      () => this.options.native.resumeWriter(localId),
      () => this.options.relay.resumeWriter(localId),
    );
  }

  async keepWriter(localId: string, record: WriterRecord): Promise<{ readonly ok: boolean }> {
    const fake = this.fake;
    if (fake) return fake.keepWriter(localId, record);
    return this.tryMacThenRelay(
      () => this.options.native.keepWriter(localId, record),
      () => this.options.relay.keepWriter(localId, record),
    );
  }

  clipLinkedPage(url: string): Promise<ExtensionClipPageResponse> {
    return this.options.relay.clipLinkedPage(url);
  }

  clipPicture(url: string): Promise<ExtensionClipPictureResponse> {
    return this.tryMacThenRelay(
      () => this.options.native.clipPicture(url),
      () => this.options.relay.clipPicture(url),
    );
  }

  open(target: string): Promise<{ readonly opened: boolean }> {
    return this.options.native.open(target);
  }

  async analytics(call: Record<string, unknown>): Promise<unknown> {
    const native = await this.options.native.analytics(call);
    if (native !== undefined) return native;
    return this.options.relay.analytics(call);
  }
}
