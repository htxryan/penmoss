import { parseManifest } from './manifest';
import type { NotebookPluginSource } from './registry';

/**
 * Same Plugins in Every Notebook (PEN-338): this device's choice to give every notebook the
 * primary notebook's plugins. The primary's on and off states are this device's for every
 * notebook, and each plugin folder the primary holds is copied into the others. Nothing is ever
 * removed from another notebook: a plugin only it holds stays there, off, since the primary's
 * states don't turn it on.
 */

/** Whether a folder's manifest reads as a plugin: one that can't load isn't copied. */
function loads(manifest: string | null): boolean {
  if (manifest === null) return false;
  try {
    return parseManifest(JSON.parse(manifest)).ok;
  } catch {
    return false;
  }
}

/**
 * The folders to copy from `from` (the primary) into `to`: each that loads, and that `to` lacks
 * or holds otherwise.
 */
export function foldersToCopy(
  from: readonly NotebookPluginSource[],
  to: readonly NotebookPluginSource[],
): string[] {
  const there = new Map(to.map((source) => [source.folder, source]));
  return from
    .filter((source) => {
      if (!loads(source.manifest)) return false;
      const held = there.get(source.folder);
      return (
        !held ||
        held.manifest !== source.manifest ||
        (held.origin ?? null) !== (source.origin ?? null)
      );
    })
    .map((source) => source.folder);
}

/** Where this device keeps the choice (web: `localStorage`; Android: its preferences). */
export const SAME_PLUGINS_KEY = 'penmoss.samePlugins';
