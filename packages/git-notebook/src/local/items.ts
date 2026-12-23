/**
 * Plugin items and structured CRDT page data for `LocalNotebook` (PEN-296, PEN-335, PEN-342).
 */
import { ulid } from '@penmoss/core/ids';
import { folderPath } from '@penmoss/core/workspace';
import { createNoteThread, markWaiting, type CommentTarget } from '@penmoss/model/comments';
import {
  checkItemPlace,
  deleteItemFile,
  isItem,
  isPluginKind,
  ItemFileError,
  itemExt,
  readItemFiles,
  readItemText,
  renameItemFile,
  validItemExt,
  validItemPath,
  writeItemText,
} from '@penmoss/model/item';
import { setTitle } from '@penmoss/model/note';
import {
  applyPageDataBatch,
  clearPageData,
  collectionToCsv,
  hasPageData,
  importPageDataJson,
  PAGE_DATA_FILE,
  PageDataError,
  pageDataStats,
  readPageData,
  serializePageData,
  type PageDataSnapshot,
  type PageDataStats,
} from '@penmoss/model/page-data';
import { readWorkspace } from '@penmoss/model/workspace';
import * as Y from '@y/y';
import type { NotebookOps } from '../ops';
import { LocalError, type NoteCatalog } from './catalog';

/** The longest description a new item takes (New Page…'s Describe It). */
const MAX_DESCRIBE = 4000;

/** A path an item's file may have, or `bad_path`. */
function checkPath(path: string): void {
  if (!validItemPath(path)) {
    throw new LocalError(
      400,
      'bad_path',
      `“${String(path)}” can't name a file here: use a relative path such as js/app.js, with no part starting with a dot`,
    );
  }
}

function itemWrite(change: () => void): void {
  try {
    change();
  } catch (error) {
    if (error instanceof PageDataError) {
      throw new LocalError(400, 'invalid_request', error.message);
    }
    if (!(error instanceof ItemFileError)) throw error;
    const status = error.code === 'not_found' ? 404 : error.code === 'exists' ? 409 : 400;
    const code =
      error.code === 'not_found'
        ? 'file_not_found'
        : error.code === 'exists'
          ? 'file_exists'
          : error.code;
    throw new LocalError(status, code, error.message.replace(/\.$/, ''));
  }
}

/** A page's data as its file (`penmoss-data.json`), else the text file at `path`; null: none. */
function fileText(doc: Y.Doc, path: string): string | null {
  return (path === PAGE_DATA_FILE ? serializePageData(doc) : null) ?? readItemText(doc, path);
}

/**
 * Makes the file at `path` hold `text`. A page's data is kept record by record, not as a file, so
 * its file's text is read into it: written beside it, it would never be seen.
 */
function writeFileText(doc: Y.Doc, path: string, text: string): void {
  if (path === PAGE_DATA_FILE) {
    if (!importPageDataJson(doc, text)) {
      throw new LocalError(400, 'invalid_request', `${PAGE_DATA_FILE} must be JSON`);
    }
    return;
  }
  checkItemPlace(doc, path);
  writeItemText(doc, path, text);
}

/** Removes the file at `path`, or a page's data by its file's name; false when there is none. */
function deleteFile(doc: Y.Doc, path: string): boolean {
  if (path === PAGE_DATA_FILE && hasPageData(doc)) {
    clearPageData(doc);
    return true;
  }
  return deleteItemFile(doc, path);
}

export class LocalItems {
  constructor(
    private readonly notes: NoteCatalog,
    private readonly ops: NotebookOps,
    private readonly clock: () => number,
  ) {}

  private get engine() {
    return this.ops.engine;
  }

  /** A plugin's kind when the id names one of its items (PEN-335), else null. */
  itemKind(id: string): string | null {
    try {
      const { doc, info } = this.notes.require(id);
      return isPluginKind(info.kind) && isItem(doc) ? info.kind : null;
    } catch {
      return null;
    }
  }

