/**
 * The worker thread that reads a big commit's logs for what it deletes for good (A855, A2045):
 * bundled as `dist/commit-check-worker.cjs` (build.mjs), started by `commit-check.ts` for one
 * commit and done with its answer.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { weighCommit, type CommitWeight } from '@penmoss/git-notebook/purge-check';

if (!parentPort) throw new Error('commit-check-worker runs as a worker thread');
parentPort.postMessage(weighCommit(workerData as CommitWeight));
