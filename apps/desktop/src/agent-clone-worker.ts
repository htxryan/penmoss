/**
 * The worker thread that makes an agent's clone (A2037): bundled as `dist/agent-clone-worker.cjs`
 * (build.mjs) and started by main (`services.ts`). What it does is `agent-clone.ts`.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { watchGitProcesses } from '@penmoss/git-notebook/system-git';
import { agentNotebooks, serveClone, type CloneData, type CloneMessage } from './agent-clone';

const port = parentPort;
if (!port) throw new Error('agent-clone-worker runs as a worker thread');
const data = workerData as CloneData;
const post = (message: CloneMessage) => port.postMessage(message);
watchGitProcesses({
  started: (pid) => post({ git: 'started', pid }),
  ended: (pid) => post({ git: 'ended', pid }),
});
void serveClone(agentNotebooks(data), data.task, post);
