/**
 * File names in a git notebook (T50, A823; #147's A743, the mirror's A201/A212/A217):
 *
 * - Every note and folder is named by the mirror's rules (`@penmoss/core/mirror`): sanitised for
 *   every filesystem, unique across the repository ignoring case, cut to fit a Windows clone.
 * - **Names are assigned once and stored** in the WorkspaceDoc (a note's `fileName`, a folder's
 *   `dirName`). A note keeps its stored name while its title's base is unchanged and nothing older
 *   holds it, so a committed file never moves because of a later note, an offline one included.
 * - **Claims ride only in commits that land** (G0's change to #147): a render writes its claims
 *   into a fork of the WorkspaceDoc, which joins the local doc once its commit is on the branch.
 *   Every claim is then made against the claims at head, so two never collide; the older-id rule
 *   stays as the tie-break of concurrent claims.
 * - Files Penmoss did not write keep their names: a `.md` is Penmoss's only when its frontmatter
 *   `id` is a note of this notebook (A217); anything else under `<dir>` reserves its name.
 */
import { effectiveParents } from '@penmoss/core/workspace';
import {
  assignFolders,
  couldBeUniqueName,
  folderDirs,
  nameKey,
  noteName,
  notePath,
  sanitizeName,
  uniqueName,
  type FolderName,
  type MirrorFolder,
} from '@penmoss/core/mirror';
import { readWorkspace, WORKSPACE_FOLDERS, WORKSPACE_NOTES } from '@penmoss/model/workspace';
import { prefixedTitle } from '@penmoss/core/keys';
import { isPluginKind } from '@penmoss/model/plugin-kind';
import * as Y from '@y/y';
import { ATTACHMENTS_DIR, PENMOSS_DIR } from './layout';
import type { NoteSummary } from './summaries';

/** A note's stored file name: `{ base, name }`, one value so a claim is atomic. */
export const NOTE_NAME_ATTR = 'fileName';
/** A folder's stored directory name (A212's `FolderName`), one value. */
const FOLDER_NAME_ATTR = 'dirName';
/**
 * Where Penmoss last rendered a note, relative to `<dir>` (null: no file, as in Trash). Stored
 * with the names, so it lands with the commit that wrote the file: a `.md` carrying the note's id
 * anywhere else is a copy someone made, which Penmoss reports and leaves alone (A823).
 */
const NOTE_PATH_ATTR = 'filePath';

interface NoteName {
  /** `noteName(title)` when it was named: another base means the title changed. */
  readonly base: string;
  readonly name: string;
}

/** What `<dir>` holds that Penmoss did not write (A217), and which `.md` files are its own. */
export interface Foreign {
  /** `<dir>\0<name key>` for every directory and file name a foreign file uses. */
  readonly reserved: ReadonlySet<string>;
  /** Name keys of foreign `.md` files, anywhere: a note never takes one (names are repo-wide). */
  readonly noteKeys: ReadonlySet<string>;
  /** Penmoss's rendered files at head: path → note id. */
  readonly penmoss: ReadonlyMap<string, string>;
  /** The foreign files, relative to `<dir>` (Status lists them). */
  readonly paths: readonly string[];
  /** Copies of Penmoss's files (a note's id, not where Penmoss put it), relative to `<dir>`. */
  readonly copies: readonly string[];
  /**
   * The directory (a repository path) of each of Penmoss's files that belongs to a plugin item
   * (PEN-296): an item renders as a directory of files, and is named by it.
   */
  readonly itemDirs: ReadonlyMap<string, string>;
}

/** A base's file extension (PEN-27, B3); every other document is a `.md` note. */
export const BASE_EXT = '.base';

/** Whether a file is one Penmoss renders: a note's `.md` or a base's `.base`. */
function isRendered(rel: string): boolean {
  return rel.endsWith('.md') || rel.endsWith(BASE_EXT);
}

/** A directory name an item could render as: a name, a dot and a short extension. */
const ITEM_DIR = /^(.+)\.[a-z0-9]{1,16}$/;

