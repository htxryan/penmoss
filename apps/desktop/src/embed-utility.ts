/**
 * Search by meaning's utility process (T76, A1152): main forks `dist/embed-utility.cjs`, and this
 * serves a `MeaningService` on the parent port. The model runs in a process of its own while it is
 * used (`embed-model.ts`, A2060), which main starts when this one asks. `PENMOSS_HOME` is the
 * CLI's `~/.penmoss`, which main passes; `PENMOSS_MEANING_DOWNLOAD=0` (the Electron suite) never
 * downloads the model.
 */
import {
  MeaningService,
  NodeMeaning,
  serveService,
  serviceCalls,
  type EmbedPort,
  type ModelPort,
} from '@penmoss/embed';
import { modelPort, restAfterFrom, START_MODEL } from './model-port';

const home = process.env['PENMOSS_HOME'];
if (!home) throw new Error('PENMOSS_HOME is not set');
const parent = process.parentPort;
const port: EmbedPort = {
  postMessage: (message) => parent.postMessage(message),
  on: (_event, listener) => parent.on('message', (event) => listener(event.data)),
};
/** The model ports asked for, answered in order. */
const asked: Array<(port: ModelPort) => void> = [];
parent.on('message', ({ data, ports }) => {
  const [model] = ports;
  if (data === START_MODEL && model) asked.shift()?.(modelPort(model));
});
const host = () =>
  new Promise<ModelPort>((resolve) => {
    asked.push(resolve);
    parent.postMessage(START_MODEL);
  });
const service = new MeaningService(
  new NodeMeaning({ home, host, ...restAfterFrom(process.env) }),
  (status) => port.postMessage({ status }),
  {
    download: process.env['PENMOSS_MEANING_DOWNLOAD'] !== '0',
    log: (text) => console.error(text),
  },
);
serveService(port, serviceCalls(service));
void service.start();
