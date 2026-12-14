/**
 * Local changes to a git notebook (T50 G1/G2): what the CLI, the local MCP and the tests do to the
 * docs. Each change lands in the replica at once (and is saved by the caller); the next sync
 * carries it. The rules are the apps': the same WorkspaceDoc and note helpers, ids from
 * `@penmoss/core`, and the notebook's own settings (A827: the `notebook/` keys).
 */
import { emptyBase, type BaseDefinition } from '@penmoss/core/bases';
import { writeBase } from '@penmoss/model/base';
import { parseMarkdown } from '@penmoss/core';
import { ulid } from '@penmoss/core/ids';
import { isSha256, MAX_ATTACHMENT_BYTES, sha256Hex } from '@penmoss/core/attachments';
import {
  DEFAULT_DAILY_TEMPLATE,
  DEFAULT_TIME_ZONE,
  DEFAULT_WEEKLY_TEMPLATE,
  isoWeek,
  isTimeZone,
  parsePlainDate,
  periodicSalt,
  todayIn,
  type PeriodKind,
} from '@penmoss/core/periodic';
import {
  effectiveFolderKeyConfig,
  keyPrefixProblem,
  nextKeyForPrefix,
  normaliseKeyPrefix,
  noteKeyProblem,
  parseNoteKey,
  parseTitleKeyPrefix,
} from '@penmoss/core/keys';
import { keyBetween } from '@penmoss/core/workspace';
import { periodicNote } from '@penmoss/model/periodic';
import {
  initNote,
  isDeleted,
  readKey,
  readTitle,
  setDeleted,
  setKey,
  setTitle,
  type NoteKind,
} from '@penmoss/model/note';
import { setItemExt, validItemExt, writeItemAttachment, writeItemText } from '@penmoss/model/item';
import { isPluginKind } from '@penmoss/model/plugin-kind';
import { NOTE_ROOT } from '@penmoss/model/replica';
import {
  createFolder,
  deleteFolder,
  fileJournalNote,
  moveFolder,
  moveNote,
  NOTEBOOK_MAP,
  raiseFolderKeyFloor,
  readSettings,
  readWorkspace,
  registerNote,
  removeEmptyFolder,
  renameFolder,
  restoreFolder,
  setFolderKeys as setWorkspaceFolderKeys,
  setSetting,
} from '@penmoss/model/workspace';
import { docToDelta } from '@y/prosemirror';
import * as Y from '@y/y';
import type { GitNotebookEngine } from './engine';
import { notebookSalt } from './layout';
import { isPurged, markPurged } from './purge';
import { formatBytes } from '@penmoss/core/words';

export class NotebookOpError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 422,
  ) {
    super(message);
    this.name = 'NotebookOpError';
  }
}

