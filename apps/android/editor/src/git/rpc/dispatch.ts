/**
 * Android engine-page notebook RPC dispatcher (PEN-413, amends A1753).
 *
 * Composes the 10 domain handler maps into `Record<NotebookOp, OpHandler>` so TypeScript enforces
 * 1:1 exhaustiveness against `NOTEBOOK_OPS`. Every refusal is `{ ok: false, code, message, ... }`
 * (no HTTP status codes); `LocalError(422, 'folder_not_found')` maps to `'parent_not_found'` at
 * this boundary so Kotlin distinguishes a missing target parent from a deleted folder itself.
 */
import type { GitNotebookEngine, NotebookOps } from '@penmoss/git-notebook';
import { LocalError, type LocalNotebook } from '@penmoss/git-notebook/local';
import { deviceSettings } from '@penmoss/model/workspace';
import type * as Y from '@y/y';
import type { NotebookDescriber } from '../describer';
import type { TagDescriber } from '../tag-describer';
import {
  refusal,
  type NotebookAnswer,
  type NotebookCall,
  type OpHandler,
  type RpcContext,
  type RpcHooks,
  type RpcState,
} from './context';
import { createAiHandlers } from './handlers/ai';
import { createBaseHandlers } from './handlers/bases';
import { createCaptureHandlers } from './handlers/capture';
import { createFolderHandlers } from './handlers/folders';
import { createHistoryHandlers } from './handlers/history';
import { createNoteHandlers } from './handlers/notes';
import { createPluginHandlers } from './handlers/plugins';
import { createSyncHandlers } from './handlers/sync';
import { createTaxonomyHandlers } from './handlers/taxonomy';
import { createWorkspaceHandlers } from './handlers/workspace';
import { NOTEBOOK_OPS, type NotebookOp } from './ops';
import { RpcRecovery, type RecoverAnswer } from './recovery';

const hasOp = (op: string): op is NotebookOp =>
  Object.prototype.hasOwnProperty.call(NOTEBOOK_OPS, op);

export class NotebookRpc {
  private state: RpcState;
  private describer: NotebookDescriber | null = null;
  private tagDescriber: TagDescriber | null = null;
  private readonly recovery: RpcRecovery;
  private readonly handlers: Record<NotebookOp, OpHandler>;

  constructor(
    private readonly engine: GitNotebookEngine,
    private readonly ops: NotebookOps,
    private readonly notebook: LocalNotebook,
    private readonly hooks: RpcHooks,
    state: RpcState,
    private readonly persistState: (state: RpcState) => Promise<void>,
  ) {
    this.state = state;
    const write = <T>(change: () => T | Promise<T>): Promise<T> =>
      this.engine.exclusive(async () => {
        const result = await change();
        await this.hooks.changed();
        return result;
      });
    this.recovery = new RpcRecovery(engine, hooks, write, () => this.state.epoch);
    const ctx: RpcContext = {
      engine: this.engine,
      ops: this.ops,
      notebook: this.notebook,
      hooks: this.hooks,
      get workspace(): Y.Doc {
        return engine.replica.workspace;
      },
      getState: () => this.state,
      saveState: async (next: RpcState) => {
        this.state = next;
        await this.persistState(next);
      },
      write,
      isDeferred: (id, epoch) => this.recovery.isDeferred(id, epoch),
      getDescriber: () => this.describer,
      getTagDescriber: () => this.tagDescriber,
    };
    this.handlers = {
      ...createSyncHandlers(ctx),
      ...createNoteHandlers(ctx),
      ...createFolderHandlers(ctx),
      ...createBaseHandlers(ctx),
      ...createPluginHandlers(ctx),
      ...createTaxonomyHandlers(ctx),
      ...createAiHandlers(ctx),
      ...createHistoryHandlers(ctx),
      ...createCaptureHandlers(ctx),
      ...createWorkspaceHandlers(ctx),
    };
  }

  get epoch(): string {
    return this.state.epoch;
  }

  get current(): RpcState {
    return this.state;
  }

  holdOldCopies(epochs: readonly string[]): void {
    this.recovery.holdOldCopies(epochs);
  }

  releaseOldCopy(noteId: string): void {
    this.recovery.releaseOldCopy(noteId);
  }

  endOldCopies(): void {
    this.recovery.endOldCopies();
  }

  useDescriber(describer: NotebookDescriber | null, tags: TagDescriber | null = null): void {
    this.describer = describer;
    this.tagDescriber = tags;
  }

  deviceSettings(): Record<string, unknown> {
    return deviceSettings(this.engine.replica.workspace);
  }

  keep(id: string, keep: boolean): Promise<void> {
    return this.recovery.keep(id, keep);
  }

  recover(input: {
    readonly noteId: string;
    readonly updates: readonly Uint8Array[];
    readonly folderId: string | null;
  }): Promise<RecoverAnswer> {
    return this.recovery.recover(input);
  }

  keepCopy(input: {
    readonly noteId: string;
    readonly origin: string;
    readonly folderId: string | null;
    readonly updates: readonly Uint8Array[];
  }): Promise<{ readonly status: 'kept'; readonly title: string }> {
    return this.recovery.keepCopy(input);
  }

  forgetCopy(noteId: string): Promise<void> {
    return this.recovery.forgetCopy(noteId);
  }

  oldCopyText(
    noteId: string,
    updates: readonly Uint8Array[],
  ): { title: string; markdown: string } | null {
    return this.recovery.oldCopyText(noteId, updates);
  }

  /** Answers one of the app's calls; never throws (failures return `{ ok: false, code, message }`). */
  async call(call: NotebookCall): Promise<NotebookAnswer> {
    if (!hasOp(call.op)) {
      return refusal('not_found', `No such operation: ${call.op}`);
    }
    try {
      return await this.handlers[call.op](call.args, call.bytes);
    } catch (error) {
      if (error instanceof LocalError) {
        // Distinguish a missing target parent (422) from a deleted folder being patched (404)
        // without shipping HTTP status codes on the wire (PEN-413, amends A1753).
        const code =
          error.status === 422 && error.code === 'folder_not_found'
            ? 'parent_not_found'
            : error.code;
        return refusal(code, error.message, error.details ?? {});
      }
      return refusal('error', error instanceof Error ? error.message : String(error));
    }
  }
}
