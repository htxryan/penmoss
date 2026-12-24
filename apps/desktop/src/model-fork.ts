/**
 * Starts the Semantic Search model's process (A2060): `dist/embed-model.cjs` in a utilityProcess,
 * which ends by itself once the port this answers with is closed, or whoever held it has gone. Only
 * a browser process (the app's main, the CLI's) can start one, once Electron is ready.
 */
import { join } from 'node:path';
import { MessageChannelMain, utilityProcess, type MessagePortMain } from 'electron';

export function forkModel(): MessagePortMain {
  const { port1, port2 } = new MessageChannelMain();
  const child = utilityProcess.fork(join(__dirname, 'embed-model.cjs'), [], {
    serviceName: 'Penmoss Semantic Search Model',
    // Its output is not the CLI's.
    stdio: 'ignore',
  });
  child.postMessage(null, [port2]);
  return port1;
}
