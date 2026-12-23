/**
 * What `LocalNotebook` and its parts share: the notebook's notes as the notes API sees them
 * (title, text, tags, links, when each changed), cached by revision; the bases edits are checked
 * against (A121); how a link resolves; and the refusal every part throws.
 */
import { type LinkResolver } from '@penmoss/core';
import { parseNoteKey } from '@penmoss/core/keys';
import {
  type DocJson,
  type KeyRef,
  type NoteAttachment,
  type NoteLink,
  extractAttachments,
  extractKeyRefs,
  extractLinks,
  firstPicture,
} from '@penmoss/core/links';
import { matchNoteRef, notebookTag, noteRefNamer, parseNoteRef } from '@penmoss/core/note-ref';
import { noteExcerpt } from '@penmoss/core/note-text';
import { type NoteSection } from '@penmoss/core/search';
import { extractTasks, type ExtractedTask } from '@penmoss/core/tasks';
import { effectivePlaces, type FolderRecord } from '@penmoss/core/workspace';
import { type EditFailure } from '@penmoss/model/edit-engine';
import { noteSearchParts, readNoteState } from '@penmoss/model/markdown';
import { needsDescription, readDescriptionOf } from '@penmoss/model/description';
import { isDeleted, readIdentity } from '@penmoss/model/note';
import { propertyTypesOf, propertyValuesOf } from '@penmoss/model/properties';
import type { PropertyType, PropertyValue } from '@penmoss/core/properties';
import {
  hasFolder,
  noteEntry,
  noteFolderOf,
  readWorkspace,
  type WorkspaceSnapshot,
} from '@penmoss/model/workspace';
import { isItem, itemSearchText } from '@penmoss/model/item';
import { isPluginKind } from '@penmoss/model/plugin-kind';
import * as Y from '@y/y';
import type { GitNotebookEngine } from '../engine';
import { LocalError } from '../local-error';
import type { NotebookOps } from '../ops';
import { isPurged, purgedIds } from '../purge';
import type { AgentSession } from '../sessions';
import { changedAtOf } from '../render';

/**
 * A refusal, as the notes API answers one: a status and `{ error: { code, message, details } }`
 * (Android's engine page, the MCP tools and the CLI all read it).
 */
/** What a list takes beside notes: bases (PEN-27) and plugin items (PEN-296). */
export interface ListOptions {
  readonly bases?: boolean;
  readonly items?: boolean;
}

export { LocalError };

/** Throws an edit engine's refusal as a `LocalError`. */
export const fail = (failure: EditFailure): never => {
  throw new LocalError(failure.status, failure.code, failure.message, failure.details);
};

/** What one note looks like to listings, search and links. */
export interface NoteInfo {
  readonly id: string;
  readonly rev: number;
  readonly title: string;
  /** Sequential note key (e.g. `PEN-342`), or null when none. */
  readonly key: string | null;
  readonly kind: string;
  readonly period: string | null;
  readonly folderId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly tags: string[];
  /** Its description: the frontmatter `description`, by hand or AI Descriptions (A1656). */
  readonly description: string | null;
  /**
   * The description agents are given (PEN-281): null while AI Descriptions wrote it of text the
   * note no longer has, until it is described again. One by hand, or not stamped, is given.
   */
  readonly agentDescription: string | null;
  readonly text: string;
  /** The start of its prose (`bodyExcerpt`), as lists show it. */
  readonly excerpt: string;
  readonly headings: string;
  /** The body's heading sections: what meaning embeds (A1154). */
  readonly sections: readonly NoteSection[];
  readonly deleted: boolean;
  readonly links: NoteLink[];
  /** Bare key mentions in prose, resolved live against the notebook's keys. */
  readonly keyRefs: KeyRef[];
  /** Its checklist items and checkbox symbols: the Tasks view (PEN-214) and search's task operators. */
  readonly tasks: readonly ExtractedTask[];
  /** The notebook's pictures and files it shows, for the graph (PEN-379). */
  readonly attachments: NoteAttachment[];
  /** Its properties' names and types (PEN-208), for the names other notes use. */
  readonly propertyTypes: Readonly<Record<string, PropertyType>>;
  /** Its properties' values by name, in order (B5): what bases query. */
  readonly properties: Readonly<Record<string, PropertyValue>>;
  /** Its first picture's `src` (PEN-270): Cards' The Note's First Picture. */
  readonly picture?: string;
}

