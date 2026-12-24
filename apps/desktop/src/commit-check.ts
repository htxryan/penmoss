/**
 * What a commit deletes for good (`commitPurges`), read off the main thread when it is a lot
 * (A2045): at 50,000 notes the workspace's logs take over a second to merge, and every window
 * stopped for it each time a note was made, moved or renamed.
 */
import {
  weighCommit,
  type CommitPurges,
  type CommitWeight,
} from '@penmoss/git-notebook/purge-check';

/** Logs smaller than this are read at once: a thread takes longer to start. */
const WORKER_FROM_BYTES = 500_000;

/** The one-commit worker, or a stand-in in the tests. */
export interface CheckWorker {
  once(event: 'message', listener: (value: CommitPurges) => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
  once(event: 'exit', listener: (code: number) => void): unknown;
}

const bytesOf = (logs: ReadonlyMap<string, Uint8Array | null>) =>
  [...logs.values()].reduce((sum, bytes) => sum + (bytes?.byteLength ?? 0), 0);

/** `weighCommit`, in a worker from `start` when the logs are big; here should that fail. */
export async function weighOffMain(
  weight: CommitWeight,
  start: (weight: CommitWeight) => CheckWorker,
  log: (message: string) => void,
): Promise<CommitPurges> {
  if (bytesOf(weight.changes) + bytesOf(weight.head) < WORKER_FROM_BYTES)
    return weighCommit(weight);
  try {
    return await new Promise<CommitPurges>((resolve, reject) => {
      const worker = start(weight);
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', (code) => reject(new Error(`the worker ended (${code})`)));
    });
  } catch (error) {
    log(`a commit is checked on the main thread: ${String(error)}`);
    return weighCommit(weight);
  }
}
