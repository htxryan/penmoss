/**
 * An agent's clone of a notebook, made in a process of its own (D52, A2037, A2061). Making one is
 * a whole first sync, with every note read and its state written: at 50,000 notes that is half a
 * minute of work, and in the main process it stopped every window for seconds at a time. In a
 * worker thread it left the main process holding up to 0.8 GB long after the thread had ended.
 *
 * `agent-clone-process.ts` runs `serveClone` there; main asks with `fromProcess`, one process per
 * task, gone once it answers. The gits it runs are main's to know of (A853): each is told as it
 * starts and ends, so quitting stops them, and those of a process that died are killed.
 */
import { CliError, nodeNotebooks, type NotebookIo } from '@penmoss/cli/node';
import { bestEffort } from '@penmoss/core/best-effort';
import type { GitProcessListener } from '@penmoss/git-notebook/system-git';

/** What the process is asked: make a clone, or finish the first sync of one that has not. */
export type CloneTask =
  { readonly add: Parameters<NotebookIo['add']>[0] } | { readonly sync: string };
/** The registry's entry of a clone made. */
type CloneMade = Awaited<ReturnType<NotebookIo['add']>>;
type CloneSynced = Awaited<ReturnType<NotebookIo['sync']>>;

/** Where the clones are: the CLI's `~/.penmoss`, and the suite's git environment. */
interface CloneHome {
  readonly home: string;
  readonly gitEnv?: Readonly<Record<string, string | undefined>>;
}

/** What the process is started with. A token in `task` goes from memory to memory only. */
export interface CloneData extends CloneHome {
  readonly task: CloneTask;
}

/** The CLI's notebooks on this Mac, the same in main and in that process. */
export function agentNotebooks({ home, gitEnv }: CloneHome): NotebookIo {
  return nodeNotebooks({
    home,
    env: process.env,
    platform: process.platform,
    ...(process.getuid ? { uid: process.getuid() } : {}),
    ...(gitEnv ? { gitEnv } : {}),
    terminal: () => false,
  });
}

type Refusal = Pick<CliError, 'exitCode' | 'message' | 'code' | 'details' | 'hints'>;

export type CloneMessage =
  | { readonly git: 'started' | 'ended'; readonly pid: number }
  | { readonly done: CloneMade | CloneSynced }
  /** A refusal with its code, which main acts on; any other error is its message. */
  | { readonly refused: Refusal }
  | { readonly failed: string };

/** The process's side: does the task and answers once. */
export async function serveClone(
  notebooks: Pick<NotebookIo, 'add' | 'sync'>,
  task: CloneTask,
  post: (message: CloneMessage) => void,
): Promise<void> {
  try {
    post({ done: await ('add' in task ? notebooks.add(task.add) : notebooks.sync(task.sync)) });
  } catch (error) {
    if (error instanceof CliError) {
      const { exitCode, message, code, details, hints } = error;
      post({ refused: { exitCode, message, code, details, hints } });
    } else {
      post({ failed: error instanceof Error ? error.message : String(error) });
    }
  }
}

/** Electron's `UtilityProcess`, or a stand-in in the tests. */
export interface CloneProcess {
  on(event: 'message', listener: (message: CloneMessage) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  kill(): boolean;
}

/** Main's side: what `child`, given an `add` or a `sync`, answers, or the CLI's own error. */
export function fromProcess<T extends CloneMade | CloneSynced>(
  child: CloneProcess,
  gits: GitProcessListener,
  kill: (pid: number) => void = (pid) => process.kill(-pid, 'SIGKILL'),
): Promise<T> {
  const live = new Set<number>();
  return new Promise<T>((resolve, reject) => {
    child.on('message', (message) => {
      if ('git' in message) {
        if (message.git === 'started') live.add(message.pid);
        else live.delete(message.pid);
        gits[message.git](message.pid);
      } else if ('done' in message) resolve(message.done as T);
      else if ('refused' in message) {
        const { exitCode, message: text, code, details, hints } = message.refused;
        reject(new CliError(exitCode, text, code, details, hints));
      } else reject(new Error(message.failed));
    });
    child.on('exit', (code) => {
      // It died with a git running, which would outlive it.
      for (const pid of live) {
        void bestEffort(() => kill(pid));
        gits.ended(pid);
      }
      live.clear();
      reject(new Error(`the process ended (${code})`));
    });
  }).finally(() => void bestEffort(() => child.kill()));
}