/** A note id as the notes API takes one. */
const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** How many earlier states of a note a process keeps as bases for edits (A121). */
const MAX_BASES = 8;

/**
 * What is listed where the apps show it: a note or folder whose folder is gone (deleted on another
 * device as this one filed it there), and one of two folders moved into each other, is at the top.
 */
const shownPlaces = (snapshot: WorkspaceSnapshot): WorkspaceSnapshot => ({
  ...snapshot,
  ...effectivePlaces(snapshot.folders, snapshot.notes),
});

export class NoteCatalog {
  private readonly cache = new Map<string, NoteInfo>();
  /** Earlier states of notes this process read: the bases edits are checked against (A121). */
  private readonly bases = new Map<string, Map<number, Uint8Array>>();
  private watchedWorkspace: Y.Doc | null = null;
  private workspaceSnapshot: WorkspaceSnapshot | null = null;
  private purgedSnapshot: Set<string> | null = null;
  private readonly invalidateWorkspace = () => {
    this.workspaceSnapshot = null;
    this.purgedSnapshot = null;
  };

  constructor(readonly ops: NotebookOps) {}

  get engine(): GitNotebookEngine {
    return this.ops.engine;
  }

  get workspace(): Y.Doc {
    return this.ops.workspace;
  }

  private snapshot(): { workspace: WorkspaceSnapshot; purged: Set<string> } {
    const doc = this.workspace;
    if (this.watchedWorkspace !== doc) {
      this.watchedWorkspace?.off('update', this.invalidateWorkspace);
      this.watchedWorkspace = doc;
      doc.on('update', this.invalidateWorkspace);
      this.workspaceSnapshot = null;
      this.purgedSnapshot = null;
    }
    this.workspaceSnapshot ??= shownPlaces(readWorkspace(doc));
    this.purgedSnapshot ??= purgedIds(doc);
    return { workspace: this.workspaceSnapshot, purged: this.purgedSnapshot };
  }

  /** The folder a note shows in: the top level when its own is gone. */
  shownFolder(folderId: string | null): string | null {
    return folderId !== null && hasFolder(this.workspace, folderId) ? folderId : null;
  }

  /** A note as listings see it, cached by revision and folder. */
  info(id: string, folderId: string | null): NoteInfo | null {
    if (!this.engine.replica.has(id)) return null;
    const rev = this.engine.replica.rev(id);
    const cached = this.cache.get(id);
    if (cached && cached.rev === rev && cached.folderId === folderId) return cached;
    // Read and let go of: a list or the word index asks this of every note.
    const info = this.engine.replica.read(id, (doc) => this.read(doc, id, rev, folderId));
    if (!info) return null;
    this.cache.set(id, info);
    return info;
  }

  private read(doc: Y.Doc, id: string, rev: number, folderId: string | null): NoteInfo {
    const state = readNoteState(doc);
    const identity = readIdentity(doc);
    const created = identity.created ? Date.parse(identity.created) : 0;
    const dirtyAt = this.engine.replica.state.dirty[id] ?? 0;
    const body = state.body.toJSON() as DocJson;
    // Search's parts only: the markdown is never read here (PEN-299).
    const search = noteSearchParts(state.body, body);
    // A plugin's item is found by its files' words (PEN-296 T5).
    const text =
      isPluginKind(identity.kind ?? 'note') && isItem(doc) ? itemSearchText(doc) : search.text;
    const picture = firstPicture(body);
    return {
      id,
      rev,
      title: state.title,
      key: identity.key ?? null,
      kind: identity.kind ?? 'note',
      period: identity.period ?? null,
      folderId,
      createdAt: Number.isFinite(created) ? created : 0,
      updatedAt: Math.max(changedAtOf(doc), dirtyAt, Number.isFinite(created) ? created : 0),
      tags: state.tags,
      description: state.description ?? null,
      agentDescription:
        state.description && readDescriptionOf(doc) !== null && needsDescription(doc)
          ? null
          : (state.description ?? null),
      text,
      excerpt: search.excerpt || noteExcerpt(text),
      headings: search.headings,
      sections: search.sections,
      deleted: isDeleted(doc),
      links: extractLinks(body),
      keyRefs: extractKeyRefs(body),
      tasks: extractTasks(body),
      attachments: extractAttachments(body),
      propertyTypes: propertyTypesOf(doc),
      properties: propertyValuesOf(doc),
      ...(picture ? { picture } : {}),
    };
  }

