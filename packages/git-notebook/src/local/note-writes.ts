/**
 * Note writes, lifecycle, keys, daily notes, and note merging for `LocalNotebook`. Injected into
 * sibling parts (`LocalTags`, `LocalAttachments`, `LocalBlocks`, `LocalBases`, `LocalTemplates`)
 * instead of closures back onto the facade.
 */
import { summarise } from '@penmoss/core/diff';
import { findKeyConflicts, parseNoteKey } from '@penmoss/core/keys';
import { MAX_NOTE_MARKDOWN_BYTES } from '@penmoss/core/obsidian';
import type { PeriodKind } from '@penmoss/core/periodic';
import { optionValuesOf } from '@penmoss/core/properties';
import { formatBytes } from '@penmoss/core/words';
import { compareOrder, keyBetween } from '@penmoss/core/workspace';
import {
  applyPlan,
  baseConflict,
  incomingMarkdown,
  planCreate,
  planEdit,
  type EditOp,
} from '@penmoss/model/edit-engine';
import { setBody } from '@penmoss/model/history';
import { bodyDelta, versionMarkdown } from '@penmoss/model/markdown';
import { isDeleted, readKey, readTrashInfo } from '@penmoss/model/note';
import { mergeNoteInto, retargetLinks, type MergePlace } from '@penmoss/model/note-composer';
import { replaceProperties } from '@penmoss/model/properties';
import { setFrontmatterTag } from '@penmoss/model/tags';
import {
  addPropertyOptions,
  fallbackFolder,
  moveNote as moveWorkspaceNote,
  readWorkspace,
  registerNote,
} from '@penmoss/model/workspace';
import * as Y from '@y/y';
import type { NotebookOps } from '../ops';
import { isPurged } from '../purge';
import { fail, LocalError, type NoteCatalog } from './catalog';
import type { LocalNoteReader } from './note-content';

/** Every edit's reply (A123): no server versions here, so `version` is null. */
export interface LocalEditReply {
  readonly id: string;
  readonly key?: string;
  readonly changed: boolean;
  readonly baseVersion: number;
  readonly summary?: string;
  readonly version: null;
}

/** Markdown in one edit: 256 KB as every size is written (A1690); an imported note's too. */
export const MAX_MARKDOWN_BYTES = MAX_NOTE_MARKDOWN_BYTES;
/** A create replayed with the same derived key within this returns its note. */
export const CREATE_RETRY_WINDOW_MS = 10 * 60_000;

const encoder = new TextEncoder();
const utf8 = (text: string) => encoder.encode(text).byteLength;

/** An order key immediately before or after an anchor among siblings, else at the end (NT7). */
function orderKey(
  siblings: ReadonlyArray<{ readonly id: string; readonly position: string }>,
  place: { readonly before?: string; readonly after?: string } | undefined,
): string {
  const anchor = place?.before ?? place?.after ?? null;
  const at = anchor === null ? -1 : siblings.findIndex((sibling) => sibling.id === anchor);
  if (at < 0) return keyBetween(siblings.at(-1)?.position ?? null, null);
  if (place?.before !== undefined) {
    return keyBetween(at > 0 ? siblings[at - 1]!.position : null, siblings[at]!.position);
  }
  return keyBetween(siblings[at]!.position, siblings[at + 1]?.position ?? null);
}

export interface CreateNoteInput {
  readonly title?: string | undefined;
  readonly key?: string | null | undefined;
  readonly markdown?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly folderId?: string | null | undefined;
  /** Custom properties (PEN-208), besides any in the markdown's frontmatter. */
  readonly properties?: Readonly<Record<string, unknown>> | undefined;
}

export class LocalNoteWrites {
  /** Idempotency keys of creates this process made (A135): key → note id, when. */
  private readonly creates = new Map<string, { id: string; at: number; ttl: number | null }>();

  constructor(
    private readonly notes: NoteCatalog,
    private readonly ops: NotebookOps,
    private readonly reader: LocalNoteReader,
    private readonly clock: () => number,
  ) {}

  private get engine() {
    return this.ops.engine;
  }

  private get workspace(): Y.Doc {
    return this.ops.workspace;
  }

