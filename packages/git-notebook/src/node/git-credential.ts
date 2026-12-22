/**
 * The GitHub credential git on this machine already has (T81, A1163): `git credential fill` for
 * `https://github.com`, never prompting, with a time limit. The Mac app browses repositories with
 * it, and it says which account a notebook with no token of its own pushes as (PEN-399, PEN-425).
 * The token is for one call and is never kept, logged or shown. Never runs `approve` or `reject`,
 * so git's helpers are left as they were.
 */
import { GitTransportError } from '../transport';
import { gitRunner } from './git';

export type CredentialAnswer =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly reason: 'no_credential' | 'timeout' };

export interface CredentialRun {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly input: string;
  readonly timeoutMs: number;
}

export interface CredentialRan {
  readonly kind: string;
  readonly code?: number | null;
  readonly stdout?: string;
}

export interface GitCredentialOptions {
  /** Extra environment for git (the suites' `GIT_CONFIG_GLOBAL`). */
  readonly gitEnv?: Readonly<Record<string, string | undefined>> | null;
  readonly timeoutMs?: number;
  /** The git to run (default `git`). */
  readonly git?: string;
  /** The repository's path (`owner/repo.git`), for a git that keeps one sign-in for each. */
  readonly path?: string;
  /** Runs git; the Mac app passes its own. Default `gitRunner`. */
  readonly run?: (run: CredentialRun) => Promise<CredentialRan>;
}

const defaultRun = async (run: CredentialRun): Promise<CredentialRan> => {
  try {
    const { code, stdout } = await gitRunner({ gitPath: run.command })(run.args, {
      env: { ...run.env, GIT_DIR: undefined },
      input: run.input,
      timeoutMs: run.timeoutMs,
    });
    return { kind: 'exit', code, stdout: stdout.toString('utf8') };
  } catch (error) {
    const timedOut = error instanceof GitTransportError && error.code === 'timeout';
    return { kind: timedOut ? 'timeout' : 'error' };
  }
};

/** Asks git for its github.com credential; the password is the token GitHub's API takes. */
export async function gitHubCredential(
  options: GitCredentialOptions = {},
): Promise<CredentialAnswer> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...process.env, ...options.gitEnv })) {
    if (value !== undefined) env[key] = value;
  }
  Object.assign(env, {
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    // Empty, not unset: an unset one falls through to core.askPass and SSH_ASKPASS.
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
  });
  delete env['GIT_DIR'];
  const ran = await (options.run ?? defaultRun)({
    command: options.git ?? 'git',
    args: ['-c', 'credential.interactive=false', 'credential', 'fill'],
    env,
    input: `protocol=https\nhost=github.com\n${options.path ? `path=${options.path}\n` : ''}\n`,
    timeoutMs: options.timeoutMs ?? 15_000,
  });
  if (ran.kind === 'timeout') return { ok: false, reason: 'timeout' };
  if (ran.kind !== 'exit' || ran.code !== 0) return { ok: false, reason: 'no_credential' };
  const password = ran.stdout
    ?.split('\n')
    .find((line) => line.startsWith('password='))
    ?.slice('password='.length)
    .trim();
  return password ? { ok: true, token: password } : { ok: false, reason: 'no_credential' };
}
