/**
 * A shipped plug-in's frame files on the phone (PEN-296 T4): its `app/` folder, built into the
 * APK beside this page as the web app builds them into its own (each file an asset of the build,
 * fetched from the page's origin when a frame opens). A notebook plug-in's come from the app.
 */
import { fromBase64 } from 'lib0/buffer';

/** Each shipped plug-in's manifest id, by its folder in `plugins/`. */
const MANIFESTS = import.meta.glob<{ readonly id: string }>(
  '../../../../plugins/*/penmoss-plugin.json',
  { eager: true, import: 'default' },
);

/** Each shipped plug-in's frame files, as the URLs the build gave them. */
const FILES = import.meta.glob<string>('../../../../plugins/*/app/**', {
  query: '?url',
  import: 'default',
});

const FOLDER = /\/plugins\/([^/]+)\//;

function shippedFolder(id: string): string | null {
  for (const [path, manifest] of Object.entries(MANIFESTS)) {
    if (manifest.id === id) return FOLDER.exec(path)?.[1] ?? null;
  }
  return null;
}

/** A shipped plug-in's frame files by their path inside its `app/` folder. */
export async function shippedBundle(id: string): Promise<Map<string, Uint8Array>> {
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

/** A notebook plug-in's files as the app sent them. */
export function notebookBundle(
  files: readonly (readonly [string, string])[],
): Map<string, Uint8Array> {
  return new Map(files.map(([path, data]) => [path, fromBase64(data)] as const));
}