/** A rendered file's (or an item directory's) name without its extension. */
function stem(file: string): string {
  if (file.endsWith(BASE_EXT)) return file.slice(0, -BASE_EXT.length);
  if (file.endsWith('.md')) return file.slice(0, -'.md'.length);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

const FRONTMATTER_ID = /^---\r?\nid: ([0-9A-Z]{26})\r?\n/;
const decoder = new TextDecoder();

/** The Penmoss id in a markdown file's frontmatter (`id:` is always its first key, A205). */
export function frontmatterId(bytes: Uint8Array | null | undefined): string | null {
  if (!bytes) return null;
  return FRONTMATTER_ID.exec(decoder.decode(bytes.subarray(0, 64)))?.[1] ?? null;
}

/**
 * Sorts the files under `root` (repository paths) into Penmoss's and foreign ones. `idOf` gives a
 * `.md` file's frontmatter id; `known` is every note id this notebook has (purged ones included,
 * so their files are recognised and removed).
 */
export function foreignOf(
  files: Iterable<string>,
  idOf: (path: string) => string | null,
  root: string,
  known: ReadonlySet<string>,
  /** Whether Penmoss put the file at `rel` for note `id` (default: every file with a known id). */
  owns: (rel: string, id: string) => boolean = () => true,
  /** Plugin items' directories (repository paths) → item id (PEN-296). */
  items: ReadonlyMap<string, string> = new Map(),
): Foreign {
  const reserved = new Set<string>();
  const noteKeys = new Set<string>();
  const penmoss = new Map<string, string>();
  const itemDirs = new Map<string, string>();
  const paths: string[] = [];
  const copies: string[] = [];
  for (const path of files) {
    if (!path.startsWith(root)) continue;
    const rel = path.slice(root.length);
    if (rel.startsWith(`${PENMOSS_DIR}/`) || rel.startsWith(`${ATTACHMENTS_DIR}/`)) continue;
    if (items.size > 0) {
      const dir = itemDirOf(path, items);
      if (dir !== null) {
        const id = items.get(dir)!;
        if (known.has(id) && owns(dir.slice(root.length), id)) {
          penmoss.set(path, id);
          itemDirs.set(path, dir);
          continue;
        }
      }
    }
    if (isRendered(rel)) {
      const id = idOf(path);
      if (id && known.has(id)) {
        if (owns(rel, id)) {
          penmoss.set(path, id);
          continue;
        }
        // A copy keeps its name like any file Penmoss did not write, and is reported.
        copies.push(rel);
      }
    }
    paths.push(rel);
    const parts = rel.split('/');
    for (let i = 0; i < parts.length; i++) {
      reserved.add(`${parts.slice(0, i).join('/')}\0${nameKey(parts[i]!)}`);
    }
    // A base's name and a note's share one namespace, so `[[Reading]]` names one of them.
    const last = parts.at(-1)!;
    if (isRendered(last)) noteKeys.add(nameKey(stem(last)));
    // A directory that could be an item's (`Site.page/`, PEN-296) holds its name too, so an item
    // never renders into a directory someone else made.
    for (const part of parts.slice(0, -1)) {
      const item = ITEM_DIR.exec(part);
      if (item) noteKeys.add(nameKey(item[1]!));
    }
  }
  return { reserved, noteKeys, penmoss, paths: paths.sort(), copies: copies.sort(), itemDirs };
}

/** The item directory `path` is inside, or null. */
function itemDirOf(path: string, items: ReadonlyMap<string, string>): string | null {
  for (let slash = path.lastIndexOf('/'); slash > 0; slash = path.lastIndexOf('/', slash - 1)) {
    const dir = path.slice(0, slash);
    if (items.has(dir)) return dir;
  }
  return null;
}

function stored(node: unknown, attr: string): Record<string, unknown> | null {
  if (!(node instanceof Y.Node)) return null;
  const value: unknown = node.getAttr(attr);
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Longest name a claim may hold: a note name, a suffix and room to spare. */
const MAX_CLAIM_CHARS = 160;

/**
 * A stored name is used only when Penmoss could have made it (A823): a claim is data from any
 * writer, so one that would leave its directory (`sub/README`, `..`) or that the mirror's rules
 * would change is ignored, and the note or folder is named afresh.
 */
function validName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= MAX_CLAIM_CHARS &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\\') &&
    sanitizeName(name) === name
  );
}

/**
 * What was worked out from a stored claim, and from a note's summary, kept with the object it was
 * read from: a change to either makes a new one. Every name is assigned again whenever any note
 * changes, and checking 50,000 of them took most of that.
 */
const readClaims = new WeakMap<object, NoteName | null>();
const readBases = new WeakMap<NoteSummary, string>();

/** A note's stored name, when it is a valid one. */
function storedNoteName(node: unknown): NoteName | null {
  const value = stored(node, NOTE_NAME_ATTR);
  if (!value) return null;
  let claim = readClaims.get(value);
  if (claim === undefined) {
    const { base, name } = value;
    claim = typeof base === 'string' && validName(name) ? { base, name } : null;
    readClaims.set(value, claim);
  }
  return claim;
}

/** The name a note's key and title ask for. */
function baseOf(held: NoteSummary): string {
  let base = readBases.get(held);
  if (base === undefined) {
    base = noteName(prefixedTitle(held.key, held.title));
    readBases.set(held, base);
  }
  return base;
}

