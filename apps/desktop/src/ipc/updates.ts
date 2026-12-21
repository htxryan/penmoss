/**
 * Auto-Update's IPC (A1196): anyone may read the state and check; the switch, the channel
 * and Install and Restart are the person's, after a click or key press (main window only).
 */
import type { IpcHandlers } from '../ipc';
import type { ReleaseNotes } from '../release-notes';
import type { Updates } from '../updater';

export interface UpdatesIpcDeps {
  readonly updates: Pick<
    Updates,
    'current' | 'check' | 'setAuto' | 'setChannel' | 'install' | 'acknowledge'
  >;
  readonly releaseNotes: Pick<ReleaseNotes, 'refresh' | 'current'>;
}

export function registerUpdatesIpc(ipc: IpcHandlers, deps: UpdatesIpcDeps): void {
  ipc.handle('updatesState', () => deps.updates.current());
  ipc.handle('updatesCheck', () => deps.updates.check());
  ipc.handle('updatesSetAuto', (_call, on) =>
    typeof on === 'boolean' ? deps.updates.setAuto(on) : null,
  );
  ipc.handle('updatesSetChannel', (_call, channel) =>
    channel === 'stable' || channel === 'alpha' ? deps.updates.setChannel(channel) : null,
  );
  ipc.handle('updatesInstall', () => deps.updates.install());
  // The notice after an update (PEN-110): answered after a click, in the main window.
  ipc.handle('updatesAcknowledge', () => deps.updates.acknowledge());
  // Release notes (PEN-108): the cached file at once; a newer one follows as a change.
  ipc.handle('updatesNotes', () => {
    void deps.updates.current().then((state) => deps.releaseNotes.refresh(state.channel));
    return deps.releaseNotes.current();
  });
}
