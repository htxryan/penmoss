/**
 * Duplicate, and moving or copying notes and folders between notebooks (PEN-217), as the Mac's
 * `apps/web/src/workspace/transfer.ts` does them, for agents (`duplicate_note`, `copy_note`,
 * `copy_folder`, and `move_note` or `move_folder` into another notebook) and Android's engine
 * page.
 *
 * A note's id belongs to one notebook (A826), so a note that crosses is a new note: its body,
 * title and tags copied under a new id (`copyNote`), the images and files it shows copied into
 * the other notebook, and links between notes that cross together pointed at the copies. A move
 * then puts the originals in Trash in the notebook they came from, where they can be restored.
 *
 * The notebook a copy leaves gives a `TransferBundle` (`bundle`), and the one it goes to takes
 * it in (`take`): the same notebook, another one this server serves, or another engine page on
 * a phone.
 */
import {
  importedBefore,
  newPropertyTypes,
  planObsidianImport,
  type ObsidianPlan,
  type Vault,
} from '@penmoss/core/obsidian';
import {
  compareOrder,
  folderPath,
  isOrderKey,
  keyBetween,
  type SortMode,
} from '@penmoss/core/workspace';
import { readSchemaEntry } from '@penmoss/core/properties';
import { obsidianBundle, readObsidianSource } from '@penmoss/model/obsidian';
import { carryPropertyTypes, crossedNote, type CrossedNote } from '@penmoss/model/property-carry';
import { copyNote, copyTitle, noteAttachmentPaths } from '@penmoss/model/records';
import {
  aiOf,
  carryFolder,
  keyAttrsOf,
  moveFolder,
  raiseKeyFloors,
  readPropertySchema,
  readWorkspace,
  registerNote,
  setPropertySchemaEntry,
} from '@penmoss/model/workspace';
import * as Y from '@y/y';
import { LocalError, type NoteCatalog } from './catalog';
import type { NotebookOps } from '../ops';
import { fromBase64, toBase64 } from '../github';
import { isRecord } from '@penmoss/core/guards';
import type { BundleFolder, BundleNote, TransferBundle } from '@penmoss/model/bundle';

export type { TransferBundle } from '@penmoss/model/bundle';

/** What taking a bundle in made: each note's and folder's copy by its original id. */
export interface TakenBundle {
  readonly notes: Record<string, string>;
  readonly folders: Record<string, string>;
  readonly missingFiles: number;
}

/** The items a transfer names, by their ids. */
export interface TransferItems {
  readonly notes?: readonly string[];
  readonly folders?: readonly string[];
}

export class LocalTransfer {
  constructor(
    private readonly notes: NoteCatalog,
    private readonly ops: NotebookOps,
    /** An attachment's bytes by its path, from this device or the notebook's branch. */
    private readonly file: (path: string) => Promise<Uint8Array | null>,
    private readonly clock: () => number,
    private readonly newId: () => string,
  ) {}

  private get workspace(): Y.Doc {
    return this.ops.workspace;
  }

  /**
   * Duplicate (T68, #227): a copy of the note just after it in its folder, titled "<title>
   * (copy)", "(copy 2)" and on, with its tags. Comments stay with the original.
   */
  duplicate(id: string): { id: string; title: string; folderId: string | null } {
    const { doc, info } = this.notes.writable(id);
    const title = copyTitle(
      info.title,
      this.notes.all().map((note) => note.title),
    );
    const copyId = this.newId();
    const record = copyNote(Y.encodeStateAsUpdate(doc), {
      id: copyId,
      title,
      now: new Date(this.clock()),
    });
    this.ops.engine.replica.adopt(copyId, record.update);
    const snapshot = readWorkspace(this.workspace);
    const entry = snapshot.notes.find((note) => note.id === id)!;
    const next = snapshot.notes
      .filter((note) => note.folderId === entry.folderId && note.position > entry.position)
      .map((note) => note.position)
      .sort()[0];
    registerNote(this.workspace, {
      id: copyId,
      folderId: entry.folderId,
      position: keyBetween(entry.position, next ?? null),
    });
    return { id: copyId, title, folderId: entry.folderId };
  }