  /** The note as last described, without reading it again (search reads it after a refresh). */
  cached(id: string): NoteInfo | undefined {
    return this.cache.get(id);
  }

  /**
   * Every note of the notebook (registered and not purged), in Trash or not. Bases (PEN-27) are
   * left out unless `bases`: search, tags, links and the note tools list notes, and a base is
   * not one.
   */
  all(options: ListOptions = {}): NoteInfo[] {
    const out: NoteInfo[] = [];
    const { workspace, purged } = this.snapshot();
    for (const entry of workspace.notes) {
      if (purged.has(entry.id)) continue;
      const info = this.info(entry.id, entry.folderId);
      if (!info) continue;
      if (info.kind === 'base' ? options.bases : isPluginKind(info.kind) ? options.items : true) {
        out.push(info);
      }
    }
    return out;
  }

  /** Every note not in Trash (bases and plugin items too when asked). */
  live(options: ListOptions = {}): NoteInfo[] {
    return this.all(options).filter((note) => !note.deleted);
  }

  /** Every registered note's id and folder, as the workspace has them now. */
  entries(): ReadonlyArray<{ readonly id: string; readonly folderId: string | null }> {
    return this.snapshot().workspace.notes;
  }

  /** The ids of the notes this notebook holds (in Trash or not), which short references name. */
  heldIds(): string[] {
    const { workspace, purged } = this.snapshot();
    return workspace.notes.map((note) => note.id).filter((id) => !purged.has(id));
  }

  /** A note this notebook holds, or `invalid_request` / `not_found`. */
  require(id: string): { doc: Y.Doc; info: NoteInfo } {
    if (!NOTE_ID.test(id)) throw new LocalError(400, 'invalid_request', 'Invalid note id');
    const entry = isPurged(this.workspace, id) ? null : noteEntry(this.workspace, id);
    const info = entry && this.info(id, this.shownFolder(entry.folderId));
    if (!info) throw new LocalError(404, 'not_found', 'No such note');
    return { doc: this.ops.note(id)!, info };
  }

  /**
   * A note this notebook holds, never a base (`is_base`) or a plugin item (`is_item`, PEN-296):
   * what the note tools read and edit.
   */
  requireNote(id: string): { doc: Y.Doc; info: NoteInfo } {
    const found = this.require(id);
    if (found.info.kind === 'base') {
      throw new LocalError(
        422,
        'is_base',
        'That is a base, not a note: read and change it with the base tools',
      );
    }
    if (isPluginKind(found.info.kind)) {
      const kind = found.info.kind.slice(found.info.kind.indexOf('/') + 1);
      throw new LocalError(
        422,
        'is_item',
        `That is a ${kind}, not a note: read and change it with the ${kind} tools (read_${kind.replace(/-/g, '_')})`,
      );
    }
    return found;
  }

  /** A note whose text may be edited: a note, not a base, and not in Trash. */
  writableNote(id: string): { doc: Y.Doc; info: NoteInfo } {
    this.requireNote(id);
    return this.writable(id);
  }

  /** A note that may be edited: held here and not in Trash (`in_trash`). */
  writable(id: string): { doc: Y.Doc; info: NoteInfo } {
    const found = this.require(id);
    if (found.info.deleted) {
      throw new LocalError(409, 'in_trash', 'The note is in Trash; restore it before editing');
    }
    return found;
  }

  folders(): FolderRecord[] {
    return this.snapshot().workspace.folders;
  }

  /** The tree with each folder and note where the apps show it (`effectivePlaces`). */
  tree(): WorkspaceSnapshot {
    return this.snapshot().workspace;
  }

  folder(id: string): FolderRecord | undefined {
    return this.folders().find((folder) => folder.id === id);
  }

  /**
   * Links resolved within this notebook, as an agent's are (A10): a target names a note the
   * body already links by that title, else the most recently edited live note with that title
   * (ignoring case), else a note id.
   */
  resolver(body: Y.Doc | null): LinkResolver {
    const notes = this.all().sort((a, b) => b.updatedAt - a.updatedAt);
    const byId = new Map(notes.map((note) => [note.id, note]));
    const linked = new Map<string, string>();
    if (body) {
      for (const link of extractLinks(readNoteState(body).body.toJSON() as DocJson)) {
        const key = link.target.trim().toLowerCase();
        if (link.noteId && key && !linked.has(key)) linked.set(key, link.noteId);
        const title = link.noteId ? byId.get(link.noteId)?.title.trim().toLowerCase() : '';
        if (link.noteId && title && !linked.has(title)) linked.set(title, link.noteId);
      }
    }
    const byTitle = new Map<string, string>();
    for (const note of notes) {
      const key = note.title.trim().toLowerCase();
      if (key && !note.deleted && !byTitle.has(key)) byTitle.set(key, note.id);
    }
    const title = (id: string) => byId.get(id)?.title || null;
    return {
      resolve: (target) => {
        const key = target.trim().toLowerCase();
        if (!key) return null;
        return (
          linked.get(key) ?? byTitle.get(key) ?? (byId.has(target.trim()) ? target.trim() : null)
        );
      },
      linkText: title,
      title,
    };
  }