/** A folder's stored directory name, when it is a valid one. */
function storedFolderName(node: unknown): FolderName | null {
  const value = stored(node, FOLDER_NAME_ATTR);
  if (
    !value ||
    typeof value['base'] !== 'string' ||
    !validName(value['name']) ||
    typeof value['top'] !== 'boolean' ||
    !(value['parentId'] === null || typeof value['parentId'] === 'string')
  ) {
    return null;
  }
  return {
    base: value['base'],
    name: value['name'],
    top: value['top'],
    parentId: value['parentId'],
  };
}

/**
 * Where Penmoss last put a note's file, relative to `<dir>`: a path, null for none (in Trash),
 * or undefined when no render stored one (notebooks from before the record: every file with the
 * note's id counts as Penmoss's).
 */
export function storedNotePath(workspace: Y.Doc, noteId: string): string | null | undefined {
  const node: unknown = workspace.get(WORKSPACE_NOTES).getAttr(noteId);
  if (!(node instanceof Y.Node) || !node.hasAttr(NOTE_PATH_ATTR)) return undefined;
  const value: unknown = node.getAttr(NOTE_PATH_ATTR);
  return typeof value === 'string' ? value : null;
}

export interface Named {
  /** Every folder's name (claimed or kept). */
  readonly folders: ReadonlyMap<string, FolderName>;
  /** Every folder's directory relative to `<dir>`. */
  readonly dirs: ReadonlyMap<string, string>;
  /** Every registered note's name, Trash included. */
  readonly names: ReadonlyMap<string, NoteName & { readonly title: string }>;
  /** Every live note's file (a repository path); notes in Trash have none. */
  readonly paths: ReadonlyMap<string, string>;
}

/**
 * Names and paths for every folder and live note. A note keeps its stored claim (with none, its
 * file's name at head, A1694) while its title's base is unchanged and no older note (or a foreign
 * file) holds the name; every other note is
 * named afresh, in id order, so the older id wins a clash between concurrent claims.
 */
