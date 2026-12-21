/**
 * Plugin frames' IPC (PEN-296 T3): a main or note window asks main to sign a frame's grant.
 * The request is checked in `signRequest`, the same check every platform makes.
 */
import type { IpcHandlers } from '../ipc';

export interface FramesIpcDeps {
  readonly signFrame: (
    grant: unknown,
  ) =>
    | { readonly url: string; readonly token: string }
    | null
    | Promise<{ readonly url: string; readonly token: string } | null>;
}

export function registerFramesIpc(ipc: IpcHandlers, deps: FramesIpcDeps): void {
  ipc.handle('framesSign', (_call, grant) => deps.signFrame(grant));
}