  /** Keeps the note's state as a base a later edit may name (A121). */
  remember(id: string, doc: Y.Doc): number {
    const rev = this.engine.replica.rev(id);
    let kept = this.bases.get(id);
    if (!kept) this.bases.set(id, (kept = new Map<number, Uint8Array>()));
    if (!kept.has(rev)) {
      kept.set(rev, Y.encodeStateAsUpdate(doc));
      while (kept.size > MAX_BASES) kept.delete(kept.keys().next().value!);
    }
    return rev;
  }

  /**
   * The note's version now, as a listing gives it (PEN-283): an edit with it goes ahead while
   * the note is unchanged; once it changed, the edit asks for a read (this process kept no base).
   */
  version(id: string): number {
    return this.engine.replica.rev(id);
  }

  /** The note's state at `rev`, if this process kept it as a base. */
  base(id: string, rev: number): Uint8Array | undefined {
    return this.bases.get(id)?.get(rev);
  }

  /** Who this clone's writer is: the author of its comments and of what history has not committed. */
  self() {
    const writer = this.engine.writer;
    const who = this.engine.who;
    return { id: writer?.id ?? 'this-device', kind: who.kind, label: who.label };
  }

  /** The notebook's id (`notebook.json`), whose hash names it in short references (PEN-69). */
  get notebookId(): string | null {
    return this.engine.info?.id ?? null;
  }

  /** Looks up held notes matching sequential key `key` (live notes first, else trashed). */
  private notesWithKey(key: string): string[] {
    const target = parseNoteKey(key)?.key;
    if (!target) return [];
    const live: string[] = [];
    const trashed: string[] = [];
    for (const id of this.heldIds()) {
      const summary = this.ops.engine.replica.summary(id);
      if (summary?.key !== target) continue;
      if (summary.deleted) trashed.push(id);
      else live.push(id);
    }
    return live.length > 0 ? live.sort() : trashed.sort();
  }

  /** Live notes whose sequential key matches `key` (exact canonical form). */
  notesByKey(key: string): ReadonlyArray<{ id: string; title: string; updatedAt: number }> {
    return (this.idsByKey().get(key) ?? []).flatMap((id) => {
      const entry = isPurged(this.workspace, id) ? null : noteEntry(this.workspace, id);
      const note = entry && this.info(id, this.shownFolder(entry.folderId));
      return note?.key === key && !note.deleted
        ? [{ id: note.id, title: note.title, updatedAt: note.updatedAt }]
        : [];
    });
  }

  private keyed: {
    readonly replica: object;
    readonly notes: number;
    readonly ids: ReadonlyMap<string, readonly string[]>;
  } | null = null;

  /** Each key's notes, from their summaries, worked out again only when a note changed. */
  private idsByKey(): ReadonlyMap<string, readonly string[]> {
    const replica = this.engine.replica;
    if (this.keyed?.replica === replica && this.keyed.notes === replica.notesVersion) {
      return this.keyed.ids;
    }
    const ids = new Map<string, string[]>();
    for (const id of replica.noteIds()) {
      const summary = replica.summary(id);
      // As `live` lists them: never a base or a plugin's item.
      if (!summary?.key || summary.deleted || summary.base || isPluginKind(summary.kind)) continue;
      const list = ids.get(summary.key);
      if (list) list.push(id);
      else ids.set(summary.key, [id]);
    }
    this.keyed = { replica, notes: replica.notesVersion, ids };
    return ids;
  }

