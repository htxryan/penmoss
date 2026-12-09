/**
 * The host's side of the plug-in API (PEN-296 T3, P1, P5): it starts each runner frame that says
 * hello with a token it issued, answers the frame's calls with the handlers it was given, and
 * pushes events to it. Platform-free: the web app uses it, and so does Android's host page (T4).
 *
 * A frame is known only by its token, never by where its hello came from: the token is in the
 * runner's page, which only the frame itself holds, so a plug-in can't start the page frame it
 * made, or answer for it.
 */
import {
  API_VERSION,
  isCall,
  isHello,
  type Answer,
  type Call,
  type ErrorCode,
  type Start,
} from './protocol';

/** A call's answer, or a refusal with its code (`not_allowed` names the permission). */
export class FrameError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export type Handler = (params: unknown) => unknown;

/** One frame the host issued: what it starts with, and how its calls are answered. */
export interface FrameSpec {
  readonly start: Omit<Start, 'penmoss' | 'api'>;
  readonly handlers: Readonly<Record<string, Handler>>;
  /** Told when the frame is started, with a way to send it events; and when it goes. */
  readonly onStarted?: (frame: StartedFrame) => void;
}

export interface StartedFrame {
  emit(event: string, data?: unknown): void;
  close(): void;
}

export class FrameHost {
  private readonly issued = new Map<string, FrameSpec>();
  private readonly started = new Map<
    string,
    { port: MessagePort; frame: StartedFrame; source: Window }
  >();

  constructor(private readonly target: Window) {
    target.addEventListener('message', this.onMessage);
  }

  /** Expects the frame whose runner holds `token`; it starts once it says hello. */
  expect(token: string, spec: FrameSpec): () => void {
    this.issued.set(token, spec);
    return () => this.forget(token);
  }

  /** Every started frame, told the same thing (the theme changed). */
  broadcast(event: string, data?: unknown): void {
    for (const { frame } of this.started.values()) frame.emit(event, data);
  }

  dispose(): void {
    this.target.removeEventListener('message', this.onMessage);
    for (const token of [...this.issued.keys()]) this.forget(token);
  }

  private forget(token: string): void {
    this.issued.delete(token);
    const started = this.started.get(token);
    if (started) {
      started.port.close();
      this.started.delete(token);
    }
  }

  private readonly onMessage = (event: MessageEvent): void => {
    if (!isHello(event.data) || event.data.api !== API_VERSION) return;
    const token = event.data.token;
    const spec = this.issued.get(token);
    const source = event.source as Window | null;
    if (!spec || !source) return;
    // A frame that reloads says hello again from the same window: its old port goes, and it
    // starts afresh. Another window with the same URL (a viewer framing its page's runner
    // twice) is refused: the first to start keeps the token (A1820).
    const before = this.started.get(token);
    if (before && before.source !== source) return;
    before?.port.close();
    const channel = new MessageChannel();
    const port = channel.port1;
    const frame: StartedFrame = {
      emit: (name, data) => port.postMessage({ event: name, data }),
      close: () => this.forget(token),
    };
    this.started.set(token, { port, frame, source });
    port.onmessage = (message: MessageEvent) => {
      if (isCall(message.data)) void this.answer(port, spec, message.data);
    };
    const start: Start = { penmoss: 'start', api: API_VERSION, ...spec.start };
    // The opaque frame's origin is "null": `*` is the only target that reaches it. The port
    // goes to the window that said hello with the token, and only it holds the token.
    source.postMessage(start, '*', [channel.port2]);
    spec.onStarted?.(frame);
  };

  private async answer(port: MessagePort, spec: FrameSpec, call: Call): Promise<void> {
    const reply = (answer: Answer) => {
      if (call.id !== 0) port.postMessage(answer);
    };
    const handler = Object.hasOwn(spec.handlers, call.method)
      ? spec.handlers[call.method]
      : undefined;
    if (!handler) {
      reply({
        id: call.id,
        error: { code: 'unknown_method', message: `No such call: ${call.method}` },
      });
      return;
    }
    try {
      reply({ id: call.id, result: await handler(call.params) });
    } catch (error) {
      reply({
        id: call.id,
        error:
          error instanceof FrameError
            ? { code: error.code, message: error.message }
            : { code: 'failed', message: error instanceof Error ? error.message : String(error) },
      });
    }
  }
}
