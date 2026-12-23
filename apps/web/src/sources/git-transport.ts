/** The transport a git notebook's engine syncs over, as its host can give it. */
import { ArchiveTransport, refusalError, type GitTransport } from '@penmoss/git-notebook';
import { KvListings, type EngineKv } from '@penmoss/git-notebook/host';
import type { GitNotebookInfo, HostGit } from '@penmoss/host-api';
import { IpcGitTransport } from '@penmoss/host-api/ipc-transport';

/**
 * Every call goes to the host. A relay has no clone, so there the page reads many files from one
 * download, and keeps the list of a notebook too big for GitHub to list in the engine's store
 * (`kv`, A2016).
 */
export function engineTransport(
  git: HostGit,
  info: Pick<GitNotebookInfo, 'localId' | 'dir'>,
  kv: EngineKv,
): GitTransport & { cancel?(): void | Promise<void> } {
  const { localId, dir } = info;
  const calls = new IpcGitTransport(git, localId, dir ? `${dir}/` : '');
  if (!git.archive) return calls;
  const download = async (commit: string) => {
    const answer = await git.archive!(localId, commit);
    if (answer.ok) return answer.value;
    throw refusalError(answer.error.code, answer.error.message, answer.error.hostMessage);
  };
  return new ArchiveTransport(calls, download, new KvListings(kv));
}
