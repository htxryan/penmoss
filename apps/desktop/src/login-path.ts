/** A login shell's PATH for the Mac app, which the Finder opens with launchd's (A1124). */
import { boundedExec } from './bounded-exec';

/** Default macOS login shell when `$SHELL` is absent or blank. */
export const DEFAULT_SHELL = '/bin/zsh';

/** The user's configured login shell, falling back to `DEFAULT_SHELL`. */
export function userShell(env: NodeJS.ProcessEnv = process.env): string {
  return env['SHELL'] || DEFAULT_SHELL;
}

/**
 * The login shell's PATH, asked once and kept (Quanta feedback 2, item 5; A1124): a login shell
 * with a heavy profile took 3–4 seconds to answer, and Settings → Agents waited for it each time
 * it opened. The app asks as it starts; after that the PATH kept answers at once, and an answer
 * older than `fresh` ms is asked again for the next time (a terminal may have changed it).
 */
export function keptLoginPath(
  ask: () => Promise<string | null>,
  { fresh = 15_000, now = Date.now }: { fresh?: number; now?: () => number } = {},
): { readonly warm: () => void; readonly get: () => Promise<string | null> } {
  /** Undefined until the shell first answers. */
  let kept: string | null | undefined;
  let at = 0;
  let asking: Promise<string | null> | null = null;
  const refresh = (): Promise<string | null> => {
    asking ??= ask()
      .catch(() => null)
      .then((path) => {
        kept = path;
        at = now();
        asking = null;
        return path;
      });
    return asking;
  };
  return {
    warm: () => void refresh(),
    get: () => {
      if (kept === undefined) return refresh();
      if (now() - at > fresh) void refresh();
      return Promise.resolve(kept);
    },
  };
}

/**
 * The PATH a terminal would have: the app, opened from the Finder, has launchd's. Asks the
 * person's login shell, for at most 4 seconds; null when it cannot say.
 */
export async function loginShellPath(shell: string): Promise<string | null> {
  // An interactive login shell may start daemons of its own: out of time, its whole group goes.
  const ran = await boundedExec({
    command: shell || DEFAULT_SHELL,
    args: ['-ilc', 'printf "\\n__PENMOSS_PATH__%s" "$PATH"'],
    timeoutMs: 4000,
    onStderr: () => undefined,
  });
  if (ran.kind !== 'exit') return null;
  const at = ran.stdout.lastIndexOf('__PENMOSS_PATH__');
  return at === -1 ? null : ran.stdout.slice(at + '__PENMOSS_PATH__'.length).trim();
}
