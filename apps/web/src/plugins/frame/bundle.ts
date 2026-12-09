/**
 * Where a plug-in's frames load its files from (PEN-296 T3, P11): a shipped plug-in's are files
 * of the app, at `plugins/<folder>/` under the page's base (vite.config.ts copies them there), and
 * load by URL; a notebook's are read from its folder in `.penmoss/plugins/` at the synced head.
 */
import type { RegisteredPlugin } from '@penmoss/plugins';
import type { GitSource } from '../../sources/git-source';

/** Each shipped plug-in's manifest id, by its folder in `plugins/`. */
const MANIFESTS = import.meta.glob<{ readonly id: string }>(
  '../../../../../plugins/*/penmoss-plugin.json',
  { eager: true, import: 'default' },
);

const FOLDER = /\/plugins\/([^/]+)\//;

/** The folder in `plugins/` a shipped plug-in lives in. */
function shippedFolder(id: string): string | null {
  for (const [path, manifest] of Object.entries(MANIFESTS)) {
    if (manifest.id === id) return FOLDER.exec(path)?.[1] ?? null;
  }
  return null;
}

/** A shipped plug-in's folder on the app's own origin, as an absolute URL ending in `/`. */
function shippedAssets(id: string): string | null {
  const folder = shippedFolder(id);
  return folder
    ? new URL(`${import.meta.env.BASE_URL}plugins/${folder}/`, location.href).href
    : null;
}

/** Where the plug-in's frames load its files from. */
export async function pluginFiles(
  source: GitSource,
  plugin: RegisteredPlugin,
): Promise<{ readonly assets: string } | { readonly files: ReadonlyMap<string, Uint8Array> }> {
  if (plugin.shipped) {
    const assets = shippedAssets(plugin.id);
    if (!assets) throw new Error('The app is missing this plug-in’s files.');
    return { assets };
  }
  if (!plugin.folder) return { files: new Map() };
  return { files: await source.pluginBundle(plugin.folder) };
}
