/**
 * A plugin's frame files on the phone (PEN-296 T4, P11): a shipped plugin's `app/` folder is in
 * the APK beside this page, loaded by URL; a notebook plugin's come from the app.
 */
import { fromBase64 } from 'lib0/buffer';

/** Each shipped plugin's manifest id, by its folder in `plugins/`. */
const MANIFESTS = import.meta.glob<{ readonly id: string }>(
  '../../../../plugins/*/penmoss-plugin.json',
  { eager: true, import: 'default' },
);

const FOLDER = /\/plugins\/([^/]+)\//;

function shippedFolder(id: string): string | null {
  for (const [path, manifest] of Object.entries(MANIFESTS)) {
    if (manifest.id === id) return FOLDER.exec(path)?.[1] ?? null;
  }
  return null;
}

/**
 * A shipped plugin's folder in the APK, beside this page (`…/assets/editor/plugins/<folder>/`,
 * vite.config.ts copies it there): its frames load its files by URL (P11).
 */
export function shippedAssets(id: string): string | null {
  const folder = shippedFolder(id);
  return folder ? new URL(`plugins/${folder}/`, document.baseURI).href : null;
}

/** A notebook plugin's files as the app sent them. */
export function notebookBundle(
  files: readonly (readonly [string, string])[],
): Map<string, Uint8Array> {
  return new Map(files.map(([path, data]) => [path, fromBase64(data)] as const));
}
