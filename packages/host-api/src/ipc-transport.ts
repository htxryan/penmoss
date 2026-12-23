/**
 * The page's git transport (T50 G3, #151; A853): every call goes to the host that holds the keys,
 * the Mac app's main process (`penmoss:git:op`, system git on the notebook's clone) or, in a
 * browser, the relay (PEN-198, GitHub's API). The host checks each call's arguments (A855). The
 * page never reaches a git host and never holds a token.
 */
import { OpTransport } from '@penmoss/git-notebook';
import type { HostGit } from './git';

export class IpcGitTransport extends OpTransport {
  constructor(
    private readonly git: HostGit,
    private readonly localId: string,
    /** `docs/notes/` (with the slash) or ''. */
    root: string,
  ) {
    super((op, args) => git.op(localId, op, args), root, git.wholeReads ?? false);
  }

  /** Stops every git of this notebook now (A852); resolves once main has stopped them. */
  async cancel(): Promise<void> {
    await this.git.cancel(this.localId);
  }
}