  /**
   * A plugin's item (PEN-296): `kind` (`app.penmoss.pages/page`), the extension it renders with
   * and its first text files, in `folderId` (null: the top level). Returns its id.
   */
  createItem(input: {
    readonly folderId: string | null;
    readonly kind: string;
    readonly ext: string;
    readonly title?: string;
    readonly files?: Readonly<Record<string, string>>;
    /**
     * What it should be, in the person's words (New Page…'s Describe It, A1874): a thread on the
     * item as a whole by this device, sent to `target`'s agent session when there is one.
     */
    readonly describe?: { readonly body: string; readonly target?: CommentTarget };
  }): string {
    const folderId = input.folderId;
    if (
      folderId !== null &&
      folderPath(readWorkspace(this.ops.workspace).folders, folderId) === null
    ) {
      throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    if (!isPluginKind(input.kind)) {
      throw new LocalError(400, 'invalid_request', `“${input.kind}” is no plugin kind`);
    }
    if (!validItemExt(input.ext)) {
      throw new LocalError(
        400,
        'invalid_request',
        `“${String(input.ext)}” can't name an item's directory`,
      );
    }
    const title = input.title?.replace(/[\r\n]+/g, ' ').trim() ?? '';
    const kind = input.kind;
    try {
      const id = this.ops.createNote({
        title,
        folderId,
        kind,
        item: { ext: input.ext, files: input.files ?? {} },
      });
      const describe = input.describe;
      const doc = describe?.body.trim() ? this.ops.note(id) : undefined;
      if (describe && doc) {
        const threadId = ulid();
        const at = this.clock();
        createNoteThread(doc, {
          id: threadId,
          author: { id: 'device:this-device', kind: 'device', label: 'You' },
          at,
          comment: { id: ulid(), body: describe.body.trim().slice(0, MAX_DESCRIBE) },
          ...(describe.target ? { target: describe.target } : {}),
        });
        if (describe.target) markWaiting(doc, threadId, describe.target.session, at);
      }
      return id;
    } catch (error) {
      if (error instanceof ItemFileError) {
        throw new LocalError(400, 'invalid_request', error.message);
      }
      throw error;
    }
  }

  /**
   * A plugin's item of `kind` (PEN-296 T5): `not_found`, `wrong_kind` when the id names a note,
   * a base or another kind's item, and `in_trash` when it must be written and is in Trash.
   */
  private itemOf(id: string, kind: string, write: boolean) {
    const found = write ? this.notes.writable(id) : this.notes.require(id);
    if (found.info.kind !== kind || !isItem(found.doc)) {
      const what =
        found.info.kind === 'note'
          ? 'a note'
          : found.info.kind === 'base'
            ? 'a base'
            : 'another kind of item';
      throw new LocalError(
        422,
        'wrong_kind',
        `That is ${what}, not this kind's: ${found.info.kind}`,
      );
    }
    return found;
  }

  /**
   * A plugin item's title, folder and files (PEN-296 T5): text files with their text, and its
   * baseVersion, which a write may pass to go ahead only while its files are as read (PEN-335).
   */
  readItem(id: string, kind: string) {
    const { doc, info } = this.itemOf(id, kind, false);
    const serializedData = serializePageData(doc);
    const files = readItemFiles(doc).filter(
      (file) => !(serializedData !== null && file.path === PAGE_DATA_FILE),
    );
    if (serializedData !== null) {
      files.push({ path: PAGE_DATA_FILE, kind: 'text', text: serializedData });
      files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    }
    return {
      id,
      title: info.title,
      kind: info.kind,
      ext: itemExt(doc),
      folderId: info.folderId,
      inTrash: info.deleted,
      updatedAt: info.updatedAt,
      files,
      baseVersion: this.notes.remember(id, doc),
    };
  }

  /** The item's version now, kept as a base a later write may name (PEN-335). */
  itemVersion(id: string, kind: string): number {
    return this.notes.remember(id, this.itemOf(id, kind, false).doc);
  }

  /**
   * A write checked against `baseVersion` (PEN-335, as a note's edit is, A121): it goes ahead
   * while each file it changes is as it was in that version, and otherwise is refused with
   * `conflict`, naming the files that changed, so the agent reads them again.
   */
  private checkItemBase(
    id: string,
    doc: Y.Doc,
    paths: readonly string[],
    baseVersion: number | null,
  ) {
    if (baseVersion === null || baseVersion === this.engine.replica.rev(id)) return;
    const kept = this.notes.base(id, baseVersion);
    if (!kept) {
      throw new LocalError(
        409,
        'base_unknown',
        `Version ${baseVersion} is not in this item's history; read it again`,
      );
    }
    const base = new Y.Doc();
    try {
      Y.applyUpdate(base, kept);
      const state = (of: Y.Doc) =>
        new Map([
          ...readItemFiles(of).map((file) => [file.path, JSON.stringify(file)] as const),
          [PAGE_DATA_FILE, serializePageData(of)] as const,
        ]);
      const then = state(base);
      const now = state(doc);
      const changed = paths.filter((path) => then.get(path) !== now.get(path));
      if (changed.length > 0) {
        throw new LocalError(
          409,
          'conflict',
          `${changed.join(', ')} changed since version ${baseVersion}: read ${changed.length === 1 ? 'it' : 'them'} again and redo the change`,
          { changed },
        );
      }
    } finally {
      base.destroy();
    }
  }

  /** One text file of an item, or `file_not_found`. */
  readItemFile(id: string, kind: string, path: string): string {
    const { doc } = this.itemOf(id, kind, false);
    const text = fileText(doc, path);
    if (text === null) {
      throw new LocalError(404, 'file_not_found', `The item has no text file “${path}”`);
    }
    return text;
  }

  /** Structured CRDT page-data snapshot and stats (PEN-342 T6). */
  readItemData(
    id: string,
    kind: string,
  ): {
    readonly id: string;
    readonly title: string;
    readonly updatedAt: number;
    readonly baseVersion: number;
    readonly snapshot: PageDataSnapshot;
    readonly stats: PageDataStats;
  } {
    const { doc, info } = this.itemOf(id, kind, false);
    return {
      id,
      title: info.title,
      updatedAt: info.updatedAt,
      baseVersion: this.notes.remember(id, doc),
      snapshot: readPageData(doc),
      stats: pageDataStats(doc),
    };
  }

  /** Atomic CRDT page-data mutation (PEN-342 T6). */
  writeItemData(
    id: string,
    kind: string,
    mutation: Parameters<typeof applyPageDataBatch>[1],
    baseVersion: number | null = null,
  ): {
    readonly addedIds: readonly string[];
    readonly stats: PageDataStats;
    readonly baseVersion: number;
  } {
    const { doc } = this.itemOf(id, kind, true);
    if (baseVersion !== null && baseVersion !== this.engine.replica.rev(id)) {
      const kept = this.notes.base(id, baseVersion);
      if (!kept) {
        throw new LocalError(
          409,
          'base_unknown',
          `Version ${baseVersion} is not in this item's history; read it again`,
        );
      }
      const base = new Y.Doc();
      try {
        Y.applyUpdate(base, kept);
        if (serializePageData(base) !== serializePageData(doc)) {
          throw new LocalError(
            409,
            'conflict',
            `Page data changed since version ${baseVersion}: read it again and redo the change`,
            { changed: [PAGE_DATA_FILE] },
          );
        }
      } finally {
        base.destroy();
      }
    }
    try {
      const result = applyPageDataBatch(doc, mutation);
      return {
        addedIds: result.addedIds,
        stats: pageDataStats(doc),
        baseVersion: this.notes.remember(id, doc),
      };
    } catch (error) {
      if (error instanceof PageDataError) {
        throw new LocalError(
          error.code === 'not_found' ? 404 : 400,
          error.code === 'not_found' ? 'not_found' : 'invalid_request',
          error.message,
        );
      }
      throw error;
    }
  }

  /** CSV export of one CRDT collection (for CLI `--csv`). */
  exportItemCollectionCsv(id: string, kind: string, collection: string): string {
    const { snapshot } = this.readItemData(id, kind);
    return collectionToCsv(snapshot.collections[collection] ?? []);
  }

  /** Makes an item's file hold `text` (creating it), with the smallest edit. */
  writeItemFile(
    id: string,
    kind: string,
    path: string,
    text: string,
    baseVersion: number | null = null,
  ): 'created' | 'changed' | 'same' {
    const { doc } = this.itemOf(id, kind, true);
    const before = fileText(doc, path);
    checkPath(path);
    this.checkItemBase(id, doc, [path], baseVersion);
    itemWrite(() => writeFileText(doc, path, text));
    return before === null ? 'created' : before === text ? 'same' : 'changed';
  }

  /**
   * Writes several files of an item at once (PEN-335), text or null to remove one: all of them
   * or, when any path or the version check refuses, none.
   */
  writeItemFiles(
    id: string,
    kind: string,
    files: Readonly<Record<string, string | null>>,
    baseVersion: number | null = null,
  ): { created: string[]; changed: string[]; removed: string[]; same: string[] } {
    const { doc } = this.itemOf(id, kind, true);
    const paths = Object.keys(files);
    if (paths.length === 0) throw new LocalError(400, 'invalid_request', 'files names no file');
    for (const path of paths) checkPath(path);
    const have = new Set(readItemFiles(doc).map((file) => file.path));
    if (hasPageData(doc)) have.add(PAGE_DATA_FILE);
    const gone = paths.filter((path) => files[path] === null && !have.has(path));
    if (gone.length > 0) {
      throw new LocalError(
        404,
        'file_not_found',
        `The item has no file ${gone.join(', ')} to remove`,
      );
    }
    this.checkItemBase(id, doc, paths, baseVersion);
    // What goes, first: its room is there for what comes.
    const removed = paths.filter((path) => files[path] === null);
    const written = paths.filter((path) => files[path] !== null);
    const apply = (target: Y.Doc) => {
      const out = { created: [] as string[], changed: [] as string[], same: [] as string[] };
      for (const path of removed) deleteFile(target, path);
      for (const path of written) {
        const text = files[path]!;
        const before = fileText(target, path);
        writeFileText(target, path, text);
        (before === null ? out.created : before === text ? out.same : out.changed).push(path);
      }
      return { ...out, removed };
    };
    // On a copy first: a file refused partway would leave the ones before it written.
    const trial = new Y.Doc();
    try {
      Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc));
      itemWrite(() => void apply(trial));
    } finally {
      trial.destroy();
    }
    return doc.transact(() => apply(doc));
  }

  /** Replaces `find`, which must occur once (or every occurrence with `all`), in a text file. */
  editItemFile(
    id: string,
    kind: string,
    path: string,
    edit: { find: string; replace: string; all?: boolean },
    baseVersion: number | null = null,
  ): number {
    const { doc } = this.itemOf(id, kind, true);
    const text = fileText(doc, path);
    if (text === null) {
      throw new LocalError(404, 'file_not_found', `The item has no text file “${path}”`);
    }
    this.checkItemBase(id, doc, [path], baseVersion);
    if (!edit.find) throw new LocalError(400, 'invalid_request', 'find must not be empty');
    const count = text.split(edit.find).length - 1;
    if (count === 0) throw new LocalError(422, 'text_not_found', `“${path}” has no such text`);
    if (count > 1 && !edit.all) {
      throw new LocalError(422, 'text_ambiguous', `The text occurs ${count} times in “${path}”`);
    }
    const next = edit.all
      ? text.split(edit.find).join(edit.replace)
      : text.replace(edit.find, () => edit.replace);
    itemWrite(() => writeFileText(doc, path, next));
    return edit.all ? count : 1;
  }

  /** Removes an item's file, or `file_not_found`. */
  deleteItemFile(id: string, kind: string, path: string, baseVersion: number | null = null): void {
    const { doc } = this.itemOf(id, kind, true);
    this.checkItemBase(id, doc, [path], baseVersion);
    if (!deleteFile(doc, path)) {
      throw new LocalError(404, 'file_not_found', `The item has no file “${path}”`);
    }
  }

  /** Moves an item's file to another path. */
  renameItemFile(
    id: string,
    kind: string,
    from: string,
    to: string,
    baseVersion: number | null = null,
  ): void {
    const { doc } = this.itemOf(id, kind, true);
    this.checkItemBase(id, doc, [from, to], baseVersion);
    itemWrite(() => {
      if (to === PAGE_DATA_FILE && hasPageData(doc)) {
        throw new ItemFileError(`There is a file “${to}” already.`, 'exists');
      }
      checkItemPlace(doc, to, from);
      renameItemFile(doc, from, to);
    });
  }

  /** Renames a plugin's item (PEN-296): a note's title is its editor's, an item's is this. */
  renameItem(id: string, title: string): void {
    const doc = this.ops.requireNote(id);
    if (!isItem(doc)) throw new LocalError(422, 'not_item', 'That is no plugin item');
    const clean = title.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) throw new LocalError(400, 'invalid_request', 'A name needs at least one character');
    setTitle(doc, clean);
  }
}