  /**
   * What crosses for these notes and folders: a folder takes everything inside it, so a note or
   * folder already inside a named folder is left out; the rest keep the app's order. Notes in
   * Trash stay behind. Refused when a named note or folder is not here, or a note is in Trash.
   */
  async bundle(items: TransferItems): Promise<TransferBundle> {
    // Where the apps show each: what is at the top there, and a loop of folders, crosses as shown.
    const snapshot = this.notes.tree();
    // A folder's bases go with it (PEN-27).
    const live = new Map(
      this.notes.live({ bases: true, items: true }).map((note) => [note.id, note]),
    );
    const byId = new Map(snapshot.folders.map((folder) => [folder.id, folder]));
    const named = new Set(items.folders ?? []);
    for (const id of named) {
      if (!byId.has(id)) throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    for (const id of items.notes ?? []) {
      this.notes.require(id);
      if (!live.has(id)) throw new LocalError(409, 'in_trash', 'The note is in Trash');
    }
    const inside = (folderId: string | null): boolean => {
      for (let at = folderId; at !== null; at = byId.get(at)?.parentId ?? null) {
        if (named.has(at)) return true;
      }
      return false;
    };
    const ordered = <T extends { readonly id: string; readonly position: string }>(list: T[]) =>
      list.sort(compareOrder);
    const folders: BundleFolder[] = [];
    const notes: BundleNote[] = [];
    const positions = new Map(snapshot.notes.map((note) => [note.id, note.position]));
    const addNote = (id: string, parent: string | null) => {
      const { doc } = this.notes.require(id);
      notes.push({
        id,
        title: live.get(id)?.title ?? '',
        parent,
        state: Y.encodeStateAsUpdate(doc),
        ...(parent === null ? {} : { position: positions.get(id) ?? 'a0' }),
      });
    };
    const addFolder = (id: string, parent: string | null) => {
      const folder = byId.get(id)!;
      folders.push({
        id,
        name: folder.name,
        parent,
        sortMode: folder.sortMode,
        ...(parent === null ? {} : { position: folder.position }),
        ...(folder.together ? { together: true as const } : {}),
        ...(folder.aiDescription ? { aiDescription: folder.aiDescription } : {}),
        ...(folder.keyPrefix ? { keyPrefix: folder.keyPrefix } : {}),
        ...(folder.keyFloor ? { keyFloor: folder.keyFloor } : {}),
        ...(folder.keyInherit === false ? { keyInherit: false } : {}),
      });
      for (const child of ordered(snapshot.folders.filter((each) => each.parentId === id))) {
        addFolder(child.id, id);
      }
      for (const note of ordered(
        snapshot.notes.filter((each) => each.folderId === id && live.has(each.id)),
      )) {
        addNote(note.id, id);
      }
    };
    const seen = new Set<string>();
    for (const id of items.folders ?? []) {
      if (seen.has(id) || inside(byId.get(id)!.parentId)) continue;
      seen.add(id);
      addFolder(id, null);
    }
    for (const id of items.notes ?? []) {
      if (seen.has(id) || inside(live.get(id)!.folderId)) continue;
      seen.add(id);
      addNote(id, null);
    }
    const files: Record<string, Uint8Array> = {};
    let missingFiles = 0;
    for (const note of notes) {
      for (const path of noteAttachmentPaths(note.state)) {
        if (Object.hasOwn(files, path)) continue;
        const bytes = await this.file(path);
        if (bytes) files[path] = bytes;
        else missingFiles++;
      }
    }
    const properties = readPropertySchema(this.workspace);
    return { folders, notes, properties, files, missingFiles };
  }

  /**
   * Takes a bundle in, into `folderId` here (null: the top level), each item at the end, in
   * order: folders first, parents before children, then the files, then each note under a new
   * id, links between them pointed at the copies. `tags` false leaves the notes' frontmatter
   * tags behind (A1353: Copy Tags); a move always keeps them. A `fresh` note (an import's) goes
   * in as it is, under its own id; a parent that isn't in the bundle is a folder here. What a
   * folder that crosses holds keeps its order there, and the notes' properties their types.
   */
  async take(
    bundle: TransferBundle,
    folderId: string | null,
    options: {
      readonly tags?: boolean;
      /**
       * The originals go to Trash after: the notes keep when they were made and their keys (but one
       * a note here has already), the folders their key counters.
       */
      readonly moved?: boolean;
    } = {},
  ): Promise<TakenBundle> {
    this.ops.requireFolder(folderId);
    const placed = new Map<string | null, string | null>([[null, folderId]]);
    const place = (parent: string | null): string | null => {
      if (placed.has(parent)) return placed.get(parent)!;
      // A folder already here (a second import's): there, unless it has gone since.
      return parent !== null && this.notes.folder(parent) ? parent : folderId;
    };
    const folders: Record<string, string> = {};
    for (const folder of bundle.folders) {
      const id = this.ops.createFolder({ name: folder.name, parentId: place(folder.parent) });
      carryFolder(this.workspace, id, folder, { moved: options.moved === true });
      if (folder.position && isOrderKey(folder.position) && placed.has(folder.parent)) {
        moveFolder(this.workspace, id, place(folder.parent), folder.position);
      }
      placed.set(folder.id, id);
      folders[folder.id] = id;
    }
    let missingFiles = bundle.missingFiles;
    for (const [path, bytes] of Object.entries(bundle.files)) {
      const ext = path.slice(path.lastIndexOf('.') + 1);
      const kept = await this.ops.keepAttachment(bytes, ext).catch(() => null);
      if (kept?.path !== path) missingFiles++;
    }
    const links = new Map(
      bundle.notes.filter((note) => !note.fresh).map((note) => [note.id, this.newId()]),
    );
    const keys = new Set(
      options.moved ? this.notes.all({ bases: true, items: true }).map((note) => note.key) : [],
    );
    const notes: Record<string, string> = {};
    const crossed: CrossedNote[] = [];
    for (const note of bundle.notes) {
      if (note.fresh) {
        this.ops.engine.replica.adopt(note.id, note.state);
        crossed.push(crossedNote({ ...this.notes.info(note.id, null), update: note.state }));
        registerNote(this.workspace, { id: note.id, folderId: place(note.parent) });
        notes[note.id] = note.id;
        continue;
      }
      const copyId = links.get(note.id)!;
      const record = copyNote(note.state, {
        id: copyId,
        title: note.title,
        now: new Date(this.clock()),
        links,
        tags: options.tags !== false,
        ...(options.moved ? { moved: { keepKey: (key: string) => !keys.has(key) } } : {}),
      });
      this.ops.engine.replica.adopt(copyId, record.update);
      crossed.push(crossedNote(record));
      const kept = note.parent !== null && placed.has(note.parent) ? note.position : undefined;
      registerNote(this.workspace, {
        id: copyId,
        folderId: place(note.parent),
        ...(kept && isOrderKey(kept) ? { position: kept } : {}),
      });
      if (record.key) {
        keys.add(record.key);
        raiseKeyFloors(this.workspace, record.key);
      }
      notes[note.id] = copyId;
    }
    carryPropertyTypes(this.workspace, bundle.properties ?? {}, crossed, this.notes.live());
    return { notes, folders, missingFiles };
  }

  /**
   * After a move: the originals to Trash, each note copied, then each folder named (its notes
   * gone, so none moves up), where they can be restored.
   */
  remove(items: TransferItems): { notes: string[]; folders: string[] } {
    const notes: string[] = [];
    for (const id of items.notes ?? []) {
      if (!this.notes.heldIds().includes(id)) continue;
      this.ops.trash(id);
      notes.push(id);
    }
    const folders: string[] = [];
    for (const id of items.folders ?? []) {
      if (!this.notes.folder(id)) continue;
      this.ops.deleteFolder(id);
      folders.push(id);
    }
    return { notes, folders };
  }

  /**
   * Brings an Obsidian vault in (PEN-208): a folder named after it at the top, holding its
   * folders, notes, pictures, files and bases (PEN-273), and its property types. A second run on the same vault adds only the notes not
   * imported before (in Trash or not), in the folders made before.
   */
  async importObsidian(
    vault: Vault,
    options: { readonly progress?: (done: number, total: number) => void } = {},
  ): Promise<{ readonly plan: ObsidianPlan; readonly taken: TakenBundle }> {
    const sources = this.notes.all({ bases: true, items: true }).flatMap((info) => {
      const source = readObsidianSource(this.notes.require(info.id).doc);
      return source?.vault === vault.name
        ? [{ id: info.id, path: source.path, folder: info.folderId }]
        : [];
    });
    const before = importedBefore(sources, (id) => this.notes.folder(id)?.parentId ?? null);
    const root = before.folders.get('');
    const rootPath = root ? folderPath(readWorkspace(this.workspace).folders, root) : null;
    const plan = await planObsidianImport(vault, {
      newId: this.newId,
      before,
      ...(rootPath ? { rootPath } : {}),
      ...(options.progress ? { progress: options.progress } : {}),
    });
    const bundle = obsidianBundle(plan, { now: new Date(this.clock()) });
    const taken = await this.take(bundle, null);
    // `.obsidian/types.json`: a type for each property the notebook doesn't type yet.
    for (const [name, type] of newPropertyTypes(plan, readPropertySchema(this.workspace))) {
      setPropertySchemaEntry(this.workspace, name, { type });
    }
    return { plan, taken };
  }
}

/** A bundle as JSON (Android's engine pages, PEN-217): each document and file in base64. */
export function bundleToJson(bundle: TransferBundle): Record<string, unknown> {
  return {
    folders: bundle.folders,
    notes: bundle.notes.map((note) => ({ ...note, state: toBase64(note.state) })),
    ...(bundle.properties ? { properties: bundle.properties } : {}),
    files: Object.fromEntries(
      Object.entries(bundle.files).map(([path, bytes]) => [path, toBase64(bytes)]),
    ),
    missingFiles: bundle.missingFiles,
  };
}

const text = (value: unknown, what: string): string => {
  if (typeof value !== 'string')
    throw new LocalError(400, 'invalid_request', `Not a bundle: ${what}`);
  return value;
};
const nullableText = (value: unknown, what: string): string | null =>
  value === null || value === undefined ? null : text(value, what);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const positionOf = (raw: Record<string, unknown>): { position?: string } =>
  typeof raw['position'] === 'string' ? { position: raw['position'] } : {};
const SORT_MODES: readonly SortMode[] = ['manual', 'alpha', 'modified'];

/** A bundle read back from `bundleToJson`'s JSON; refused when it is not one. */
export function bundleFromJson(value: unknown): TransferBundle {
  const raw = record(value);
  return {
    folders: list(raw['folders']).map((each) => {
      const folder = record(each);
      const sortMode = folder['sortMode'];
      return {
        id: text(folder['id'], 'folder id'),
        name: text(folder['name'], 'folder name'),
        parent: nullableText(folder['parent'], 'folder parent'),
        sortMode: SORT_MODES.includes(sortMode as SortMode) ? (sortMode as SortMode) : 'manual',
        ...positionOf(folder),
        ...(folder['together'] === true ? { together: true as const } : {}),
        ...aiOf(folder['aiDescription']),
        ...keyAttrsOf(folder['keyPrefix'], folder['keyFloor'], folder['keyInherit']),
      };
    }),
    notes: list(raw['notes']).map((each) => {
      const note = record(each);
      return {
        id: text(note['id'], 'note id'),
        title: typeof note['title'] === 'string' ? note['title'] : '',
        parent: nullableText(note['parent'], 'note parent'),
        state: fromBase64(text(note['state'], 'note state')),
        ...positionOf(note),
        ...(note['fresh'] === true ? { fresh: true } : {}),
      };
    }),
    properties: Object.fromEntries(
      Object.entries(record(raw['properties'])).flatMap(([name, each]) => {
        const entry = readSchemaEntry(each);
        return entry ? [[name, entry] as const] : [];
      }),
    ),
    files: Object.fromEntries(
      Object.entries(record(raw['files'])).map(([path, bytes]) => [
        path,
        fromBase64(text(bytes, 'file')),
      ]),
    ),
    missingFiles: typeof raw['missingFiles'] === 'number' ? raw['missingFiles'] : 0,
  };
}
