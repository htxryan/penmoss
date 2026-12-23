/**
 * The page's git transport (T50 G3, #151; A853): every call goes to the host that holds the keys,
 * the Mac app's main process (`penmoss:git:op`, system git on the notebook's clone) or, in a
 * browser, the relay (PEN-198, GitHub's API). The host checks each call's arguments (A855). The
 * page never reaches a git host and never holds a token.
 */
import { goingOn, OpTransport, type PushOutcome } from '@penmoss/git-notebook';
import type { HostGit } from './git';

export class IpcGitTransport extends OpTransport {
  private tell: (() => void) | null = null;

  constructor(
    private readonly git: HostGit,
    private readonly localId: string,
    /** `docs/notes/` (with the slash) or ''. */
    root: string,
  ) {
    super((op, args) => git.op(localId, op, args), root);
  }

  reportTo(tell: (() => void) | null): void {
    this.tell = tell;
  }

  // Main reads and fetches a big notebook's files 2,000 at a time, all in one of these calls.
  override sizes(head: string, paths: readonly string[]): Promise<ReadonlyMap<string, number>> {
    return goingOn(this.tell, super.sizes(head, paths));
  }

  override read(head: string, paths: readonly string[]): Promise<ReadonlyMap<string, Uint8Array>> {
    return goingOn(this.tell, super.read(head, paths));
  }

  override commit(
    head: string | null,
    changes: ReadonlyMap<string, Uint8Array | null>,
    message: string,
  ): Promise<string | null> {
    return goingOn(this.tell, super.commit(head, changes, message));
  }

  override push(commit: string): Promise<PushOutcome> {
    return goingOn(this.tell, super.push(commit));
  }

  /** Stops every git of this notebook now (A852); resolves once main has stopped them. */
  async cancel(): Promise<void> {
    await this.git.cancel(this.localId);
  }
}
