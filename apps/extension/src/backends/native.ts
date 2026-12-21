/**
 * Mac native messaging backend adapter for the extension background worker (PEN-407 / T5).
 *
 * Wraps `NativeBackendClient`, caches `hello` probes for `PROBE_INTERVAL_MS`, persists a stable
 * browser id for Mac-side writer keys, and signals disconnect/availability transitions so the
 * `BackendSelector` can broadcast and fail over seamlessly to the Relay backend.
 */
import { bestEffort } from '@penmoss/core/best-effort';
import { isClipReason } from '@penmoss/core/clip';
import type { WriterRecord } from '@penmoss/git-notebook';
import type { GitAnswer, GitNotebookInfo } from '@penmoss/host-api';
import type { ExtensionClipPictureResponse } from '@penmoss/host-api/extension-messages';
import { NativeBackendClient, type NativeHelloResult, type NativePort } from '../native-backend';
import type { ExtensionStorageArea } from '../relay-backend';
import type { BackgroundBackend } from './types';

export const PROBE_INTERVAL_MS = 60_000;
const MAC_BROWSER_ID_KEY = 'penmoss.macBrowserId';

async function ensureMacBrowserId(storage: ExtensionStorageArea): Promise<string> {
  const stored = await storage.get(MAC_BROWSER_ID_KEY);
  const existing = stored[MAC_BROWSER_ID_KEY];
  if (typeof existing === 'string' && /^[0-9a-f]{32}$/.test(existing)) return existing;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const created = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  await storage.set({ [MAC_BROWSER_ID_KEY]: created });
  return created;
}

export interface NativeBackgroundOptions {
  readonly connect: (hostName: string) => NativePort | null;
  readonly storage: ExtensionStorageArea;
  readonly onAvailabilityChanged: () => void;
  readonly now?: () => number;
  readonly probeIntervalMs?: number;
}

export class NativeBackgroundBackend implements BackgroundBackend {
  private client: NativeBackendClient | null = null;
  private lastHello: NativeHelloResult | null = null;
  private lastProbeAt = 0;
  private readonly now: () => number;
  private readonly probeIntervalMs: number;

  constructor(private readonly options: NativeBackgroundOptions) {
    this.now = options.now ?? (() => Date.now());
    this.probeIntervalMs = options.probeIntervalMs ?? PROBE_INTERVAL_MS;
  }

  get hello(): NativeHelloResult | null {
    return this.lastHello;
  }

  get isConnected(): boolean {
    return this.lastHello !== null;
  }

  private getClient(): NativeBackendClient {
    this.client ??= new NativeBackendClient(this.options.connect, () => {
      if (this.lastHello !== null) {
        this.lastHello = null;
        this.options.onAvailabilityChanged();
      }
    });
    return this.client;
  }

  /** Marks the Mac host disconnected after a mid-request error and broadcasts failover. */
  markDisconnected(): void {
    if (this.lastHello !== null) {
      this.lastHello = null;
      this.options.onAvailabilityChanged();
    }
  }

  /** Tears down the native port and clears cached probe state (used by test hooks). */
  reset(notify = false): void {
    this.client?.disconnect();
    this.client = null;
    const hadHello = this.lastHello !== null;
    this.lastHello = null;
    this.lastProbeAt = 0;
    if (notify && hadHello) this.options.onAvailabilityChanged();
  }

  async probe(force = false): Promise<NativeHelloResult | null> {
    const now = this.now();
    if (!force && this.lastProbeAt > 0 && now - this.lastProbeAt < this.probeIntervalMs) {
      return this.lastHello;
    }
    this.lastProbeAt = now;
    const wasConnected = this.lastHello !== null;
    try {
      this.lastHello = await this.getClient().hello();
    } catch {
      this.lastHello = null;
    }
    if (wasConnected !== (this.lastHello !== null)) {
      this.options.onAvailabilityChanged();
    }
    return this.lastHello;
  }

  async listNotebooks(): Promise<readonly GitNotebookInfo[]> {
    const hello = await this.probe();
    return hello ? hello.notebooks : [];
  }

  gitOp(localId: string, wire: string): Promise<{ readonly wire: string }> {
    return this.getClient().gitOp(localId, wire);
  }

  async writerSecret(localId: string, value?: string): Promise<GitAnswer<string | null>> {
    const browserId = await ensureMacBrowserId(this.options.storage);
    const call = typeof value === 'string' ? { action: 'set', secret: value } : { action: 'get' };
    return (await this.getClient().writer(localId, browserId, call)) as GitAnswer<string | null>;
  }

  async resumeWriter(localId: string): Promise<WriterRecord | null> {
    const browserId = await ensureMacBrowserId(this.options.storage);
    const answer = await this.getClient().writer(localId, browserId, { action: 'resume' });
    return answer.ok ? ((answer.value as WriterRecord | null | undefined) ?? null) : null;
  }

  async keepWriter(localId: string, record: WriterRecord): Promise<{ readonly ok: boolean }> {
    const browserId = await ensureMacBrowserId(this.options.storage);
    await this.getClient().writer(localId, browserId, { action: 'keep', record });
    return { ok: true };
  }

  async clipPicture(url: string): Promise<ExtensionClipPictureResponse> {
    const answer = await this.getClient().clipPicture(url);
    if (answer.ok) return answer;
    const reason = isClipReason(answer.reason) ? answer.reason : 'network';
    return typeof answer.status === 'number'
      ? { ok: false, reason, status: answer.status }
      : { ok: false, reason };
  }

  async open(target: string): Promise<{ readonly opened: boolean }> {
    if (!target || !this.lastHello) return { opened: false };
    try {
      return await this.getClient().open(target);
    } catch {
      return { opened: false };
    }
  }

  async analytics(call: Record<string, unknown>): Promise<unknown> {
    if (!this.lastHello) return undefined;
    return bestEffort(() => this.getClient().analytics(call));
  }
}
