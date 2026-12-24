/**
 * The process that makes an agent's clone (A2037, A2061): bundled as `dist/agent-clone-process.cjs`
 * (build.mjs) and started by main (`services.ts`), whose first message is what to do. What it does
 * is `agent-clone.ts`.
 */
import { watchGitProcesses } from '@penmoss/git-notebook/system-git';
import { agentNotebooks, serveClone, type CloneData, type CloneMessage } from './agent-clone';

const port = process.parentPort;
const post = (message: CloneMessage) => port.postMessage(message);
port.once('message', (event) => {
  const data = event.data as CloneData;
  watchGitProcesses({
    started: (pid) => post({ git: 'started', pid }),
    ended: (pid) => post({ git: 'ended', pid }),
  });
  void serveClone(agentNotebooks(data), data.task, post);
});
