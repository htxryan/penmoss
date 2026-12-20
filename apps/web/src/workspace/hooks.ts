import { useContext, useSyncExternalStore } from 'react';
import { SourceContext } from '../sources';
import type { Workspace, WorkspaceState } from './service';

export function useWorkspace(): Workspace {
  const workspace = useContext(SourceContext)?.workspace ?? null;
  if (!workspace) throw new Error('useWorkspace outside SourceScope');
  return workspace;
}

export function useWorkspaceState(): WorkspaceState {
  const workspace = useWorkspace();
  return useSyncExternalStore(workspace.subscribe, workspace.getState, workspace.getState);
}
