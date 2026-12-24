/** The channel to the Semantic Search model's process (A2060), for main, the service and it. */
import type { ModelPort, NodeMeaning } from '@penmoss/embed';

/** The service asks main for a model's process with this, and main answers with its port. */
export const START_MODEL = 'start-model';

/** What this uses of Electron's `MessagePortMain`. */
interface Port {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  start(): void;
  close(): void;
}

export function modelPort(port: Port): ModelPort {
  return {
    postMessage: (message) => port.postMessage(message),
    on: (_event, listener) => {
      port.on('message', (event) => listener(event.data));
      // Messages wait in the port until it is started, the first listener on.
      port.start();
    },
    onClose: (listener) => port.on('close', listener),
    close: () => port.close(),
  };
}

type RestAfterOption = Pick<ConstructorParameters<typeof NodeMeaning>[0], 'restAfter'>;

/** The tests' shorter rest (`PENMOSS_TEST_MEANING_REST_MS`), so they need not wait a minute. */
export function restAfterFrom(env: NodeJS.ProcessEnv): RestAfterOption {
  const ms = Number(env['PENMOSS_TEST_MEANING_REST_MS']);
  return ms > 0 ? { restAfter: { queryMs: ms, documentsMs: ms } } : {};
}
