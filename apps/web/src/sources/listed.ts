import { useCallback } from 'react';
import { useSourcesRegistry } from './hooks';

/** Whether a note is in an open notebook and not in Trash; null while that can't be told. */
export function useListed(): (id: string) => boolean | null {
  const registry = useSourcesRegistry();
  return useCallback(
    (id: string) => {
      const source = registry.sourceOfNote(id);
      if (!source) return null;
      return source.notes.list().some((entry) => entry.id === id);
    },
    [registry],
  );
}
