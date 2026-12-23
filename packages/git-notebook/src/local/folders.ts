/**
 * A git notebook's folders on this device: listing one in the app's order, and creating,
 * renaming, moving, sorting and deleting them, with the preconditions agents pass.
 */
import { isPluginKind } from '@penmoss/model/plugin-kind';
import { isUlid } from '@penmoss/core/ids';
import {
  compareFolders,
  compareNotes,
  folderPaths,
  folderSubtree,
  type FolderRecord,
  type SortMode,
} from '@penmoss/core/workspace';
import { readFolderTrash, readWorkspace, setSortMode } from '@penmoss/model/workspace';
import { LocalError, type NoteCatalog } from './catalog';
import { respaceSiblings, siblingPlace } from './sibling-place';

/** The most notes one folder listing returns. */
const MAX_LISTED = 200;

/** A folder as the notes API answers it. */
export type LocalFolder = {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly sortMode: SortMode;
  readonly keyPrefix?: string;
  readonly keyFloor?: number;
  readonly keyInherit?: boolean;
};

/** A change to a folder (`PATCH /api/folders/:id`), with its `expected…` preconditions. */
export interface FolderPatch {
  readonly name?: string;
  readonly expectedName?: string;
  readonly parentId?: string | null;
  readonly changeParent?: boolean;
  readonly expectedParentId?: string | null;
  readonly expectParent?: boolean;
  readonly sortMode?: SortMode;
  readonly place?: { readonly before?: string; readonly after?: string };
}

const folderReply = (folder: FolderRecord): LocalFolder => ({
  id: folder.id,
  name: folder.name,
  parentId: folder.parentId,
  sortMode: folder.sortMode,
  ...(folder.keyPrefix ? { keyPrefix: folder.keyPrefix } : {}),
  ...(folder.keyFloor ? { keyFloor: folder.keyFloor } : {}),
  ...(folder.keyInherit === false ? { keyInherit: false } : {}),
});

/** A name one folder can have: not blank, and without `/`. */
function checkName(name: string): void {
  if (!name) throw new LocalError(400, 'invalid_request', 'name must not be blank');
  if (name.includes('/')) {
    throw new LocalError(400, 'invalid_request', 'A folder name cannot contain /: name one folder');
  }
}

export class LocalFolders {
  constructor(
    private readonly notes: NoteCatalog,
    private readonly clock: () => number = Date.now,
  ) {}

  private get workspace() {
    return this.notes.workspace;
  }

  listFolder(input: { readonly folderId?: string; readonly path?: string }, limit = MAX_LISTED) {
    const folders = this.notes.folders();
    const pathOf = folderPaths(folders);
    let folder: FolderRecord | null = null;
    if (input.folderId !== undefined) {
      folder = this.notes.folder(input.folderId) ?? null;
      if (!folder) throw new LocalError(404, 'folder_not_found', 'No such folder');
    } else if (input.path !== undefined && input.path.trim() && input.path.trim() !== '/') {
      const wanted = input.path
        .trim()
        .replace(/^\/+|\/+$/g, '')
        .toLowerCase();
      folder = folders.find((each) => (pathOf(each.id) ?? '').toLowerCase() === wanted) ?? null;
      if (!folder)
        throw new LocalError(404, 'folder_not_found', `No folder “${input.path.trim()}”`);
    }
    const parentId = folder?.id ?? null;
    const sortMode: SortMode = folder ? folder.sortMode : this.notes.tree().rootSortMode;
    const children = folders.filter((each) => each.parentId === parentId);
    // A folder's bases are listed with its notes, named as bases (PEN-27).
    const notes = this.notes
      .live({ bases: true, items: true })
      .filter((note) => note.folderId === parentId);
    const positions = new Map(this.notes.tree().notes.map((note) => [note.id, note.position]));
    children.sort(compareFolders(sortMode));
    const byMode = compareNotes(sortMode);
    const placed = notes.map((note) => ({
      id: note.id,
      title: note.title,
      updatedAt: note.updatedAt,
      position: positions.get(note.id) ?? 'a0',
      note,
    }));
    notes.splice(0, notes.length, ...placed.sort(byMode).map((each) => each.note));
    const shown = limit > 0 ? notes.slice(0, limit) : [];
    return {
      folder: folder
        ? {
            id: folder.id,
            name: folder.name,
            path: pathOf(folder.id) ?? folder.name,
            ...(folder.keyPrefix ? { keyPrefix: folder.keyPrefix } : {}),
            ...(folder.keyFloor ? { keyFloor: folder.keyFloor } : {}),
            ...(folder.keyInherit === false ? { keyInherit: false } : {}),
          }
        : null,
      folders: children.map((each) => ({
        id: each.id,
        name: each.name,
        path: pathOf(each.id) ?? each.name,
        ...(each.keyPrefix ? { keyPrefix: each.keyPrefix } : {}),
        ...(each.keyFloor ? { keyFloor: each.keyFloor } : {}),
        ...(each.keyInherit === false ? { keyInherit: false } : {}),
      })),
      notes: shown.map((note) => ({
        id: note.id,
        title: note.title,
        ...(note.key ? { key: note.key } : {}),
        ...(note.agentDescription ? { description: note.agentDescription } : {}),
        ...(note.kind === 'base' || isPluginKind(note.kind) ? { kind: note.kind } : {}),
        updatedAt: note.updatedAt,
      })),
      ...(notes.length > shown.length && limit > 0 ? { truncated: true } : {}),
    };
  }

