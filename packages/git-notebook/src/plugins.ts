/**
 * The plug-ins a notebook holds (PEN-296 T2, T9): folders in `.penmoss/plugins/`, each with its
 * `penmoss-plugin.json` and the files it names. They are plain files in the repository, synced
 * with the notes, and never Yjs: a plug-in is code someone wrote, not something edited together.
 * Reading them runs nothing; each device decides whether to turn one on (P4).
 */
import { validItemPath } from '@penmoss/model/item';
import { ORIGIN_FILE } from '@penmoss/plugins/origin';
import type { Layout } from './layout';
import type { GitTransport } from './transport';

const PLUGIN_MANIFEST = 'penmoss-plugin.json';
/** The most a plug-in folder holds (T9's limit). */
export const MAX_PLUGIN_BYTES = 20 * 1024 * 1024;
const FOLDER = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** A folder in `.penmoss/plugins/`: its name, and its files (path inside it → git blob id). */
interface PluginFolder {
  readonly folder: string;
  readonly files: ReadonlyMap<string, string>;
}

/** Whether `folder` may name a plug-in's folder: lower case, as plug-in ids are. */
export function validPluginFolder(folder: string): boolean {
  return FOLDER.test(folder) && !folder.includes('..');
}

/** The plug-in folders in a listing of the repository at some head. */
function pluginFolders(layout: Layout, listing: ReadonlyMap<string, string>): PluginFolder[] {
  const prefix = layout.plugins;
  const folders = new Map<string, Map<string, string>>();
  for (const [path, blob] of listing) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) continue;
    const folder = rest.slice(0, slash);
    if (!validPluginFolder(folder)) continue;
    let files = folders.get(folder);
    if (!files) folders.set(folder, (files = new Map<string, string>()));
    files.set(rest.slice(slash + 1), blob);
  }
  return [...folders]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([folder, files]) => ({ folder, files }));
}

/** Each plug-in folder's manifest text (null when it has none), read at `head`. */
export async function readPluginManifests(
  git: GitTransport,
  layout: Layout,
  head: string,
): Promise<{ folder: string; manifest: string | null; origin?: string }[]> {
  const folders = pluginFolders(layout, await git.list(head));
  const paths = folders.flatMap((f) =>
    [PLUGIN_MANIFEST, ORIGIN_FILE]
      .filter((name) => f.files.has(name))
      .map((name) => `${layout.plugins}${f.folder}/${name}`),
  );
  const bytes = paths.length > 0 ? await git.read(head, paths) : new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  const textOf = (folder: string, name: string) => {
    const data = bytes.get(`${layout.plugins}${folder}/${name}`);
    return data ? decoder.decode(data) : null;
  };
  return folders.map((f) => {
    const origin = textOf(f.folder, ORIGIN_FILE);
    return {
      folder: f.folder,
      manifest: textOf(f.folder, PLUGIN_MANIFEST),
      ...(origin !== null ? { origin } : {}),
    };
  });
}

/** Files of one plug-in folder at `head` (each path inside it → bytes); a path not there is left out. */
async function readPluginFiles(
  git: GitTransport,
  layout: Layout,
  head: string,
  folder: string,
  paths: readonly string[],
): Promise<Map<string, Uint8Array>> {
  if (!validPluginFolder(folder)) return new Map();
  const base = `${layout.plugins}${folder}/`;
  const read = await git.read(
    head,
    paths.map((p) => `${base}${p}`),
  );
  const out = new Map<string, Uint8Array>();
  for (const [path, bytes] of read) out.set(path.slice(base.length), bytes);
  return out;
}

/**
 * Every file of one plug-in folder at `head` (path inside it → bytes), for its frames (PEN-296
 * T3); an unknown folder has none. Throws when the folder holds more than `MAX_PLUGIN_BYTES`.
 */
export async function readPluginBundle(
  git: GitTransport,
  layout: Layout,
  head: string,
  folder: string,
): Promise<Map<string, Uint8Array>> {
  if (!validPluginFolder(folder)) return new Map();
  const found = pluginFolders(layout, await git.list(head)).find((f) => f.folder === folder);
  if (!found) return new Map();
  const files = await readPluginFiles(git, layout, head, folder, [...found.files.keys()]);
  let total = 0;
  for (const bytes of files.values()) total += bytes.byteLength;
  if (total > MAX_PLUGIN_BYTES) throw new RangeError('A plug-in holds at most 20 MB.');
  return files;
}

/**
 * The commit's changes that make `folder` hold exactly `files` (null: nothing), given the
 * repository's listing: every file there now removed unless written again. Throws on a bad
 * folder or file path, or a folder over `MAX_PLUGIN_BYTES`.
 */
export function pluginFolderChanges(
  layout: Layout,
  listing: ReadonlyMap<string, string>,
  folder: string,
  files: ReadonlyMap<string, Uint8Array> | null,
): Map<string, Uint8Array | null> {
  if (!validPluginFolder(folder)) throw new RangeError(`“${folder}” can't name a plug-in's folder`);
  const base = `${layout.plugins}${folder}/`;
  const changes = new Map<string, Uint8Array | null>();
  for (const path of listing.keys()) if (path.startsWith(base)) changes.set(path, null);
  if (files) {
    let total = 0;
    for (const [rel, bytes] of files) {
      if (!validItemPath(rel)) throw new RangeError(`“${String(rel)}” can't name a plug-in's file`);
      total += bytes.length;
      changes.set(`${base}${rel}`, bytes);
    }
    if (total > MAX_PLUGIN_BYTES) throw new RangeError('A plug-in holds at most 20 MB.');
  }
  return changes;
}
