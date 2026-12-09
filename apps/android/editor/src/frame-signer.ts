/**
 * Plug-in frames on the phone (PEN-296 T4, P6, P12): each frame's runner page and CSP made on the
 * page, handed to the app to serve at the runner's origin, and used once the app says it serves
 * them (`frameReady`). The plug-in page and the note's editor page (a block's editor) each make
 * their own; a frame never gets the app's bridge (its origin is opaque).
 */
import { frameCsp, runnerPage } from '@penmoss/plugin-runner/serve';
import type { FrameSigner } from '@penmoss/plugins/frame';
import { toBase64 } from 'lib0/buffer';
import { RUNNER_ORIGIN, type FromPlugin } from './plugin-protocol';

/** A random id or token, base64url. */
function randomText(bytes: number): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export class AndroidFrames {
  /** Frames the app is registering: each resolves once it serves them. */
  private readonly registering = new Map<string, () => void>();

  constructor(private readonly post: (message: FromPlugin) => void) {}

  /** The app serves frame `id` now. */
  ready(id: string): void {
    this.registering.get(id)?.();
    this.registering.delete(id);
  }

  readonly sign: FrameSigner = (request) => {
    const id = randomText(18);
    const token = randomText(32);
    const csp = frameCsp(
      {
        v: 1,
        kind: request.kind,
        network: request.network,
        frames: request.frames,
        exp: 0,
        nonce: id,
        ...(request.assets ? { assets: request.assets } : {}),
      },
      RUNNER_ORIGIN,
      '/frame',
    );
    const ready = new Promise<void>((resolve) => this.registering.set(id, resolve));
    this.post({
      v: 1,
      type: 'frame',
      id,
      csp,
      html: runnerPage(token, request.kind),
      network: [...request.network],
    });
    return ready.then(() => ({ url: `${RUNNER_ORIGIN}/frame?n=${id}`, token }));
  };
}
