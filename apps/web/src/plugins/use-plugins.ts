import { useCallback, useSyncExternalStore } from 'react';
import type { PluginRegistry } from '@penmoss/plugins';
import type { IconName } from '@penmoss/ui/icons';
import { useSource } from '../sources/hooks';
import { plugins } from './service';

/** A notebook's plug-in registry, following changes: the notebook in scope unless one is named. */
export function usePluginRegistry(notebookId?: string | null): PluginRegistry {
  const source = useSource();
  const id = notebookId === undefined ? (source?.id ?? null) : notebookId;
  const read = useCallback(() => plugins.registryFor(id), [id]);
  return useSyncExternalStore(plugins.subscribe, read, read);
}

/** The icon a document of `kind` shows in lists: a note's, a base's or its plug-in kind's. */
export function kindIcon(kind: string | undefined, registry: PluginRegistry): IconName {
  if (kind === undefined || kind === 'note' || kind === 'daily' || kind === 'weekly') return 'file';
  if (kind === 'base') return 'base';
  return registry.kind(kind)?.icon ?? 'file';
}
