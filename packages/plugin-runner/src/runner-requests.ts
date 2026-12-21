import { bestEffort } from '@penmoss/core/best-effort';
/**
 * Service request channel (API 2, PEN-367): handles incoming `request` events from the host,
 * waits briefly after the page loads for handlers to register, and posts `request.answer`.
 */

/** How long after the page loads a request still waits for its handler. */
const HANDLER_GRACE_MS = 1_000;

export interface RequestChannel {
  readonly handle: (name: string, handler: (data: unknown) => unknown) => () => void;
  readonly markPageWritten: () => void;
}

export function createRequestChannel(deps: {
  readonly call: (method: string, params?: unknown) => Promise<unknown>;
  readonly on: (event: string, listener: (data: unknown) => void) => () => void;
}): RequestChannel {
  let markLoaded: () => void = () => undefined;
  const pageLoaded = new Promise<void>((resolve) => {
    markLoaded = resolve;
  });

  const markPageWritten = (): void => {
    if (document.readyState === 'complete') markLoaded();
    else window.addEventListener('load', () => markLoaded(), { once: true });
  };

  const handlers = new Map<string, (data: unknown) => unknown>();
  const registered = new Map<string, Set<() => void>>();

  const handlerFor = (name: string): Promise<void> => {
    if (handlers.has(name)) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let set = registered.get(name);
      if (!set) registered.set(name, (set = new Set()));
      const done = () => {
        set.delete(done);
        resolve();
      };
      set.add(done);
      void pageLoaded.then(() => setTimeout(done, HANDLER_GRACE_MS));
    });
  };

  deps.on('request', (raw) => {
    const request = raw as { rid?: unknown; name?: unknown; data?: unknown } | null;
    if (!request || typeof request.rid !== 'number' || typeof request.name !== 'string') return;
    const { rid, name } = request;
    const answer = (reply: Record<string, unknown>) =>
      void bestEffort(deps.call('request.answer', { rid, ...reply }));
    // The app may ask as soon as the frame starts, before the page's script has said what it
    // handles: a request waits for its handler, and is unknown only a moment after the page has
    // loaded without one.
    void handlerFor(name).then(() => {
      const handler = handlers.get(name);
      if (!handler) {
        answer({ error: `No handler for ${name}` });
        return;
      }
      Promise.resolve()
        .then(() => handler(request.data))
        .then(
          (result) => answer({ result: result ?? null }),
          (error: unknown) =>
            answer({ error: error instanceof Error ? error.message : String(error) }),
        );
    });
  });

  const handle = (name: string, handler: (data: unknown) => unknown): (() => void) => {
    handlers.set(name, handler);
    for (const done of [...(registered.get(name) ?? [])]) done();
    return () => {
      if (handlers.get(name) === handler) handlers.delete(name);
    };
  };

  return { handle, markPageWritten };
}
