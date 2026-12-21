/**
 * A plugin's service frame (API 2, PEN-367, PEN-371): its `service` file, run unseen in the same
 * sandboxed runner as its viewers, for the editor's extension points. The app asks it things by
 * name (`suggest:<id>`, `action:<id>`) and it answers; it reaches nothing of the notebook, only
 * its own settings. One per window per plugin, started when first needed (`ServicePool`).
 */
import type { StartedFrame } from '@penmoss/plugin-runner/host';
import { FrameError } from '@penmoss/plugin-runner/host';
import type { PluginGrant } from '../state';
import { FRAME_ALLOW, FRAME_SANDBOX } from './attributes';
import type { FramePlatform } from './page-frames';
import { bestEffort } from '@penmoss/core/best-effort';

/** Where a frame's files come from: a notebook plugin's bundle, or a shipped plugin's folder. */
type ServiceFiles =
  { readonly files: ReadonlyMap<string, Uint8Array> } | { readonly assets: string };

/** How long one request may take before the app gives up on it. */
const SERVICE_REQUEST_MS = 4_000;
/** How long a service frame may take to start before its requests fail. */
const SERVICE_START_MS = 15_000;
/** The most an answer may hold, as JSON: a table's or a list's worth. */
const MAX_ANSWER_JSON = 512 * 1024;

export interface StartedService {
  /** The runner URL to show in a frame no one sees; null where frames can't run. */
  readonly url: string | null;
  /** Asks the service; resolves with its answer, rejects when it fails, is unknown or is slow. */
  request(name: string, data: unknown, timeoutMs?: number): Promise<unknown>;
  dispose(): void;
}

/** Starts a plugin's service frame. The platform shows `url` in a hidden frame. */
export async function startServiceFrame(
  options: ServiceFiles & {
    readonly platform: FramePlatform;
    readonly plugin: { readonly id: string; readonly name: string };
    readonly grant: Pick<PluginGrant, 'network'>;
    readonly entry: string;
    /** The plugin's settings on this device, each by id. */
    readonly settings: () => Readonly<Record<string, unknown>>;
  },
): Promise<StartedService> {
  const { platform, plugin } = options;
  let frame: StartedFrame | null = null;
  let ready: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  let next = 1;
  const waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: unknown }
  >();
  const settle = (rid: number) => {
    const entry = waiting.get(rid);
    if (!entry) return null;
    waiting.delete(rid);
    clearTimeout(entry.timer as ReturnType<typeof setTimeout>);
    return entry;
  };
  const signed = await platform.sign({
    kind: 'plugin',
    network: options.grant.network,
    frames: false,
    ...('assets' in options ? { assets: options.assets } : {}),
  });
  if (!signed) {
    return {
      url: null,
      request: () => Promise.reject(new Error('Plugins can’t run here.')),
      dispose: () => undefined,
    };
  }
  const undo = platform.host().expect(signed.token, {
    start: {
      kind: 'plugin',
      entry: options.entry,
      ...('assets' in options
        ? { files: [], assets: options.assets }
        : { files: [...options.files] }),
      theme: platform.theme(),
      context: { plugin: { id: plugin.id, name: plugin.name } },
    },
    handlers: {
      'request.answer': (params) => {
        const p = params as { rid?: unknown; result?: unknown; error?: unknown } | null;
        if (!p || typeof p.rid !== 'number') throw new FrameError('bad_request', 'No rid');
        const entry = settle(p.rid);
        if (!entry) return null;
        if (typeof p.error === 'string') {
          entry.reject(new Error(p.error.slice(0, 500)));
          return null;
        }
        let size: number;
        try {
          size = JSON.stringify(p.result ?? null).length;
        } catch {
          entry.reject(new Error('Its answer isn’t JSON'));
          return null;
        }
        if (size > MAX_ANSWER_JSON) entry.reject(new Error('Its answer is too large'));
        else entry.resolve(p.result ?? null);
        return null;
      },
      'settings.get': () => options.settings(),
    },
    onStarted: (startedFrame) => {
      frame = startedFrame;
      ready();
    },
  });
  const startTimeout = new Promise<never>((_, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${plugin.name} didn’t start`)),
      SERVICE_START_MS,
    );
    void started.then(() => clearTimeout(timer));
  });
  // Nobody may be waiting yet: a failed start mustn't be an unhandled rejection.
  void bestEffort(startTimeout);
  return {
    url: signed.url,
    async request(name, data, timeoutMs = SERVICE_REQUEST_MS) {
      await Promise.race([started, startTimeout]);
      const rid = next++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          settle(rid)?.reject(new Error(`${plugin.name} took too long`));
        }, timeoutMs);
        waiting.set(rid, { resolve, reject, timer });
        frame?.emit('request', { rid, name, data });
      });
    },
    dispose() {
      for (const rid of [...waiting.keys()]) settle(rid)?.reject(new Error('Closed'));
      undo();
    },
  };
}

/**
 * Shows a service's runner in `document`, unseen: a 1px frame off screen that no one reads or
 * focuses, sandboxed as every plugin frame is. Returns how to take it away.
 */
export function mountServiceFrame(document: Document, url: string, pluginId: string): () => void {
  const frame = document.createElement('iframe');
  frame.className = 'plugin-service-frame';
  frame.setAttribute('sandbox', FRAME_SANDBOX);
  frame.setAttribute('allow', FRAME_ALLOW);
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = 'Plugin service';
  frame.dataset['testid'] = 'plugin-service-frame';
  frame.dataset['plugin'] = pluginId;
  Object.assign(frame.style, {
    position: 'fixed',
    width: '1px',
    height: '1px',
    left: '-10px',
    top: '-10px',
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
  });
  frame.src = url;
  document.body.append(frame);
  return () => frame.remove();
}
