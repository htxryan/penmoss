/**
 * Running other programs (gh, git, claude). Everything that shells out takes
 * an `Exec`, so tests swap in a fake and never touch the network.
 */
import { spawn } from 'node:child_process';

export interface ExecOptions {
  readonly cwd?: string;
  /** Replaces the child's environment entirely when given. */
  readonly env?: Readonly<Record<string, string>>;
  readonly input?: string;
  /**
   * Aborting it stops the command and everything it started. With a signal the command runs in
   * a process group of its own, which gets SIGTERM (so its traps can clean up: the VM script
   * stops the VM), then SIGKILL `killGraceMs` later. The group is stopped the same way if this
   * process dies before the command ends, so a proof never outlives the daemon holding the VM.
   */
  readonly signal?: AbortSignal;
  /** How long a stopped command gets between SIGTERM and SIGKILL (default 30 s). */
  readonly killGraceMs?: number;
  /**
   * Stops the command, and everything in its process group, when it runs longer (F2): SIGTERM,
   * then SIGKILL `killGraceMs` later. It then answers once it exits (plus DRAIN_MS), so a
   * grandchild that holds its pipes open can't keep the answer waiting. What it leaves running
   * after a normal exit is left alone (git's credential cache, an ssh master).
   */
  readonly timeoutMs?: number;
}

export interface ExecResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** The command was stopped through `signal`, or at `timeoutMs`. */
  readonly aborted?: boolean;
  /** It was stopped at `timeoutMs`. */
  readonly timedOut?: boolean;
}

export type Exec = (
  cmd: string,
  args: readonly string[],
  options?: ExecOptions,
) => Promise<ExecResult>;

const KILL_GRACE_MS = 30_000;
/** How long a command with `timeoutMs` gets after it exits for its pipes to close. */
const DRAIN_MS = 100;

/**
 * Stops the group `$1` if its reader goes away without saying "done": this process died (even by
 * SIGKILL), which closes the pipe. SIGTERM first, SIGKILL `$2` seconds later. No `--` before the
 * group: dash, Linux's /bin/sh, reads it as a pid and refuses ("Illegal number: -"), and both it
 * and bash take `-<pgid>` after a signal as the group.
 */
export const WATCHDOG =
  'read -r reply || { kill -TERM "-$1"; /bin/sleep "$2"; kill -KILL "-$1"; } 2>/dev/null';

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group has gone.
  }
}

export const nodeExec: Exec = (cmd, args, options = {}) =>
  new Promise((resolve, reject) => {
    const { signal, timeoutMs } = options;
    const grace = options.killGraceMs ?? KILL_GRACE_MS;
    const child = spawn(cmd, args, {
      cwd: options.cwd,
      env: options.env ? { ...options.env } : process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, so a stop reaches everything it started.
      detached: signal !== undefined || timeoutMs !== undefined,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let aborted = false;
    let timedOut = false;
    let escalate: ReturnType<typeof setTimeout> | undefined;
    let limit: ReturnType<typeof setTimeout> | undefined;
    let drain: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    let standDown: () => void = () => undefined;
    const onAbort = () => {
      if (aborted || child.pid === undefined) return;
      aborted = true;
      const pid = child.pid;
      killGroup(pid, 'SIGTERM');
      escalate = setTimeout(() => killGroup(pid, 'SIGKILL'), grace);
    };
    if (signal && child.pid !== undefined) {
      const pid = child.pid;
      const watchdog = spawn(
        '/bin/sh',
        ['-c', WATCHDOG, 'watchdog', String(pid), String(Math.ceil(grace / 1000))],
        { detached: true, stdio: ['pipe', 'ignore', 'ignore'] },
      );
      watchdog.on('error', () => undefined);
      watchdog.stdin.on('error', () => undefined);
      standDown = () => void watchdog.stdin.end('done\n');
      // Whatever the command left behind in its group goes when it ends. A stopped command's
      // leader can die first (lockf does on SIGTERM) while the rest cleans up, so that one is
      // only swept once every holder of its output has finished, or at the SIGKILL.
      child.on('exit', () => {
        if (!aborted) killGroup(pid, 'SIGKILL');
      });
      child.on('close', () => {
        if (aborted) killGroup(pid, 'SIGKILL');
      });
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    if (timeoutMs !== undefined) {
      limit = setTimeout(() => {
        timedOut = true;
        onAbort();
      }, timeoutMs);
    }
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.stdin.on('error', () => undefined);
    child.on('error', (error) => {
      settled = true;
      clearTimeout(limit);
      standDown();
      reject(error);
    });
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(escalate);
      clearTimeout(limit);
      clearTimeout(drain);
      signal?.removeEventListener('abort', onAbort);
      standDown();
      if (timedOut)
        err.push(Buffer.from(`\n${cmd} took longer than ${timeoutMs} ms, so it was stopped.`));
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        ...(aborted ? { aborted } : {}),
        ...(timedOut ? { timedOut } : {}),
      });
    };
    // With only a time limit, the answer is what it wrote by the time it exited: a grandchild
    // holding the pipe doesn't hold it. With a signal, every holder of its output finishes first.
    if (timeoutMs !== undefined && signal === undefined) {
      child.on('exit', (code) => {
        drain = setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
          finish(code);
        }, DRAIN_MS);
      });
    }
    child.on('close', (code) => finish(code));
    child.stdin.end(options.input ?? '');
  });

/** What a thrown value says: an Error's message, or the value itself as text. */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Whether a process exists: EPERM means it does, only someone else's (a lock it holds stands). */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Whether a pid the factory wrote down (its daemon's lock, an update's marker) is still one of
 * its own processes. EPERM means the pid was reused by another user's process since: not ours,
 * so the lock or marker is stale.
 */
export function isOwnAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The least a child process starts with: PATH and HOME from `from` (the factory's own by
 * default), nothing else it inherits. Callers add what the command needs.
 */
export function baseEnv(from: Readonly<Record<string, string | undefined>> = process.env): {
  PATH: string;
  HOME: string;
} {
  return { PATH: from['PATH'] ?? '/usr/bin:/bin', HOME: from['HOME'] ?? '' };
}

/** The subcommand of a command line (`git -C dir push …` is `push`): past `-C <dir>` and `-c <setting>`. */
export function subcommand(args: readonly string[]): string | undefined {
  return args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-C' && args[i - 1] !== '-c');
}

/**
 * A command's stdout, or an error naming it, its subcommand and the lines that say why (a push's
 * `! [rejected] … (stale info)` comes before its last line).
 */
export function mustSucceed(cmd: string, args: readonly string[], result: ExecResult): string {
  if (result.code === 0) return result.stdout;
  const why = result.stderr.trim().split('\n').slice(-3).join(' / ');
  throw new Error(`${cmd} ${subcommand(args) ?? args[0] ?? ''} failed: ${why}`);
}
