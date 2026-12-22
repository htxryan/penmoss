/**
 * In-memory fake backend used by extension e2e and unit tests (PEN-407 / T5).
 *
 * Isolated in its own module so PR 5 can exclude it cleanly from store bundles via
 * `__PENMOSS_TEST_HOOKS__`.
 */
import { fromBase64 as base64ToBytes, toBase64 as bytesToBase64 } from '@penmoss/core/base64';
import {
  decodeWire,
  encodeWire,
  isTransportOp,
  MemoryRemote,
  MemoryTransport,
  runTransportOp,
  type WriterRecord,
} from '@penmoss/git-notebook';
import type { GitAnswer, GitNotebookInfo } from '@penmoss/host-api';
import type {
  ExtensionClipPictureResponse,
  ExtensionStatusSnapshot,
} from '@penmoss/host-api/extension-messages';
import { wireError, type BackgroundBackend } from './types';

export interface FakeNotebookState {
  readonly info: GitNotebookInfo;
  readonly branch: string;
  readonly remote: MemoryRemote;
  readonly transport: MemoryTransport;
  secret: string | null;
  writer: WriterRecord | null;
}

/** Seeds an in-memory git notebook remote and transport from base64-encoded files. */
export async function seedFakeNotebook(
  notebook: GitNotebookInfo,
  files: Readonly<Record<string, string>>,
): Promise<FakeNotebookState> {
  const branch = notebook.branch || 'main';
  const dir = notebook.dir ? `${notebook.dir.replace(/^\/+|\/+$/g, '')}/` : '';
  const remote = new MemoryRemote();
  const tree = new Map<string, string>();
  for (const [path, b64] of Object.entries(files)) {
    tree.set(path, await remote.putBlob(base64ToBytes(b64)));
  }
  const head = await remote.putCommit(null, tree, 'seed fixture notebook');
  remote.branches.set(branch, head);
  const transport = new MemoryTransport({ remote, branch, root: dir });
  return { info: notebook, branch, remote, transport, secret: null, writer: null };
}

export class FakeBackgroundBackend implements BackgroundBackend {
  private readonly notebooks = new Map<string, FakeNotebookState>();
  private customLabel: string | null = null;

  get isActive(): boolean {
    return this.notebooks.size > 0;
  }

  get label(): string {
    return this.customLabel ?? 'Test Backend';
  }

  getEntry(localId: string): FakeNotebookState | undefined {
    return this.notebooks.get(localId);
  }

  async seed(
    notebook: GitNotebookInfo,
    files: Readonly<Record<string, string>>,
    label?: string,
  ): Promise<void> {
    this.notebooks.set(notebook.localId, await seedFakeNotebook(notebook, files));
    this.customLabel = label ?? 'Test Backend';
  }

  status(version: string): ExtensionStatusSnapshot {
    return {
      kind: 'fake',
      label: this.label,
      writerLabel: 'Test Extension',
      relayUrl: null,
      login: null,
      macVersion: null,
      macAppRunning: false,
      version,
    };
  }

  reset(): void {
    this.notebooks.clear();
    this.customLabel = null;
  }

  listNotebooks(): Promise<readonly GitNotebookInfo[]> {
    return Promise.resolve([...this.notebooks.values()].map((entry) => entry.info));
  }

  async gitOp(localId: string, wire: string): Promise<{ readonly wire: string }> {
    const entry = this.notebooks.get(localId);
    if (!entry) return wireError('not_found', 'Notebook not available.');
    const decoded = decodeWire(base64ToBytes(wire)) as { op?: unknown; args?: unknown };
    if (!isTransportOp(decoded?.op) || !Array.isArray(decoded.args)) {
      return wireError('invalid', 'Unknown git op.');
    }
    try {
      const value = await runTransportOp(entry.transport, decoded.op, decoded.args);
      return { wire: bytesToBase64(encodeWire({ ok: true, value })) };
    } catch (error) {
      return wireError('git', error instanceof Error ? error.message : String(error));
    }
  }

  writerSecret(localId: string, value?: string): Promise<GitAnswer<string | null>> {
    const entry = this.notebooks.get(localId);
    if (!entry) return Promise.resolve({ ok: false, error: { code: 'not_found', message: '' } });
    if (typeof value === 'string') entry.secret = value;
    return Promise.resolve({ ok: true, value: entry.secret });
  }

  resumeWriter(localId: string): Promise<WriterRecord | null> {
    return Promise.resolve(this.notebooks.get(localId)?.writer ?? null);
  }

  keepWriter(localId: string, record: WriterRecord): Promise<{ readonly ok: boolean }> {
    const entry = this.notebooks.get(localId);
    if (entry) entry.writer = record;
    return Promise.resolve({ ok: true });
  }

  clipPicture(): Promise<ExtensionClipPictureResponse> {
    return Promise.resolve({ ok: false, reason: 'network' });
  }
}