/** ISO 8601 with the offset of `timeZone` at `at` (frontmatter `created`, A209). */
function isoInZone(at: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  const local = `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
  const asUtc = Date.parse(`${local}Z`);
  const offset = Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60_000);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

export class NotebookOps {
  constructor(
    readonly engine: GitNotebookEngine,
    private readonly clock: () => number = Date.now,
    private readonly newId: () => string = ulid,
  ) {}

  get workspace(): Y.Doc {
    return this.engine.replica.workspace;
  }

  /**
   * The salt of its derived ids (A820): the notebook's id, or `notebook.json`'s own (`''` for the
   * notebook imported from the personal workspace, A1021).
   */
  get salt(): string {
    const info = this.engine.info;
    if (!info)
      throw new NotebookOpError('no_notebook', 'The notebook has not been opened yet', 409);
    return notebookSalt(info);
  }

  /** The notebook's settings (A827): `timeZone`, `template.daily`, `template.weekly`, `sort`… */
  settings(): Record<string, unknown> {
    return readSettings(this.workspace, NOTEBOOK_MAP);
  }

  timeZone(): string {
    const zone = this.settings()['timeZone'];
    return typeof zone === 'string' && isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
  }

  setSetting(key: string, value: unknown): void {
    setSetting(this.workspace, NOTEBOOK_MAP, key, value);
  }

  note(id: string): Y.Doc | undefined {
    return this.engine.replica.note(id);
  }

  /** A note that exists, is registered, and is not purged. */
  requireNote(id: string): Y.Doc {
    const doc = this.note(id);
    if (!doc || !readWorkspace(this.workspace).notes.some((note) => note.id === id)) {
      throw new NotebookOpError('not_found', 'No such note', 404);
    }
    return doc;
  }

  requireFolder(id: string | null): void {
    if (id === null) return;
    if (!readWorkspace(this.workspace).folders.some((folder) => folder.id === id)) {
      throw new NotebookOpError('folder_not_found', 'No such folder', 422);
    }
  }

  /** A new note with a title and a body (a core-schema document, or markdown). */
  createNote(input: {
    readonly id?: string;
    readonly title: string;
    /** Explicit note key (`PEN-342`), `null` to skip auto-assignment, or omit to auto-assign in keyed folders. */
    readonly key?: string | null;
    readonly folderId?: string | null;
    readonly body?: Parameters<typeof docToDelta>[0] | null;
    readonly markdown?: string;
    readonly kind?: NoteKind;
    /** A base's definition (kind `base`); without one, a base with one Table (PEN-27). */
    readonly base?: BaseDefinition;
    /**
     * A plugin item's directory extension and first files (PEN-296), for a plugin kind: text
     * by path, or `{ attachment }` for a binary file already stored.
     */
    readonly item?: {
      readonly ext: string;
      readonly files?: Readonly<Record<string, string | { readonly attachment: string }>>;
    };
  }): string {
    if (isPluginKind(input.kind) !== !!input.item) {
      throw new NotebookOpError(
        'invalid_request',
        input.item ? 'Only a plugin kind has files' : 'A plugin item needs its extension',
        400,
      );
    }
    if (input.item && !validItemExt(input.item.ext)) {
      throw new NotebookOpError(
        'invalid_request',
        `“${String(input.item.ext)}” can't name an item`,
        400,
      );
    }
    const id = input.id ?? this.newId();
    const folderId = input.folderId ?? null;
    this.requireFolder(folderId);
    if (this.note(id)) throw new NotebookOpError('conflict', 'A note with this id exists', 409);
    if (isPurged(this.workspace, id)) {
      throw new NotebookOpError('gone', 'That note was deleted for good', 409);
    }
    let assignedKey: string | undefined;
    let floorRaise: { readonly folderId: string; readonly floor: number } | null = null;
    if (typeof input.key === 'string') {
      const parsed = parseNoteKey(input.key);
      if (!parsed) {
        throw new NotebookOpError(
          'invalid_request',
          noteKeyProblem(input.key) ?? 'Invalid note key',
          400,
        );
      }
      assignedKey = parsed.key;
      const counter = this.folderKeyCounter(folderId);
      if (counter && counter.config.prefix === parsed.prefix) {
        floorRaise = { folderId: counter.folderId, floor: parsed.number };
      }
    } else if (input.key === undefined && (input.kind === undefined || input.kind === 'note')) {
      const allocated = this.allocateKeyForFolder(folderId);
      if (allocated) {
        assignedKey = allocated.key;
        if (allocated.counterFolderId !== null) {
          floorRaise = { folderId: allocated.counterFolderId, floor: allocated.number };
        }
      }
    }
    const doc = this.engine.replica.ensureNote(id);
    doc.transact(() => {
      initNote(
        doc,
        {
          id,
          ...(assignedKey ? { key: assignedKey } : {}),
          created: isoInZone(this.clock(), this.timeZone()),
          kind: input.kind ?? 'note',
        },
        input.title,
      );
      // No body given: none written (an empty note).
      const body =
        input.body ?? (input.markdown === undefined ? null : parseMarkdown(input.markdown).doc);
      if (body) doc.get(NOTE_ROOT).applyDelta(docToDelta(body));
      if (input.kind === 'base') writeBase(doc, input.base ?? emptyBase(this.newId()));
      if (input.item) {
        setItemExt(doc, input.item.ext);
        for (const [path, file] of Object.entries(input.item.files ?? {})) {
          if (typeof file === 'string') writeItemText(doc, path, file);
          else writeItemAttachment(doc, path, file.attachment);
        }
      }
    });
    registerNote(this.workspace, { id, folderId });
    if (floorRaise) raiseFolderKeyFloor(this.workspace, floorRaise.folderId, floorRaise.floor);
    return id;
  }

  /** Effective key counter for `folderId` (walking up ancestors). */
  folderKeyCounter(folderId: string | null) {
    const folders = new Map(
      readWorkspace(this.workspace).folders.map((folder) => [folder.id, folder]),
    );
    return effectiveFolderKeyConfig(folderId, folders);
  }

  /** Computes the next sequential key for `folderId`, or null when unkeyed. */
  allocateKeyForFolder(
    folderId: string | null,
    explicitPrefix?: string,
  ): {
    readonly key: string;
    readonly number: number;
    readonly counterFolderId: string | null;
  } | null {
    const counter = this.folderKeyCounter(folderId);
    const prefix = explicitPrefix
      ? normaliseKeyPrefix(explicitPrefix)
      : (counter?.config.prefix ?? null);
    if (!prefix) return null;
    const floor = counter && counter.config.prefix === prefix ? counter.config.floor : 0;
    const existing: string[] = [];
    for (const noteId of this.engine.replica.noteIds()) {
      if (isPurged(this.workspace, noteId)) continue;
      const summary = this.engine.replica.summary(noteId);
      if (summary?.key) existing.push(summary.key);
    }
    const next = nextKeyForPrefix(prefix, existing, floor);
    return {
      key: next.key,
      number: next.number,
      counterFolderId: counter && counter.config.prefix === prefix ? counter.folderId : null,
    };
  }

  /** Sets, clears, or reassigns a note's sequential key, keeping matching folder floors monotonic. */
  setNoteKey(id: string, key: string | null): string | null {
    const doc = this.requireNote(id);
    if (key === null || key.trim() === '') {
      setKey(doc, null);
      return null;
    }
    const parsed = parseNoteKey(key);
    if (!parsed) {
      throw new NotebookOpError('invalid_request', noteKeyProblem(key) ?? 'Invalid note key', 400);
    }
    setKey(doc, parsed.key);
    for (const folder of readWorkspace(this.workspace).folders) {
      if (folder.keyPrefix === parsed.prefix) {
        raiseFolderKeyFloor(this.workspace, folder.id, parsed.number);
      }
    }
    return parsed.key;
  }

  /** Configures or clears a folder's auto-incrementing key counter. */
  setFolderKeys(
    id: string,
    config: { readonly prefix: string | null; readonly floor?: number; readonly inherit?: boolean },
  ): void {
    this.requireFolder(id);
    if (config.prefix !== null && config.prefix.trim() !== '') {
      const problem = keyPrefixProblem(config.prefix);
      if (problem) throw new NotebookOpError('invalid_request', problem, 400);
    }
    setWorkspaceFolderKeys(this.workspace, id, config);
  }

  /**
   * Scans `folderId` and its subfolders for unkeyed notes whose titles begin with `<PREFIX>-<n>: …`
   * or `<PREFIX>-<n> …`. Returns the preview list; when `apply` is true, sets `meta.key`, trims
   * each note's title, and configures the folder's key prefix & floor.
   */
  migrateFolderKeys(
    folderId: string,
    options: { readonly prefix?: string | null; readonly apply?: boolean } = {},
  ): {
    readonly folderId: string;
    readonly prefix: string | null;
    readonly floor: number;
    readonly nextNumber: number;
    readonly applied: boolean;
    readonly items: ReadonlyArray<{
      readonly id: string;
      readonly key: string;
      readonly oldTitle: string;
      readonly newTitle: string;
    }>;
  } {
    this.requireFolder(folderId);
    const wantedPrefix = options.prefix ? normaliseKeyPrefix(options.prefix) : null;
    if (options.prefix && !wantedPrefix) {
      throw new NotebookOpError(
        'invalid_request',
        keyPrefixProblem(options.prefix) ?? 'Invalid prefix',
        400,
      );
    }
    const snapshot = readWorkspace(this.workspace);
    const inSubtree = new Set<string>([folderId]);
    let added = true;
    while (added) {
      added = false;
      for (const folder of snapshot.folders) {
        if (
          folder.parentId !== null &&
          inSubtree.has(folder.parentId) &&
          !inSubtree.has(folder.id)
        ) {
          inSubtree.add(folder.id);
          added = true;
        }
      }
    }
    const items: Array<{
      readonly id: string;
      readonly key: string;
      readonly prefix: string;
      readonly number: number;
      readonly oldTitle: string;
      readonly newTitle: string;
    }> = [];
    for (const entry of snapshot.notes) {
      if (!entry.folderId || !inSubtree.has(entry.folderId)) continue;
      if (isPurged(this.workspace, entry.id)) continue;
      const doc = this.note(entry.id);
      if (!doc || isDeleted(doc) || readKey(doc) !== null) continue;
      const oldTitle = readTitle(doc);
      const parsed = parseTitleKeyPrefix(oldTitle, wantedPrefix);
      if (!parsed) continue;
      items.push({
        id: entry.id,
        key: parsed.key,
        prefix: parsed.prefix,
        number: parsed.number,
        oldTitle,
        newTitle: parsed.trimmedTitle,
      });
    }
    items.sort((a, b) =>
      a.prefix === b.prefix ? a.number - b.number : a.prefix < b.prefix ? -1 : 1,
    );
    // Choose the target prefix (explicit, or the folder's existing prefix, or the dominant migrated prefix).
    const folder = snapshot.folders.find((f) => f.id === folderId);
    const prefixCounts = new Map<string, number>();
    for (const item of items)
      prefixCounts.set(item.prefix, (prefixCounts.get(item.prefix) ?? 0) + 1);
    const inferredPrefix = [...prefixCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const prefix = wantedPrefix ?? folder?.keyPrefix ?? inferredPrefix;
    const filtered = prefix ? items.filter((item) => item.prefix === prefix) : items;
    let maxNum = folder?.keyPrefix === prefix ? (folder?.keyFloor ?? 0) : 0;
    for (const noteId of this.engine.replica.noteIds()) {
      if (isPurged(this.workspace, noteId)) continue;
      const existing = parseNoteKey(this.engine.replica.summary(noteId)?.key);
      if (existing && existing.prefix === prefix && existing.number > maxNum)
        maxNum = existing.number;
    }
    for (const item of filtered) {
      if (item.number > maxNum) maxNum = item.number;
    }
    const applied = options.apply === true;
    if (applied) {
      for (const item of filtered) {
        const doc = this.note(item.id);
        if (!doc) continue;
        doc.transact(() => {
          setKey(doc, item.key);
          setTitle(doc, item.newTitle);
        });
      }
      if (prefix) {
        setWorkspaceFolderKeys(this.workspace, folderId, {
          prefix,
          floor: maxNum,
          inherit: folder?.keyInherit !== false,
        });
      }
    }
    return {
      folderId,
      prefix,
      floor: maxNum,
      nextNumber: maxNum + 1,
      applied,
      items: filtered.map(({ id, key, oldTitle, newTitle }) => ({ id, key, oldTitle, newTitle })),
    };
  }

  /**
   * The daily or weekly note of `date` (today in the notebook's time zone without one), made from
   * the notebook's template when no device has made it yet (A4, A76, A827): its id and its Yjs
   * client ids are salted with the notebook's id (A820), so two devices that make it offline make
   * one note, never the personal workspace's. Filed under `Journal/<year>/<month>` (or `/Weekly`).
   */
  daily(input: {
    readonly kind?: PeriodKind;
    readonly date?: string | null;
    readonly create: boolean;
  }) {
    const kind = input.kind ?? 'daily';
    const timeZone = this.timeZone();
    const day = input.date ? parsePlainDate(input.date) : todayIn(timeZone, new Date(this.clock()));
    if (!day) {
      throw new NotebookOpError(
        'invalid_request',
        `date must be a calendar date like 2026-10-22 (got ${input.date})`,
        400,
      );
    }
    const period = kind === 'daily' ? day.toString() : isoWeek(day).toString();
    const settings = this.settings();
    const configured = settings[`template.${kind}`];
    const template =
      typeof configured === 'string'
        ? configured
        : kind === 'daily'
          ? DEFAULT_DAILY_TEMPLATE
          : DEFAULT_WEEKLY_TEMPLATE;
    // A day whose note was deleted for good gets a new one, under the next salt (`<id>#2`, …):
    // every device skips the same purged ids, so they still agree on it.
    const salt = periodicSalt(kind, period, this.salt, (id) => isPurged(this.workspace, id));
    const note = periodicNote({ parseMarkdown }, kind, period, template, salt);
    const registered = readWorkspace(this.workspace).notes.some((entry) => entry.id === note.id);
    let created = false;
    let restoredFromTrash = false;
    const existing = this.note(note.id);
    if (!input.create && (!existing || !registered)) {
      return {
        id: note.id,
        kind,
        period,
        date: day.toString(),
        timeZone,
        created,
        restoredFromTrash,
        exists: false,
      };
    }
    if (!existing) {
      Y.applyUpdate(this.engine.replica.ensureNote(note.id), note.update);
      created = true;
    } else if (isDeleted(existing)) {
      setDeleted(existing, false);
      restoredFromTrash = true;
    }
    if (!registered) fileJournalNote(this.workspace, note.id, kind, period, this.salt);
    return {
      id: note.id,
      kind,
      period,
      date: day.toString(),
      timeZone,
      created,
      restoredFromTrash,
      exists: true,
    };
  }

  trash(id: string): { alreadyInTrash: boolean; folderId: string | null; deletedAt: number } {
    const doc = this.requireNote(id);
    const entry = readWorkspace(this.workspace).notes.find((note) => note.id === id)!;
    if (isDeleted(doc)) {
      const at: unknown = doc.get('meta').getAttr('deletedAt');
      return {
        alreadyInTrash: true,
        folderId: entry.folderId,
        deletedAt: typeof at === 'number' ? at : this.clock(),
      };
    }
    const at = this.clock();
    setDeleted(doc, true, null, { at, folderId: entry.folderId });
    return { alreadyInTrash: false, folderId: entry.folderId, deletedAt: at };
  }

  restore(id: string): { restored: boolean; folderId: string | null } {
    const doc = this.requireNote(id);
    const entry = readWorkspace(this.workspace).notes.find((note) => note.id === id)!;
    if (!isDeleted(doc)) return { restored: false, folderId: entry.folderId };
    setDeleted(doc, false);
    // Back where it was; the top level when that folder is gone.
    const folders = new Set(readWorkspace(this.workspace).folders.map((folder) => folder.id));
    if (entry.folderId !== null && !folders.has(entry.folderId)) {
      moveNote(this.workspace, id, null, keyBetween(null, null));
      return { restored: true, folderId: null };
    }
    return { restored: true, folderId: entry.folderId };
  }

  move(id: string, folderId: string | null): void {
    this.requireNote(id);
    this.requireFolder(folderId);
    const siblings = readWorkspace(this.workspace)
      .notes.filter((note) => note.folderId === folderId && note.id !== id)
      .map((note) => note.position)
      .sort();
    moveNote(this.workspace, id, folderId, keyBetween(siblings.at(-1) ?? null, null));
  }

  createFolder(input: {
    readonly id?: string;
    readonly name: string;
    readonly parentId: string | null;
  }): string {
    const id = input.id ?? this.newId();
    this.requireFolder(input.parentId);
    createFolder(this.workspace, { id, name: input.name, parentId: input.parentId });
    return id;
  }

  renameFolder(id: string, name: string): void {
    renameFolder(this.workspace, id, name);
  }

  moveFolder(id: string, parentId: string | null, position?: string): void {
    moveFolder(this.workspace, id, parentId, position ?? keyBetween(null, null));
  }

  /**
   * Deletes a folder to Trash. `trashNotes` (Move to Trash, PEN-311 item 5) go to Trash first,
   * each remembering its folder, and the folder's record keeps their ids, so restoring it brings
   * them back. A note the notebook doesn't hold is left out.
   */
  deleteFolder(id: string, trashNotes: readonly string[] = []) {
    const held = new Set(readWorkspace(this.workspace).notes.map((note) => note.id));
    const trashedNotes = trashNotes.filter((noteId) => held.has(noteId));
    for (const noteId of trashedNotes) this.trash(noteId);
    return deleteFolder(this.workspace, id, null, { now: this.clock(), trashedNotes });
  }

  /**
   * Merges `sourceId` into `targetId` (PEN-311 item 10), as the Mac's Merge Them: its notes go
   * into the target at its end, its folders too, one of the same name merged in turn, and the
   * emptied folder goes (not to Trash: nothing in it is lost). False when either is gone.
   */
  mergeFolder(sourceId: string, targetId: string): boolean {
    const now = readWorkspace(this.workspace);
    if (sourceId === targetId) return false;
    if (!now.folders.some((folder) => folder.id === sourceId)) return false;
    if (!now.folders.some((folder) => folder.id === targetId)) return false;
    for (const note of now.notes.filter((each) => each.folderId === sourceId)) {
      this.move(note.id, targetId);
    }
    const key = (name: string) => name.trim().toLocaleLowerCase();
    for (const sub of now.folders.filter((folder) => folder.parentId === sourceId)) {
      const fresh = readWorkspace(this.workspace).folders;
      const twin = fresh.find(
        (folder) => folder.parentId === targetId && key(folder.name) === key(sub.name),
      );
      if (twin) {
        this.mergeFolder(sub.id, twin.id);
        continue;
      }
      const last = fresh
        .filter((folder) => folder.parentId === targetId)
        .map((folder) => folder.position)
        .sort()
        .at(-1);
      moveFolder(this.workspace, sub.id, targetId, keyBetween(last ?? null, null));
    }
    removeEmptyFolder(this.workspace, sourceId);
    return true;
  }

  /**
   * A note deleted for good (A828) is never filed again: kept out, and said (`keptOut`). The
   * notes that went to Trash with the folder (PEN-311 item 5) come back out of Trash with it.
   */
  restoreFolder(id: string) {
    const done = restoreFolder(this.workspace, id, null, {
      keepOut: (noteId) => isPurged(this.workspace, noteId),
    });
    const held = new Set(readWorkspace(this.workspace).notes.map((note) => note.id));
    for (const noteId of done.trashedNotes) {
      if (held.has(noteId) && !isPurged(this.workspace, noteId)) this.restore(noteId);
    }
    return done;
  }

  /** Delete for good (A828): the id into `purged`, out of the tree, and the local copy gone. */
  purge(id: string): void {
    markPurged(this.workspace, id, this.clock());
    this.engine.replica.dropNote(id);
  }

  /**
   * Keeps an attachment's bytes for the next sync, which commits it under `attachments/` (A828),
   * and returns its path as notes write it. Refused over 50 MB (A1533).
   */
  async keepAttachment(bytes: Uint8Array, ext: string): Promise<{ sha256: string; path: string }> {
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new NotebookOpError(
        'file_too_large',
        `Files in a git notebook are at most ${formatBytes(MAX_ATTACHMENT_BYTES)}`,
        413,
      );
    }
    const sha256 = await sha256Hex(bytes as Uint8Array<ArrayBuffer>);
    if (!isSha256(sha256) || !/^[a-z0-9]{1,10}$/.test(ext)) {
      throw new NotebookOpError('invalid_request', 'Not an attachment', 400);
    }
    await this.engine.storage.writeAttachment(`${sha256}.${ext}`, bytes);
    return { sha256, path: `attachments/${sha256}.${ext}` };
  }
}