  createFolder(input: {
    readonly id: string;
    readonly name: string;
    readonly parentId: string | null;
    readonly reuseName?: boolean;
  }): { status: 200 | 201; folder: LocalFolder } {
    const name = input.name.trim();
    checkName(name);
    if (!isUlid(input.id)) throw new LocalError(400, 'invalid_request', 'Invalid folder id');
    const existing = this.notes.folder(input.id);
    if (existing) return { status: 200, folder: folderReply(existing) };
    if (input.parentId !== null && !this.notes.folder(input.parentId)) {
      throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    if (input.reuseName) {
      const same = this.notes
        .folders()
        .find(
          (each) =>
            each.parentId === input.parentId && each.name.toLowerCase() === name.toLowerCase(),
        );
      if (same) return { status: 200, folder: folderReply(same) };
    }
    this.notes.ops.createFolder({ id: input.id, name, parentId: input.parentId });
    return { status: 201, folder: folderReply(this.notes.folder(input.id)!) };
  }

  patchFolder(id: string, patch: FolderPatch): LocalFolder {
    const folder = this.notes.folder(id);
    if (!folder) throw new LocalError(404, 'folder_not_found', 'No such folder');
    if (patch.expectedName !== undefined && patch.expectedName !== folder.name) {
      throw new LocalError(409, 'folder_changed', `The folder is now named “${folder.name}”`, {
        name: folder.name,
      });
    }
    // Where the apps show it (`tree`): a folder whose parent is gone is at the top level.
    if (patch.expectParent && (patch.expectedParentId ?? null) !== folder.parentId) {
      throw new LocalError(409, 'folder_moved', 'The folder moved since', {
        parentId: folder.parentId,
      });
    }
    const name = patch.name?.trim();
    if (name !== undefined) checkName(name);
    let parentId = folder.parentId;
    if (patch.changeParent) {
      parentId = patch.parentId ?? null;
      if (parentId !== null && !this.notes.folder(parentId)) {
        throw new LocalError(422, 'folder_not_found', 'No such folder');
      }
      if (parentId !== null && folderSubtree(this.notes.folders(), id).has(parentId)) {
        throw new LocalError(
          409,
          'folder_cycle',
          'A folder cannot move into itself or one of its subfolders',
        );
      }
    }
    const beside =
      patch.place?.before !== undefined || patch.place?.after !== undefined
        ? patch.place
        : undefined;
    const place = siblingPlace(this.notes.tree(), 'folder', id, parentId, beside);
    if (!place) throw new LocalError(422, 'folder_not_found', 'The sibling folder is not there');
    if (name !== undefined && name !== folder.name) this.notes.ops.renameFolder(id, name);
    if (beside || parentId !== folder.parentId) {
      this.workspace.transact(() => {
        this.notes.ops.moveFolder(id, parentId, place.position);
        respaceSiblings(this.workspace, parentId, place);
      });
    }
    if (patch.sortMode !== undefined) setSortMode(this.workspace, id, patch.sortMode);
    return folderReply(this.notes.folder(id)!);
  }

  patchRoot(sortMode: SortMode) {
    setSortMode(this.workspace, null, sortMode);
    return { sortMode: readWorkspace(this.workspace).rootSortMode };
  }

  /** Merge Them (PEN-311 item 10): `sourceId`'s notes and folders into `targetId`, then it goes. */
  mergeFolder(sourceId: string, targetId: string) {
    return { merged: this.notes.ops.mergeFolder(sourceId, targetId) };
  }

  /** `trashNotes`: Move to Trash's notes, which go to Trash with it (PEN-311 item 5). */
  deleteFolder(id: string, trashNotes: readonly string[] = []) {
    if (!this.notes.folder(id)) return { id, deleted: false, inTrash: false };
    this.notes.ops.deleteFolder(id, trashNotes);
    return { id, deleted: true, inTrash: true };
  }

  /** Folders currently in Trash (PEN-311 item 5). */
  folderTrash() {
    return readFolderTrash(this.workspace, this.clock()).map((folder) => ({
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId,
      deletedAt: folder.deletedAt,
      ...(folder.deletedBy ? { deletedBy: folder.deletedBy } : {}),
      folders: folder.folders,
      notes: folder.notes,
    }));
  }

  /** Restores a trashed folder and its still-trashed notes. */
  restoreFolder(id: string) {
    const done = this.notes.ops.restoreFolder(id);
    return {
      id,
      restored: done.restored,
      parentGone: done.parentGone,
      notes: done.notes,
      skipped: done.skipped,
      parentId: done.parentId ?? null,
    };
  }
}