  /**
   * `POST /api/notes` (T24): title, markdown (with optional frontmatter), tags and a folder.
   * The same key within its window answers the note it made (A135): status 200, changed false.
   */
  create(
    input: CreateNoteInput,
    key: string | null = null,
    ttlMs: number | null = null,
  ): { status: 200 | 201; reply: LocalEditReply } {
    const now = this.clock();
    if (key) {
      const earlier = this.creates.get(key);
      if (earlier && (earlier.ttl === null || now - earlier.at <= earlier.ttl)) {
        const doc = this.ops.note(earlier.id);
        if (doc) {
          const existingKey = readKey(doc);
          return {
            status: 200,
            reply: {
              id: earlier.id,
              ...(existingKey ? { key: existingKey } : {}),
              changed: false,
              baseVersion: this.notes.remember(earlier.id, doc),
              version: null,
            },
          };
        }
      }
    }
    const markdown = input.markdown ?? '';
    if (utf8(markdown) > MAX_MARKDOWN_BYTES) {
      throw new LocalError(413, 'too_large', `markdown is over ${formatBytes(MAX_MARKDOWN_BYTES)}`);
    }
    const folderId = input.folderId ?? null;
    if (folderId !== null && !this.notes.folder(folderId)) {
      throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    const plan = planCreate(
      { title: input.title, markdown, tags: input.tags ?? [], properties: input.properties },
      this.notes.resolver(null),
    );
    if (!plan.ok) return fail(plan);
    const id = this.ops.createNote({
      title: plan.title,
      folderId,
      ...(input.key !== undefined ? { key: input.key } : {}),
    });
    const doc = this.ops.note(id)!;
    doc.transact(() => {
      if (plan.body) setBody(doc, bodyDelta(plan.body));
      for (const tag of plan.tags) setFrontmatterTag(doc, tag, true);
      if (plan.properties.length > 0) replaceProperties(doc, plan.properties);
    });
    const assignedKey = readKey(doc);
    if (key) this.creates.set(key, { id, at: now, ttl: ttlMs });
    return {
      status: 201,
      reply: {
        id,
        ...(assignedKey ? { key: assignedKey } : {}),
        changed: true,
        baseVersion: this.notes.remember(id, doc),
        summary: `Created · ${summarise('', versionMarkdown(doc))}`,
        version: null,
      },
    };
  }

  /** Sets, clears, or reassigns a note's sequential key to the next available number. */
  setNoteKey(
    id: string,
    input: { readonly key?: string | null; readonly reassign?: boolean },
  ): { readonly id: string; readonly key: string | null; readonly baseVersion: number } {
    const { doc, info } = this.notes.writableNote(id);
    let targetKey: string | null = input.key ?? null;
    if (input.reassign) {
      const currentPrefix = parseNoteKey(info.key)?.prefix;
      const allocated = this.ops.allocateKeyForFolder(info.folderId, currentPrefix);
      if (!allocated) {
        throw new LocalError(
          422,
          'no_key_counter',
          'This note has no key prefix and is not in a folder with a key counter',
        );
      }
      targetKey = allocated.key;
    }
    const next = this.ops.setNoteKey(id, targetKey);
    return { id, key: next, baseVersion: this.notes.remember(id, doc) };
  }

  /** Lists all live key conflicts (two or more live notes sharing the same key). */
  keyConflicts(): ReadonlyArray<{
    readonly key: string;
    readonly notes: ReadonlyArray<{
      readonly id: string;
      readonly title: string;
      readonly folderId: string | null;
      readonly updatedAt: number;
    }>;
  }> {
    const live = this.notes.live();
    const byId = new Map(live.map((note) => [note.id, note]));
    const conflicts = findKeyConflicts(live);
    return [...conflicts.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, ids]) => ({
        key,
        notes: ids
          .map((id) => byId.get(id))
          .filter((note): note is NonNullable<typeof note> => note !== undefined)
          .map((note) => ({
            id: note.id,
            title: note.title,
            folderId: note.folderId,
            updatedAt: note.updatedAt,
          })),
      }));
  }

  /** Configures or clears a folder's auto-incrementing key counter. */
  setFolderKeys(
    folderId: string,
    config: { readonly prefix: string | null; readonly floor?: number; readonly inherit?: boolean },
  ) {
    this.ops.setFolderKeys(folderId, config);
    const folder = this.notes.folder(folderId)!;
    return {
      id: folder.id,
      name: folder.name,
      ...(folder.keyPrefix ? { keyPrefix: folder.keyPrefix } : {}),
      ...(folder.keyFloor ? { keyFloor: folder.keyFloor } : {}),
      ...(folder.keyInherit === false ? { keyInherit: false } : {}),
    };
  }

  /** Preview or apply legacy `<PREFIX>-<n>: …` title-prefix extraction on a folder subtree. */
  migrateFolderKeys(
    folderId: string,
    options: { readonly prefix?: string | null; readonly apply?: boolean } = {},
  ) {
    return this.ops.migrateFolderKeys(folderId, options);
  }

  /**
   * An edit (T24, A121): checked against `baseVersion` when one is given (the part it changes
   * must be as it was then), planned on the note as it is now, and applied in one change.
   */
  edit(id: string, op: EditOp, baseVersion: number | null): LocalEditReply {
    const markdown = incomingMarkdown(op);
    if (utf8(markdown) > MAX_MARKDOWN_BYTES) {
      throw new LocalError(413, 'too_large', `markdown is over ${formatBytes(MAX_MARKDOWN_BYTES)}`);
    }
    const inTrashOk = op.op === 'rename-tag' || op.op === 'delete-tag';
    const { doc } = inTrashOk ? this.notes.require(id) : this.notes.writableNote(id);
    const links = this.notes.resolver(doc);
    if (baseVersion !== null) {
      const current = this.engine.replica.rev(id);
      if (baseVersion !== current) {
        const kept = this.notes.base(id, baseVersion);
        if (!kept) {
          throw new LocalError(
            409,
            'base_unknown',
            `Version ${baseVersion} is not in this note's history; read the note again`,
          );
        }
        const base = new Y.Doc();
        try {
          Y.applyUpdate(base, kept);
          const conflict = baseConflict(base, doc, op, links);
          if (conflict) fail(conflict);
        } finally {
          base.destroy();
        }
      }
    }
    const plan = planEdit(doc, op, links);
    if (!plan.ok) return fail(plan);
    const before = versionMarkdown(doc);
    const rev = this.engine.replica.rev(id);
    doc.transact(() => applyPlan(doc, plan));
    const changed = this.engine.replica.rev(id) !== rev;
    // A value set that isn't an option of its Select or Multi-select yet becomes one (B6).
    if (changed && op.op === 'properties' && op.properties) {
      for (const [name, value] of Object.entries(op.properties)) {
        if (value !== null) addPropertyOptions(this.workspace, name, optionValuesOf(value));
      }
    }
    return {
      id,
      changed,
      baseVersion: this.notes.remember(id, doc),
      ...(changed ? { summary: `${plan.label} · ${summarise(before, versionMarkdown(doc))}` } : {}),
      version: null,
    };
  }

  /** `POST /api/notes/:id/move`. */
  move(id: string, folderId: string | null): { id: string; folderId: string | null } {
    this.notes.require(id);
    if (folderId !== null && !this.notes.folder(folderId)) {
      throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    const entry = readWorkspace(this.workspace).notes.find((note) => note.id === id)!;
    if (entry.folderId !== folderId) this.ops.move(id, folderId);
    return { id, folderId };
  }

  /**
   * Moves a note with optional precondition (`fromFolderId`), sibling placement (`place`), and
   * fallback-folder filing for notes not yet registered in the workspace (A359, NT7).
   */
  moveNote(
    id: string,
    options: {
      readonly folderId: string | null;
      readonly fromFolderId?: string | null;
      readonly place?: { readonly before?: string; readonly after?: string };
      readonly fallback?: boolean;
    },
  ): { id: string; folderId: string | null } {
    const doc = this.ops.note(id);
    if (!doc || isPurged(this.workspace, id)) {
      throw new LocalError(404, 'note_not_found', 'No such note');
    }
    if (isDeleted(doc)) throw new LocalError(409, 'in_trash', 'The note is in Trash');
    const snapshot = readWorkspace(this.workspace);
    const entry = snapshot.notes.find((note) => note.id === id) ?? null;
    let folderId = options.folderId;
    if (folderId !== null && !snapshot.folders.some((each) => each.id === folderId)) {
      if (!options.fallback || entry) {
        throw new LocalError(422, 'folder_not_found', 'No such folder');
      }
      const place = fallbackFolder(this.workspace, folderId);
      if (!('folderId' in place)) {
        throw new LocalError(422, 'folder_not_found', 'No such folder');
      }
      folderId = place.folderId;
    }
    if ('fromFolderId' in options && entry) {
      const from = options.fromFolderId ?? null;
      if (entry.folderId !== folderId && entry.folderId !== from) {
        throw new LocalError(
          409,
          'note_moved',
          'The note was moved since; read where it is now before moving it',
        );
      }
    }
    const siblings = snapshot.notes
      .filter((note) => note.folderId === folderId && note.id !== id)
      .sort(compareOrder);
    const position = orderKey(siblings, options.place);
    if (!entry) registerNote(this.workspace, { id, folderId, position });
    else if (entry.folderId !== folderId || options.place !== undefined) {
      moveWorkspaceNote(this.workspace, id, folderId, position);
    }
    return { id, folderId };
  }

  /** `POST /api/notes/:id/trash` (T42, A566). */
  trash(id: string) {
    this.notes.require(id);
    const result = this.ops.trash(id);
    return {
      id,
      inTrash: true as const,
      alreadyInTrash: result.alreadyInTrash,
      deletedAt: new Date(result.deletedAt).toISOString(),
      folderId: result.folderId,
    };
  }

  /** `POST /api/notes/:id/restore`, back where it was or into `folderId` (T40 P3a). */
  restore(id: string, folderId?: string | null) {
    this.notes.require(id);
    const result = this.ops.restore(id);
    let placed = result.folderId;
    if (folderId !== undefined) {
      const known = folderId === null || this.notes.folder(folderId) !== undefined;
      if (known) {
        this.ops.move(id, folderId);
        placed = folderId;
      }
    }
    return { id, restored: result.restored, folderId: placed };
  }

  /** Notes in Trash, newest first, skipping non-trashed notes by summary without decoding (A1792). */
  listTrash(): Array<{ id: string; title: string; deletedAt: number; updatedAt: number }> {
    const out: Array<{ id: string; title: string; deletedAt: number; updatedAt: number }> = [];
    for (const entry of readWorkspace(this.workspace).notes) {
      if (!this.engine.replica.summary(entry.id)?.deleted) continue;
      const doc = this.ops.note(entry.id);
      if (!doc || !isDeleted(doc) || isPurged(this.workspace, entry.id)) continue;
      const info = this.notes.describe(entry.id, entry.folderId);
      const trash = readTrashInfo(doc);
      out.push({
        id: entry.id,
        title: info?.title ?? '',
        deletedAt: trash.at ?? 0,
        updatedAt: info?.updatedAt ?? 0,
      });
    }
    return out.sort((a, b) => b.deletedAt - a.deletedAt);
  }

  /**
   * Delete for good (A828, A855): idempotent once marked; callers that require owner confirmation
   * (Android) confirm before calling this. Never exposed as an MCP tool.
   */
  purge(id: string): { id: string; purged: boolean } {
    if (isPurged(this.workspace, id)) return { id, purged: false };
    if (!this.ops.note(id)) throw new LocalError(404, 'note_not_found', 'No such note');
    this.ops.purge(id);
    return { id, purged: true };
  }

  /** `POST /api/daily` (A76, A820, A827): the notebook's own daily or weekly note. */
  daily(input: {
    readonly period?: PeriodKind;
    readonly date?: string;
    readonly create?: boolean;
  }) {
    const kind = input.period ?? 'daily';
    if (input.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
      throw new LocalError(400, 'invalid_request', 'date must be YYYY-MM-DD');
    }
    const day = this.ops.daily({ kind, date: input.date ?? null, create: input.create ?? true });
    if (!day.exists) {
      throw new LocalError(404, 'not_found', `No ${kind} note for ${day.period} yet`);
    }
    return {
      ...this.reader.content(day.id),
      kind,
      ...(kind === 'daily' ? { date: day.period } : { week: day.period }),
      timeZone: day.timeZone,
      created: day.created,
      ...(day.restoredFromTrash ? { restoredFromTrash: true } : {}),
    };
  }

  /**
   * merge_notes (PEN-373): `fromId`'s text goes at the end (or start) of `intoId`'s, its tags
   * and properties join (`intoId`'s win), every link to it points at `intoId`, and it goes to
   * Trash, as Merge into Note does in the apps.
   */
  mergeNotes(
    fromId: string,
    intoId: string,
    place: MergePlace = 'end',
  ): { id: string; mergedFromId: string; relinked: number; baseVersion: number } {
    if (fromId === intoId) {
      throw new LocalError(400, 'invalid_request', 'A note can\u2019t be merged into itself');
    }
    const from = this.notes.writableNote(fromId);
    const into = this.notes.writableNote(intoId);
    mergeNoteInto(into.doc, from.doc, place);
    let relinked = 0;
    for (const note of this.notes.live()) {
      if (note.id === fromId || !note.links.some((link) => link.noteId === fromId)) continue;
      const linking = note.id === intoId ? into.doc : this.notes.writableNote(note.id).doc;
      retargetLinks(linking, fromId, intoId, into.info.title);
      relinked++;
    }
    this.trash(fromId);
    return {
      id: intoId,
      mergedFromId: fromId,
      relinked,
      baseVersion: this.notes.remember(intoId, into.doc),
    };
  }
}