export function assignNames(input: {
  readonly workspace: Y.Doc;
  /** A held note's summary (`NotebookReplica.summary`); undefined when this device has no doc. */
  readonly summary: (id: string) => NoteSummary | undefined;
  readonly purged: ReadonlySet<string>;
  readonly foreign: Foreign;
  readonly root: string;
}): Named {
  const { workspace, summary, purged, foreign, root } = input;
  const snapshot = readWorkspace(workspace);
  const parents = effectiveParents(snapshot.folders);
  const folderNodes = workspace.get(WORKSPACE_FOLDERS);
  const mirrorFolders: MirrorFolder[] = snapshot.folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    parentId: parents.get(folder.id) ?? null,
  }));
  const previous = new Map<string, FolderName>();
  for (const folder of snapshot.folders) {
    const name = storedFolderName(folderNodes.getAttr(folder.id));
    if (name) previous.set(folder.id, name);
  }
  const folders = assignFolders(mirrorFolders, previous, (dir, key) =>
    foreign.reserved.has(`${dir}\0${key}`),
  );
  const dirs = folderDirs(mirrorFolders, folders);

  const registry = workspace.get(WORKSPACE_NOTES);
  // Notes in Trash keep their names (a restore puts the file back where it was), but no file.
  const summaries = new Map<string, NoteSummary>();
  for (const entry of snapshot.notes) {
    if (purged.has(entry.id)) continue;
    const held = summary(entry.id);
    if (held) summaries.set(entry.id, held);
  }
  const live = snapshot.notes
    .filter((entry) => summaries.has(entry.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const taken = new Set(foreign.noteKeys);
  // Each note's file names at head. Two devices registering the same note offline (a daily
  // note) each make its registry entry, and one wins whole, so a claim stored in the other is
  // lost; the file it named is still at head, and keeps the note's name.
  const committed = new Map<string, string[]>();
  for (const [path, id] of foreign.penmoss) {
    const named = foreign.itemDirs.get(path) ?? path;
    const file = stem(named.slice(named.lastIndexOf('/') + 1));
    committed.set(id, [...(committed.get(id) ?? []), file]);
  }
  // A base's file and an item's directory end in an extension a folder's name may end in too
  // (`Reading.base` beside the base Reading): git holds one of the two at a path, so the base or
  // item takes another name. A note's `.md` never clashes: no folder is named `*.md`.
  const folderPathKeys = new Set([...dirs.values()].map(nameKey));
  const onFolder = (
    entry: { readonly folderId: string | null },
    held: NoteSummary,
    key: string,
  ) => {
    const ext = held.base ? BASE_EXT : held.ext ? `.${held.ext}` : null;
    if (ext === null) return false;
    const dir = entry.folderId === null ? '' : (dirs.get(entry.folderId) ?? '');
    return folderPathKeys.has(`${dir ? `${nameKey(dir)}/` : ''}${key}${ext}`);
  };
  const names = new Map<string, NoteName & { title: string }>();
  const later: Array<[(typeof live)[number], string, string]> = [];
  for (const entry of live) {
    const held = summaries.get(entry.id)!;
    const title = held.title;
    const base = baseOf(held);
    const kept = (committed.get(entry.id) ?? []).find((file) =>
      couldBeUniqueName(file, base, entry.id),
    );
    const claim =
      storedNoteName(registry.getAttr(entry.id)) ??
      (kept === undefined ? null : { base, name: kept });
    const key = claim ? nameKey(claim.name) : null;
    if (
      claim &&
      claim.base === base &&
      key !== null &&
      !taken.has(key) &&
      !onFolder(entry, held, key)
    ) {
      taken.add(key);
      names.set(entry.id, { base, name: claim.name, title });
    } else {
      later.push([entry, base, title]);
    }
  }
  for (const [entry, base, title] of later) {
    const held = summaries.get(entry.id)!;
    const name = uniqueName(base, entry.id, (key) => taken.has(key) || onFolder(entry, held, key));
    taken.add(nameKey(name));
    names.set(entry.id, { base, name, title });
  }
  const paths = new Map<string, string>();
  for (const entry of live) {
    const held = summaries.get(entry.id)!;
    if (held.deleted) continue;
    // A plugin item with no directory extension of its own has nothing to render.
    if (isPluginKind(held.kind) && !held.ext) continue;
    const dir = entry.folderId === null ? '' : (dirs.get(entry.folderId) ?? '');
    const path = notePath(dir, names.get(entry.id)!.name);
    const stemmed = path.slice(0, -'.md'.length);
    paths.set(
      entry.id,
      `${root}${held.base ? `${stemmed}${BASE_EXT}` : held.ext ? `${stemmed}.${held.ext}` : path}`,
    );
  }
  return { folders, dirs, names, paths };
}

/** One claim to write: an attribute of a folder's or a note's entry in the WorkspaceDoc. */
export interface ClaimWrite {
  readonly kind: 'folder' | 'note';
  readonly id: string;
  readonly attr: string;
  readonly value: unknown;
}

/**
 * The claims a render's names make (A823) that `doc` (the WorkspaceDoc) does not hold yet, so
 * unchanged names never ping-pong. Reads only: a sync whose names are all claimed already forks
 * nothing (A1791).
 */
export function claimWrites(named: Named, doc: Y.Doc, root: string = ''): ClaimWrite[] {
  const folders = doc.get(WORKSPACE_FOLDERS);
  const registry = doc.get(WORKSPACE_NOTES);
  const writes: ClaimWrite[] = [];
  // Key order never counts: a value read back is the same claim.
  const canon = (value: unknown) =>
    JSON.stringify(value, (_key, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))
        : v,
    );
  const same = (a: unknown, b: unknown) => canon(a) === canon(b);
  for (const [id, name] of named.folders) {
    const node: unknown = folders.getAttr(id);
    if (!(node instanceof Y.Node)) continue;
    if (!same(stored(node, FOLDER_NAME_ATTR), name)) {
      writes.push({ kind: 'folder', id, attr: FOLDER_NAME_ATTR, value: { ...name } });
    }
  }
  for (const [id, name] of named.names) {
    const node: unknown = registry.getAttr(id);
    if (!(node instanceof Y.Node)) continue;
    const value: NoteName = { base: name.base, name: name.name };
    const held = stored(node, NOTE_NAME_ATTR);
    const kept =
      held?.['base'] === value.base &&
      held['name'] === value.name &&
      Object.keys(held).length === 2;
    if (!kept) {
      writes.push({ kind: 'note', id, attr: NOTE_NAME_ATTR, value });
    }
    const path = named.paths.get(id);
    const rel = path === undefined ? null : path.slice(root.length);
    const current: unknown = node.hasAttr(NOTE_PATH_ATTR)
      ? node.getAttr(NOTE_PATH_ATTR)
      : undefined;
    if (current !== rel) writes.push({ kind: 'note', id, attr: NOTE_PATH_ATTR, value: rel });
  }
  return writes;
}

/** Writes `writes` into `doc` (a fork of the WorkspaceDoc that holds their entries). */
export function applyClaims(doc: Y.Doc, writes: readonly ClaimWrite[], origin: unknown): void {
  if (writes.length === 0) return;
  const folders = doc.get(WORKSPACE_FOLDERS);
  const registry = doc.get(WORKSPACE_NOTES);
  doc.transact(() => {
    for (const { kind, id, attr, value } of writes) {
      const node: unknown = (kind === 'folder' ? folders : registry).getAttr(id);
      if (node instanceof Y.Node) node.setAttr(attr, value);
    }
  }, origin);
}
