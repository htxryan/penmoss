/** Agents on this Mac's IPC (T54, A992, A993): the main window's Settings only. */
import type { IpcHandlers } from '../ipc';
import type { LocalAgents } from '../local-agents';
import type { NativeHostInstaller } from '../native-host-install';

export interface AgentsIpcDeps {
  readonly localAgents: Pick<
    LocalAgents,
    'list' | 'disconnect' | 'cliStatus' | 'installCli' | 'removeCli'
  >;
  readonly nativeHostInstaller: Pick<NativeHostInstaller, 'status' | 'connect' | 'disconnect'>;
}

export function registerAgentsIpc(ipc: IpcHandlers, deps: AgentsIpcDeps): void {
  ipc.handle('agentsList', (_call, localId) => deps.localAgents.list(localId));
  ipc.handle('agentsDisconnect', (_call, name, force) => deps.localAgents.disconnect(name, force));
  ipc.handle('cliStatus', () => deps.localAgents.cliStatus());
  ipc.handle('cliInstall', () => deps.localAgents.installCli());
  ipc.handle('cliRemove', () => deps.localAgents.removeCli());
  ipc.handle('extensionHostStatus', () => deps.nativeHostInstaller.status());
  ipc.handle('extensionHostConnect', () => deps.nativeHostInstaller.connect());
  ipc.handle('extensionHostDisconnect', () => deps.nativeHostInstaller.disconnect());
}
