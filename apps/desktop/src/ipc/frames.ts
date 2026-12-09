/**
 * Plug-in frames' IPC (PEN-296 T3): a main or note window asks main to sign a frame's grant.
 * The request is checked in `signRequest`, the same check every platform makes.
 */
import { signFrame } from '../frames';
import type { IpcHandlers } from '../ipc';

export function registerFramesIpc(ipc: IpcHandlers): void {
  ipc.handle('framesSign', (_call, grant) => signFrame(grant));
}