  /**
   * The note a reference names (PEN-69): a note id as it is, a sequential key (`PEN-342`),
   * or a short reference (`K7QD-9HTF2CXA`) resolved among this notebook's notes. A short
   * reference of another notebook is refused (`other_notebook`, its 4 characters in
   * `details.notebook`); one naming no note here is `not_found`.
   */
  noteIdOf(ref: string): string {
    const parsed = parseNoteRef(ref);
    if (parsed.kind === 'id') {
      const key = parseNoteKey(ref);
      if (key) {
        const matches = this.notesWithKey(key.key);
        if (matches.length === 1) return matches[0]!;
        if (matches.length > 1) {
          throw new LocalError(
            409,
            'ambiguous_key',
            `Multiple notes share key ${key.key}: ${matches.join(', ')}. Use a note id or resolve the key conflict first.`,
            { key: key.key, ids: matches },
          );
        }
      }
      return parsed.id;
    }
    const own = this.notebookId;
    if (own === null || notebookTag(own) !== parsed.notebook) {
      throw new LocalError(
        404,
        'other_notebook',
        `${ref.trim()} is a note of another notebook (${parsed.notebook}), not of this one`,
        { notebook: parsed.notebook },
      );
    }
    const id = matchNoteRef(parsed.note, this.heldIds());
    if (id === null) throw new LocalError(404, 'not_found', 'No such note');
    return id;
  }

  /**
   * The note a search query names by its reference (PEN-284): its id, its sequential key
   * (`PEN-342`), its short reference (`3K4S-YQ8NGC5M`), or the short reference's last 8
   * characters. Null when it names none here.
   */
  noteNamedBy(query: string): string | null {
    const ref = query.trim();
    const key = parseNoteKey(ref);
    if (key) {
      const matches = this.notesWithKey(key.key);
      if (matches.length === 1) return matches[0]!;
    }
    if (!/^[0-9A-Za-z-]{8,40}$/.test(ref)) return null;
    const held = this.heldIds();
    const parsed = parseNoteRef(ref);
    if (parsed.kind === 'id') {
      if (held.includes(parsed.id)) return parsed.id;
      return /^[0-9A-Za-z]{8}$/.test(ref) ? matchNoteRef(ref, held) : null;
    }
    const own = this.notebookId;
    if (own === null || notebookTag(own) !== parsed.notebook) return null;
    return matchNoteRef(parsed.note, held);
  }

  /** A live note as a listing gives it, or null (PEN-284: a search that names it by id). */
  noteSummary(id: string) {
    const note = this.live().find((each) => each.id === id);
    if (!note) return null;
    return {
      id: note.id,
      ...(note.key ? { key: note.key } : {}),
      title: note.title,
      tags: note.tags,
      description: note.agentDescription,
      excerpt: note.excerpt,
      updatedAt: note.updatedAt,
    };
  }

  /** Whether this notebook holds the note (by id or sequential key): how one server finds its notebook. */
  holdsNote(id: string): boolean {
    if (this.heldIds().includes(id)) return true;
    const key = parseNoteKey(id);
    return key ? this.notesWithKey(key.key).length > 0 : false;
  }

  /** Whether this notebook has the folder. */
  holdsFolder(id: string): boolean {
    return this.folder(id) !== undefined;
  }

  /** Names this notebook's notes by their short references (PEN-69), for one list. */
  refNamer(): (id: string) => string {
    const own = this.notebookId;
    return own === null ? (id) => id : noteRefNamer(own, this.heldIds());
  }

  /** One note's metadata if not purged, optionally with its known folderId. */
  describe(id: string, folderId?: string | null): Readonly<NoteInfo> | null {
    if (isPurged(this.ops.workspace, id)) return null;
    const filed = folderId !== undefined ? folderId : noteFolderOf(this.ops.workspace, id);
    return this.info(id, this.shownFolder(filed));
  }

  /**
   * Runs `edit` for an agent session (PEN-152), and records the notes it changed and whether it
   * changed the workspace, so the commit that carries them names the session.
   */
  async attributed<T>(session: AgentSession, edit: () => T | Promise<T>): Promise<T> {
    const replica = this.engine.replica;
    const before = { ...replica.state.dirty };
    const workspaceBefore = Y.encodeStateVector(replica.workspace);
    const out = await edit();
    const after = replica.state.dirty;
    const notes = Object.keys(after).filter((id) => after[id] !== before[id]);
    const workspaceAfter = Y.encodeStateVector(replica.workspace);
    const workspace =
      workspaceAfter.length !== workspaceBefore.length ||
      workspaceAfter.some((byte, i) => byte !== workspaceBefore[i]);
    if (notes.length > 0 || workspace) replica.recordSession(session, notes, workspace);
    return out;
  }
}
