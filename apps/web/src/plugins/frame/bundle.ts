/**
 * A plug-in's files for its frames (PEN-296 T3): a shipped plug-in's come with the app, from its
 * `app/` folder (each file an asset of the build, fetched when a frame opens); a notebook's are
 * read from its folder in `.penmoss/plugins/` at the synced head.
 */
import type { RegisteredPlugin } from '@penmoss/plugins';
import type { GitSource } from '../../sources/git-source';

/** Each shipped plug-in's manifest id, by its folder in `plugins/`. */
const MANIFESTS = import.meta.glob<{ readonly id: string }>(
  '../../../../../plugins/*/penmoss-plugin.json',
  { eager: true, import: 'default' },
);

/** Each shipped plug-in's frame files, as the URLs the build gave them. */
const FILES = import.meta.glob<string>('../../../../../plugins/*/app/**', {
  query: '?url',
  import: 'default',
});

const FOLDER = /\/plugins\/([^/]+)\//;

/** The folder in `plugins/` a shipped plug-in lives in. */
function shippedFolder(id: string): string | null {
  for (const [path, manifest] of Object.entries(MANIFESTS)) {
    if (manifest.id === id) return FOLDER.exec(path)?.[1] ?? null;
  }
  return null;
}

async function shippedBundle(id: string): Promise<Map<string, Uint8Array>> {
  const folder = shippedFolder(id);
  const files = new Map<string, Uint8Array>();
  if (!folder) return files;
  const prefix = `/plugins/${folder}/app/`;
  await Promise.all(
    Object.entries(FILES).map(async ([path, load]) => {
      const at = path.indexOf(prefix);
      if (at < 0) return;
      const response = await fetch(await load());
      if (!response.ok) throw new Error(`The app is missing ${path.slice(at + prefix.length)}.`);
      files.set(path.slice(at + prefix.length), new Uint8Array(await response.arrayBuffer()));
    }),
  );
  return files;
}

/** Every file the plug-in's frames run from, by its path inside the plug-in. */
export function pluginBundle(
  source: GitSource,
  plugin: RegisteredPlugin,
): Promise<Map<string, Uint8Array>> {
  if (plugin.shipped) return shippedBundle(plugin.id);
  if (!plugin.folder) return Promise.resolve(new Map<string, Uint8Array>());
  return source.pluginBundle(plugin.folder);
}
