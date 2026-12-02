/**
 * Which sidebar folders are open: per device, so it lives in localStorage
 * rather than the synced WorkspaceDoc. Storage can be missing or throw
 * (private windows, blocked site data); the tree then starts collapsed.
 */
import { useCallback } from 'react';
import { devicePref, useDevicePref } from '../shell/device-pref';

const EXPANDED_KEY = 'penmoss.sidebar.expanded';

function parseExpanded(stored: string | null): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(stored ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

const expandedFolders = devicePref<ReadonlySet<string>>(EXPANDED_KEY, {
  parse: parseExpanded,
  serialise: (ids) => JSON.stringify([...ids]),
});

/** The open folders, and a setter that opens (true), closes (false) or toggles (undefined) some. */
export function useExpanded(): [
  ReadonlySet<string>,
  (ids: readonly string[], open?: boolean) => void,
] {
  const [expanded, setExpanded] = useDevicePref(expandedFolders);
  const change = useCallback(
    (ids: readonly string[], open?: boolean) => {
      const current = expandedFolders.read();
      const next = new Set(current);
      for (const id of ids) {
        const want = open ?? !next.has(id);
        if (want) next.add(id);
        else next.delete(id);
      }
      if (next.size === current.size && [...next].every((id) => current.has(id))) return;
      setExpanded(next);
    },
    [setExpanded],
  );
  return [expanded, change];
}
