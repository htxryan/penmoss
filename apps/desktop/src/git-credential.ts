/**
 * git's own GitHub credential (`@penmoss/git-notebook/system-git`), run the main process's way
 * (A1480): a credential helper that outlives git can't keep the answer waiting, and out of time
 * the whole process group goes.
 */
import {
  gitHubCredential as ask,
  type CredentialAnswer,
  type GitCredentialOptions,
} from '@penmoss/git-notebook/system-git';
import { boundedExec } from './bounded-exec';

export type { CredentialAnswer };

export function gitHubCredential(
  options: Omit<GitCredentialOptions, 'run'> = {},
): Promise<CredentialAnswer> {
  return ask({ ...options, run: (run) => boundedExec({ ...run, onStderr: () => undefined }) });
}
