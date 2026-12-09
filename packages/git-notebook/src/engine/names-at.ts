/**
 * What the files at head say about names (A823), as a sync's render and `renderAll` both read
 * them: which rendered files are Penmoss's and whose, which are foreign, and every note's name.
 */
import { readWorkspace } from '@penmoss/model/workspace';
import type * as Y from '@y/y';
import type { Layout } from '../layout';
import {
  assignNames,
  BASE_EXT,
  foreignOf,
  storedNotePath,
  type Foreign,
  type Named,
} from '../names';
import { purgedFile } from '../purge';
import type { NotebookReplica } from '../replica';

/** The `.md` files at head under the notebook's directory, outside `.penmoss/`. */
export function renderedPaths(layout: Layout, files: ReadonlyMap<string, string>): string[] {
  return [...files.keys()].filter(
    (path) => path.endsWith('.md') && !path.startsWith(layout.base) && layout.contains(path),
  );
}

/**
 * The files at head as Penmoss's and foreign ones, `idOf` giving a rendered file's frontmatter
 * id: a file is a note's when this device knows the note (its doc, a purge, the registry).
 */
export function foreignAt(
  replica: NotebookReplica,
  layout: Layout,
  files: ReadonlyMap<string, string>,
  idOf: (path: string) => string | null,
  purged: ReadonlySet<string>,
): Foreign {
  const registered = readWorkspace(replica.workspace).notes.map((note) => note.id);
  const known = new Set([...replica.noteIds(), ...purged, ...registered]);
  // A base's file has no frontmatter: it is Penmoss's where Penmoss last put it (B3), a base
  // deleted for good included, so the render that lands the purge removes it (#346).
  // A plug-in item's directory (PEN-296) is known the same way: every file under it is its.
  const bases = new Map<string, string>();
  const items = new Map<string, string>();
  const place = (id: string, at: string | null | undefined) => {
    if (!at) return;
    if (at.endsWith(BASE_EXT)) bases.set(`${layout.root}${at}`, id);
    else if (!at.endsWith('.md')) items.set(`${layout.root}${at}`, id);
  };
  for (const id of registered) place(id, storedNotePath(replica.workspace, id));
  for (const id of purged) place(id, purgedFile(replica.workspace, id));
  const ids = (path: string) => (path.endsWith(BASE_EXT) ? (bases.get(path) ?? null) : idOf(path));
  return foreignOf(files.keys(), ids, layout.root, known, owner(replica.workspace, purged), items);
}

/** Every folder's and live note's name and path, around the foreign files. */
export function namesAt(
  replica: NotebookReplica,
  layout: Layout,
  purged: ReadonlySet<string>,
  foreign: Foreign,
): Named {
  return assignNames({
    workspace: replica.workspace,
    summary: (id) => replica.summary(id),
    purged,
    foreign,
    root: layout.root,
  });
}

/** Where each note's file is at head: note id → path (an item's directory, PEN-296). */
export function headPaths(foreign: Foreign): Map<string, string> {
  return new Map(
    [...foreign.penmoss].map(([path, id]) => [id, foreign.itemDirs.get(path) ?? path]),
  );
}

/**
 * Whether Penmoss put the file at `rel` (relative to `<dir>`) for note `id` (A823): where it
 * last rendered it, as stored with the names that landed. A file with the note's id anywhere
 * else is a copy someone made: Penmoss leaves it. A purged note's files all go (A828); a note
 * with no stored path (rendered before the record existed) owns every file with its id.
 */
function owner(workspace: Y.Doc, purged: ReadonlySet<string>) {
  return (rel: string, id: string) => {
    if (purged.has(id)) return true;
    const at = storedNotePath(workspace, id);
    return at === undefined || at === rel;
  };
}
