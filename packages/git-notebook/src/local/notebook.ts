/**
 * A git notebook's notes API, on this device (T50 G2, #150; A830): what the CLI, the local MCP
 * server, Android's local notes server and the relay run, in the shapes, codes and statuses they
 * read. Every answer comes from the local engine: the shared edit engine (`@penmoss/model/edit-engine`), the
 * offline search index (`@penmoss/model/local-index`), core's links for backlinks, and the
 * notebook's own settings and salted periodic notes. Nothing here reaches the network; the next
 * sync carries every change.
 *
 * `LocalNotebook` is the one facade. Writing notes is here; reading them (`note-content.ts`),
 * settings (`settings.ts`), attachments (`attachments.ts`), search and backlinks (`search.ts`),
 * tags (`tags.ts`), folders (`folders.ts`), History and agent activity (`versions.ts`) and comment
 * threads (`comments.ts`) are its parts, over the notes it holds (`catalog.ts`).
 *
 * Search is by words unless the caller gives meaning (an embedder, a cache and an index, A1156);
 * `baseVersion` is the note's local change counter, and a base this process never read is
 * `base_unknown`; agent limits and folder scopes do not exist here.
 */
import { readKey, setTitle } from '@penmoss/model/note';
import { findKeyConflicts, parseNoteKey } from '@penmoss/core/keys';
import {
  applyPageDataBatch,
  collectionToCsv,
  PAGE_DATA_FILE,
  pageDataStats,
  PageDataError,
  readPageData,
  serializePageData,
  type PageDataSnapshot,
  type PageDataStats,
} from '@penmoss/model/page-data';
import {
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
import { MATCH_END, MATCH_START, type MeaningNote } from '@penmoss/core/search';
import { summarise } from '@penmoss/core/diff';
import { parseAttachmentPath, sniffFileType } from '@penmoss/core/attachments';
import { matchNoteRef, notebookTag, noteRefNamer, parseNoteRef } from '@penmoss/core/note-ref';
import type { PeriodKind } from '@penmoss/core/periodic';
import type { TagPromptNote } from '@penmoss/core/ai-description';
import type { DescribedTag } from '@penmoss/core/tags';
import { folderPath, folderSubtree, type SortMode } from '@penmoss/core/workspace';
import { matchesTaskFilter, type TaskKind, type TaskStatusFilter } from '@penmoss/core/tasks';
import { toggleTaskInDoc } from '@penmoss/model/tasks';
import {
  type GuidedChoice,
  type GuidedSource,
  type QueryJson,
  emptyBase,
  folderFilter,
  guidedBase,
} from '@penmoss/core/bases';
import type { BaseChange } from '@penmoss/model/base-edit';
import { type BaseScreen, LocalBases, checkedBaseYaml } from './bases';
import {
  applyPlan,
  baseConflict,
  incomingMarkdown,
  SETTABLE_PROPERTIES,
  planCreate,
  planEdit,
  unknownProperties,
  type EditOp,
} from '@penmoss/model/edit-engine';
import { bodyDelta, versionMarkdown } from '@penmoss/model/markdown';
import type { CommentChange, StatusFilter } from '@penmoss/model/comment-delivery';
import { setBody } from '@penmoss/model/history';
import { setFrontmatterTag, type TagChange } from '@penmoss/model/tags';
import { remapPropertyOptions, replaceProperties } from '@penmoss/model/properties';
import {
  cleanOptionValue,
  findOption,
  isChoiceType,
  optionValuesOf,
  PROPERTY_OPTION_COLOURS,
  PROPERTY_OPTION_LIMITS,
  PROPERTY_TYPES,
  propertyNameProblem,
  propertyRows,
  withOptions,
  type PropertyOption,
  type PropertyRow,
  type PropertyOptionColour,
  type PropertySchemaEntry,
  type PropertyType,
  type PropertyValue,
  type SettablePropertyType,
} from '@penmoss/core/properties';
import { isRecord } from '@penmoss/core/guards';
import {
  addPropertyOptions,
  readPropertySchema,
  noteFolderOf,
  readWorkspace,
  setPropertySchemaEntry,
} from '@penmoss/model/workspace';
import * as Y from '@y/y';
import { timeZoneOf } from '@penmoss/core/settings';
import {
  clockIn,
  fillNoteTemplate,
  findTemplate,
  hasPlaceholder,
  newNoteTitle,
  TEMPLATE_FOLDER_SETTING,
  templatesIn,
  type TemplateEntry,
} from '@penmoss/core/templates';
import { folderAndBelow, pickRandomNote } from '@penmoss/core/random-note';
import { mergeTemplateMeta, readTemplate } from '@penmoss/model/templates';
import {
  agentTemplateQuestions,
  fillForAgent,
  type AgentTemplateQuestion,
} from '@penmoss/plugins/template-fills';
import { readProperties } from '@penmoss/model/properties';
import { mergeNoteInto, retargetLinks, type MergePlace } from '@penmoss/model/note-composer';
import type { ActivityEntry } from '../agent-activity';
import type { GitNotebookEngine } from '../engine';
import type { GitHistory, GitVersion } from '../history';
import type { NotebookOps } from '../ops';
import type { AgentSession } from '../sessions';
import { isPurged } from '../purge';
import { LocalError, NoteCatalog, fail, type NoteInfo } from './catalog';
import { LocalComments } from './comments';
import { createNoteThread, markWaiting, type CommentTarget } from '@penmoss/model/comments';

/** The longest description a new item takes (New Page…'s Describe It). */
const MAX_DESCRIBE = 4000;
import { LocalFolders, type FolderPatch, type LocalFolder } from './folders';
import {
  LocalSearch,
  type LocalMeaning,
  type LocalSearchAnswer,
  type LocalSearchInput,
} from './search';
import { LocalPropertyChanges, type PropertyRenamed } from './property-changes';
import { LocalTags } from './tags';
import {
  LocalTransfer,
  type TakenBundle,
  type TransferBundle,
  type TransferItems,
} from './transfer';
import { LocalVersions, type ServedTo } from './versions';
import { LocalAttachments } from './attachments';
import { LocalNoteReader, type LocalNoteContent } from './note-content';
import { LocalSettings } from './settings';

export type { LocalNoteContent } from './note-content';
import { formatBytes } from '@penmoss/core/words';
import { ulid } from '@penmoss/core/ids';
import {
  importedBefore,
  MAX_NOTE_MARKDOWN_BYTES,
  newPropertyTypes,
  planObsidianImport,
  type ObsidianPlan,
  type Vault,
} from '@penmoss/core/obsidian';
import { obsidianBundle, readObsidianSource } from '@penmoss/model/obsidian';
import { noteExcerpt } from '@penmoss/core/note-text';

export { LocalError, type NoteInfo } from './catalog';
export type { FolderPatch, LocalFolder } from './folders';
export {
  coverageNotice,
  type LocalMeaning,
  type LocalSearchAnswer,
  type LocalSearchInput,
} from './search';
import { LocalBlocks, type NoteBlock } from './blocks';
export type { ServedTo } from './versions';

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

/** Exact title match, ignoring the case of A–Z only (SQLite NOCASE, A175). */
const nocase = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** What can be a template, or a random note: a note, or a journal note; never a base or an item. */
const TEMPLATE_KINDS: ReadonlySet<string> = new Set(['note', 'daily', 'weekly']);

export class LocalNotebook {
  private readonly notes: NoteCatalog;
  private readonly searcher: LocalSearch;
  private readonly tagger: LocalTags;
  private readonly properties: LocalPropertyChanges;
  private readonly folderer: LocalFolders;
  private readonly versioner: LocalVersions;
  private readonly comments: LocalComments;
  private readonly transfer: LocalTransfer;
  private readonly reader: LocalNoteReader;
  private readonly settingsOf: LocalSettings;
  private readonly files: LocalAttachments;
  private readonly blocks: LocalBlocks;
  private readonly bases: LocalBases;
  /** Idempotency keys of creates this process made (A135): key → note id, when. */
  private readonly creates = new Map<string, { id: string; at: number; ttl: number | null }>();

  constructor(
    readonly ops: NotebookOps,
    private readonly clock: () => number = Date.now,
    /**
     * Commits what this writer has now (G6's `save_version`): a sync, through the caller's checks.
     * Absent: a version is saved by the next sync.
     */
    commitNow?: () => Promise<void>,
    /**
     * Who this notebook is served to (#174 review): the apps (the person, by default), or the
     * CLI and `penmoss mcp`, which are agents' sides whatever the clone's writer is. Agent
     * activity is a person's: the CLI and MCP never read or undo it.
     */
    served: ServedTo = {},
  ) {
    this.notes = new NoteCatalog(ops);
    this.searcher = new LocalSearch(this.notes);
    this.tagger = new LocalTags(this.notes, (id, op) => this.edit(id, op, null));
    this.properties = new LocalPropertyChanges(this.notes);
    this.folderer = new LocalFolders(this.notes);
    this.versioner = new LocalVersions(this.notes, clock, commitNow, served);
    this.comments = new LocalComments(this.notes, clock);
    this.reader = new LocalNoteReader(this.notes, (id) => this.engine.replica.state.dirty[id] ?? 0);
    this.settingsOf = new LocalSettings(ops);
    this.files = new LocalAttachments(this.notes, ops, (id, op) => this.edit(id, op, null));
    this.blocks = new LocalBlocks(
      this.notes,
      ops,
      (id, op) => this.edit(id, op, null),
      (path) => this.files.attachmentAt(path),
    );
    this.bases = new LocalBases({
      notes: this.notes,
      clock,
      setProperties: (id, properties) =>
        this.edit(id, { op: 'properties', properties: properties }, null),
      move: (id, folderId) => this.move(id, folderId),
      createNote: (folderId, properties) =>
        this.create({ title: '', folderId, properties }).reply.id,
    });
    this.transfer = new LocalTransfer(
      this.notes,
      ops,
      (path) => this.attachmentAt(path),
      clock,
      () => ulid(clock()),
    );
  }

  /**
   * An attachment's bytes by its path (`attachments/<sha256>.<ext>`): kept on this device, else
   * read from the branch's head (another writer's), as a note shows it. Null when neither has it.
   */
  attachmentAt(path: string): Promise<Uint8Array | null> {
    return this.files.attachmentAt(path);
  }

  /**
   * A file a note links to (PEN-280), by the path its markdown gives (`attachments/<hash>.<ext>`,
   * any `../` before it): its bytes and type. Only the note's own files: `not_in_note` for another,
   * `attachment_missing` when no copy here or on the branch has it yet.
   */
  async readAttachment(id: string, path: string) {
    const { doc } = this.notes.requireNote(id);
    const parsed = parseAttachmentPath(path.trim().replace(/[?#].*$/, ''));
    if (!parsed) {
      throw new LocalError(
        400,
        'invalid_request',
        'path must be a file the note links to: attachments/<hash>.<ext>, as read_note shows it',
      );
    }
    const canonical = `attachments/${parsed.sha256}.${parsed.ext}`;
    if (!versionMarkdown(doc).includes(canonical)) {
      throw new LocalError(404, 'not_in_note', 'The note does not link to that file');
    }
    const bytes = await this.attachmentAt(canonical);
    if (!bytes) {
      throw new LocalError(
        404,
        'attachment_missing',
        'That file is not in this copy of the notebook yet',
      );
    }
    return { path: canonical, contentType: sniffFileType(bytes.subarray(0, 64)), bytes };
  }

  // --- duplicate, move and copy (PEN-217) ---

  /** Duplicate: a copy just after the note, "<title> (copy)". */
  duplicateNote(id: string) {
    return this.transfer.duplicate(id);
  }

  /** What crosses for these notes and folders, to take in here or in another notebook. */
  transferBundle(items: TransferItems): Promise<TransferBundle> {
    return this.transfer.bundle(items);
  }

  /** Takes a bundle in, into `folderId` (null: the top level), as new notes and folders. */
  takeBundle(
    bundle: TransferBundle,
    folderId: string | null,
    options: { readonly tags?: boolean } = {},
  ): Promise<TakenBundle> {
    return this.transfer.take(bundle, folderId, options);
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
      newId: () => ulid(this.clock()),
      before,
      ...(rootPath ? { rootPath } : {}),
      ...(options.progress ? { progress: options.progress } : {}),
    });
    const bundle = obsidianBundle(plan, { now: new Date(this.clock()) });
    const taken = await this.transfer.take(bundle, null);
    // `.obsidian/types.json`: a type for each property the notebook doesn't type yet.
    for (const [name, type] of newPropertyTypes(plan, readPropertySchema(this.workspace))) {
      setPropertySchemaEntry(this.workspace, name, { type });
    }
    return { plan, taken };
  }

  /** After a move into another notebook: the originals to Trash here. */
  removeTransferred(items: TransferItems) {
    return this.transfer.remove(items);
  }

  /** Copies notes and folders within this notebook, into `folderId`. */
  async copyItems(
    items: TransferItems,
    folderId: string | null,
    options: { readonly tags?: boolean } = {},
  ): Promise<TakenBundle & { bundle: TransferBundle }> {
    const bundle = await this.transfer.bundle(items);
    return { ...(await this.transfer.take(bundle, folderId, options)), bundle };
  }

  get engine(): GitNotebookEngine {
    return this.ops.engine;
  }

  private get workspace(): Y.Doc {
    return this.ops.workspace;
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

  // --- what the notes are ---

  /**
   * What the notes API knows of one note held here, registered or not (an app's own copy, made
   * before it is filed): its title, text, tags, links and when it changed. Null for a note this
   * device does not hold, or one deleted for good. The Android app's local notes server reads
   * its index rows from this (A874).
   */
  describe(
    id: string,
    /** Where the registry files it, when the caller read the registry already. */
    folderId?: string | null,
  ): Readonly<NoteInfo> | null {
    if (isPurged(this.workspace, id)) return null;
    // The one note's entry, never the whole registry: a batch describing every note of a
    // notebook of 10,000 read it whole for each, two thirds of 41 s (PEN-298).
    const filed = folderId !== undefined ? folderId : noteFolderOf(this.workspace, id);
    return this.notes.info(id, filed);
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
    for (const id of this.notes.heldIds()) {
      const summary = this.ops.engine.replica.summary(id);
      if (summary?.key !== target) continue;
      if (summary.deleted) trashed.push(id);
      else live.push(id);
    }
    return live.length > 0 ? live.sort() : trashed.sort();
  }

  /** Live notes whose sequential key matches `key` (exact canonical form). */
  notesByKey(key: string): ReadonlyArray<{ id: string; title: string; updatedAt: number }> {
    return this.notes
      .live()
      .filter((note) => note.key === key)
      .map((note) => ({ id: note.id, title: note.title, updatedAt: note.updatedAt }));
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
    const id = matchNoteRef(parsed.note, this.notes.heldIds());
    if (id === null) throw new LocalError(404, 'not_found', 'No such note');
    return id;
  }

  /** A note's version now, for a listing (PEN-283): see `NoteCatalog.version`. */
  versionOf(id: string): number {
    return this.notes.version(id);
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
    const held = this.notes.heldIds();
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
    const note = this.notes.live().find((each) => each.id === id);
    if (!note) return null;
    return {
      id: note.id,
      ...(note.key ? { key: note.key } : {}),
      title: note.title,
      tags: note.tags,
      description: note.agentDescription,
      excerpt: noteExcerpt(note.text),
      updatedAt: note.updatedAt,
    };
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

  /** Whether this notebook holds the note (by id or sequential key): how one server finds its notebook. */
  holdsNote(id: string): boolean {
    if (this.notes.heldIds().includes(id)) return true;
    const key = parseNoteKey(id);
    return key ? this.notesWithKey(key.key).length > 0 : false;
  }

  /** Whether this notebook has the folder. */
  holdsFolder(id: string): boolean {
    return this.notes.folder(id) !== undefined;
  }

  /** Names this notebook's notes by their short references (PEN-69), for one list. */
  refNamer(): (id: string) => string {
    const own = this.notebookId;
    return own === null ? (id) => id : noteRefNamer(own, this.notes.heldIds());
  }

  // --- notes ---

  /** `GET /api/notes`: the most recently edited, or the notes with exactly a title. */
  listNotes(input: { readonly title?: string; readonly limit?: number; readonly items?: boolean }) {
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 5_000);
    let notes = this.notes.live({ items: input.items === true });
    if (input.title !== undefined) {
      const wanted = nocase(input.title.trim());
      notes = notes.filter((note) => nocase(note.title) === wanted);
    }
    notes.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1));
    return {
      notes: notes.slice(0, limit).map((note) => ({
        id: note.id,
        ...(note.key ? { key: note.key } : {}),
        title: note.title,
        kind: note.kind,
        period: note.period,
        excerpt: noteExcerpt(note.text),
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        seq: note.rev,
        tags: note.tags,
        description: note.agentDescription,
      })),
    };
  }

  /** `GET /api/notes/:id/content` (A121). */
  content(id: string): LocalNoteContent {
    return this.reader.content(id);
  }

  /** read_note's view (A150): the body or one section, at most `maxBytes` from `offset`. */
  view(
    id: string,
    options: { readonly heading?: string; readonly offset?: number; readonly maxBytes?: number },
  ) {
    return this.reader.view(id, options);
  }

  /**
   * `POST /api/notes` (T24): title, markdown (with optional frontmatter), tags and a folder.
   * The same key within its window answers the note it made (A135): status 200, changed false.
   */
  create(
    input: {
      readonly title?: string | undefined;
      readonly key?: string | null | undefined;
      readonly markdown?: string | undefined;
      readonly tags?: readonly string[] | undefined;
      readonly folderId?: string | null | undefined;
      /** Custom properties (PEN-208), besides any in the markdown's frontmatter. */
      readonly properties?: Readonly<Record<string, unknown>> | undefined;
    },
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
    const id = this.notes.op(() =>
      this.ops.createNote({
        title: plan.title,
        folderId,
        ...(input.key !== undefined ? { key: input.key } : {}),
      }),
    );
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
    const next = this.notes.op(() => this.ops.setNoteKey(id, targetKey));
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
    this.notes.op(() => this.ops.setFolderKeys(folderId, config));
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
    return this.notes.op(() => this.ops.migrateFolderKeys(folderId, options));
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
    if (entry.folderId !== folderId) this.notes.op(() => this.ops.move(id, folderId));
    return { id, folderId };
  }

  /** `POST /api/notes/:id/trash` (T42, A566). */
  trash(id: string) {
    this.notes.require(id);
    const result = this.notes.op(() => this.ops.trash(id));
    return {
      id,
      inTrash: true as const,
      alreadyInTrash: result.alreadyInTrash,
      deletedAt: new Date(result.deletedAt).toISOString(),
      folderId: result.folderId,
    };
  }

  /** `POST /api/notes/:id/restore`. */
  restore(id: string) {
    this.notes.require(id);
    const result = this.notes.op(() => this.ops.restore(id));
    return { id, restored: result.restored, folderId: result.folderId };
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
    const day = this.notes.op(() =>
      this.ops.daily({ kind, date: input.date ?? null, create: input.create ?? true }),
    );
    if (!day.exists)
      throw new LocalError(404, 'not_found', `No ${kind} note for ${day.period} yet`);
    return {
      ...this.content(day.id),
      kind,
      ...(kind === 'daily' ? { date: day.period } : { week: day.period }),
      timeZone: day.timeZone,
      created: day.created,
      ...(day.restoredFromTrash ? { restoredFromTrash: true } : {}),
    };
  }

  // --- templates and Note Composer (PEN-363, PEN-373) ---

  /** list_templates: the notes in the notebook's Templates folder and below, sorted. */
  templates(): { folderId: string | null; templates: TemplateEntry[] } {
    const setting = this.settingsOf.settings().settings[TEMPLATE_FOLDER_SETTING];
    const { folders, notes } = readWorkspace(this.workspace);
    const folderId =
      typeof setting === 'string' && folders.some((folder) => folder.id === setting)
        ? setting
        : null;
    if (!folderId) return { folderId: null, templates: [] };
    const titles = new Map(
      this.notes
        .live()
        .filter((note) => TEMPLATE_KINDS.has(note.kind))
        .map((note) => [note.id, note.title.trim() || 'Untitled']),
    );
    return {
      folderId,
      templates: templatesIn(folderId, folders, notes, (id) => titles.get(id) ?? null),
    };
  }

  /**
   * A template as a phone fills it (PEN-363): its title, its text as markdown, its tags, and its
   * properties (by name).
   */
  templateContent(id: string): {
    id: string;
    title: string;
    markdown: string;
    tags: string[];
    properties: Record<string, unknown>;
  } {
    if (!this.templates().templates.some((template) => template.id === id)) {
      throw new LocalError(404, 'template_not_found', 'No such template');
    }
    const { doc } = this.notes.requireNote(id);
    const content = readTemplate(doc);
    const properties: Record<string, unknown> = {};
    for (const property of readProperties(doc)) properties[property.name] = property.value;
    return {
      id,
      title: content.title,
      markdown: content.markdown,
      tags: [...content.tags],
      properties,
    };
  }

  /** A template's questions (Templater's `{{prompt:…}}`), which create_note's `answers` answer. */
  templateQuestions(id: string): AgentTemplateQuestion[] {
    return agentTemplateQuestions(readTemplate(this.notes.requireNote(id).doc).markdown);
  }

  /**
   * create_note's `template` (PEN-363): a new note from a template, filled as the apps fill it
   * ({{title}}, {{date}}, {{time}} and the rest, in the notebook's time zone, then Templater's,
   * its questions answered by `answers`), its tags and properties added (the call's own win), and
   * `markdown` after the template's text. `unanswered` names the questions left at their default.
   */
  createFromTemplate(
    template: string,
    input: Parameters<LocalNotebook['create']>[0],
    key: string | null = null,
    ttlMs: number | null = null,
    answers: Readonly<Record<string, string>> = {},
  ): { status: 200 | 201; reply: LocalEditReply; template: string; unanswered: string[] } {
    const found = findTemplate(this.templates().templates, template);
    if (!found) {
      throw new LocalError(
        404,
        'template_not_found',
        'No such template: list_templates gives the notebook\u2019s templates',
      );
    }
    const content = readTemplate(this.notes.requireNote(found.id).doc);
    const clock = clockIn(timeZoneOf(this.settingsOf.settings().settings), new Date(this.clock()));
    const title =
      input.title ??
      (hasPlaceholder(content.title)
        ? fillForAgent(newNoteTitle(content.title, { clock, title: '' }), clock, answers)
        : undefined);
    const filled = fillForAgent(
      fillNoteTemplate(content.markdown, { clock, title: title ?? '' }),
      clock,
      answers,
    );
    const unanswered = agentTemplateQuestions(`${content.title}\n${content.markdown}`)
      .map((question) => question.name)
      .filter((name) => answers[name] === undefined);
    const extra = input.markdown?.trim() ?? '';
    const made = this.create(
      {
        ...input,
        title,
        markdown: extra ? (filled.trim() ? `${filled.trimEnd()}\n\n${extra}` : extra) : filled,
      },
      key,
      ttlMs,
    );
    if (made.status === 201) {
      const doc = this.ops.note(made.reply.id)!;
      mergeTemplateMeta(doc, { tags: content.tags, properties: content.properties });
      return {
        ...made,
        reply: { ...made.reply, baseVersion: this.notes.remember(made.reply.id, doc) },
        template: found.id,
        unanswered,
      };
    }
    return { ...made, template: found.id, unanswered };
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

  /** random_note (PEN-373): any note, or one in a folder (and below) or with a tag (and below). */
  randomNote(
    input: {
      readonly folderId?: string | null;
      readonly tag?: string | null;
      /** The open note: another is picked while there is one (the apps' Open Random Note). */
      readonly except?: string | null;
    },
    random: () => number = Math.random,
  ): string | null {
    const { folders } = readWorkspace(this.workspace);
    if (input.folderId && !this.notes.folder(input.folderId)) {
      throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    const candidates = this.notes
      .live()
      .filter((note) => TEMPLATE_KINDS.has(note.kind))
      .map((note) => ({ id: note.id, folderId: note.folderId, tags: note.tags }));
    return pickRandomNote(
      candidates,
      {
        folders: input.folderId ? folderAndBelow(input.folderId, folders) : null,
        tag: input.tag ?? null,
        except: input.except ?? null,
      },
      random,
    );
  }

  // --- search, tags and links ---

  /** Gives search meaning (A1156), or takes it away (null: words only, as before). */
  useMeaning(meaning: LocalMeaning | null): void {
    this.searcher.useMeaning(meaning);
  }

  /** The live notes as meaning reads them (A1154): title and body sections, by revision. */
  meaningNotes(): MeaningNote[] {
    return this.searcher.meaningNotes();
  }

  /**
   * `GET /api/search` (A101, A1156). Without meaning: words only; hybrid, the default, falls back
   * to them and says so, and semantic is refused. With meaning: semantic answers by meaning, and
   * hybrid fuses the words' top 50 with meaning's (A1155), each saying how far indexing has got.
   */
  search(input: LocalSearchInput): Promise<LocalSearchAnswer> {
    return this.searcher.search(input);
  }

  /**
   * `GET /api/tags`: every tag with its note count (nested tags counted under their own), and
   * its description when it has one (PEN-68).
   */
  tags(): { tags: Array<{ name: string; notes: number; description?: string }> } {
    return this.tagger.tags();
  }

  /**
   * The properties the notebook's notes use (PEN-208): each name with the type most of its notes
   * give it and how many notes have it, by name. Add Property… suggests them on Android.
   */
  propertyNames(): { properties: Array<{ name: string; type: PropertyType; notes: number }> } {
    const seen = new Map<string, Map<PropertyType, number>>();
    for (const note of this.notes.live()) {
      for (const [name, type] of Object.entries(note.propertyTypes)) {
        const types = seen.get(name) ?? new Map<PropertyType, number>();
        types.set(type, (types.get(type) ?? 0) + 1);
        seen.set(name, types);
      }
    }
    return {
      properties: [...seen]
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([name, types]) => {
          const ranked = [...types].sort((a, b) => b[1] - a[1]);
          const notes = ranked.reduce((sum, [, count]) => sum + count, 0);
          return { name, type: ranked[0]![0], notes };
        }),
    };
  }

  /**
   * `get_property_schema` (PEN-267, B6): each property name the notebook gives a type, with a
   * Select's or Multi-select's options in order, their colours and how many notes hold each.
   */
  propertySchema(): {
    properties: Array<{
      name: string;
      type: SettablePropertyType;
      options?: Array<PropertyOption & { notes: number }>;
    }>;
  } {
    const schema = readPropertySchema(this.workspace);
    const live = this.notes.live();
    return {
      properties: Object.entries(schema)
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([name, entry]) => {
          if (!isChoiceType(entry.type)) return { name, type: entry.type };
          const uses = new Map<string, number>();
          for (const note of live) {
            const value = note.properties[name];
            if (value === undefined) continue;
            for (const each of new Set(optionValuesOf(value))) {
              uses.set(each, (uses.get(each) ?? 0) + 1);
            }
          }
          return {
            name,
            type: entry.type,
            options: (entry.options ?? []).map((option) => ({
              ...option,
              notes: uses.get(option.value) ?? 0,
            })),
          };
        }),
    };
  }

  /**
   * `set_property_schema` (PEN-267, B6): gives property `name` a type for the whole notebook, or
   * none (null). For a Select or Multi-select, `options` (in order) replace its options: one
   * renamed (`renames`, old → new) is renamed in every note that holds it, and one left out is
   * cleared from them, Trash included, as Edit Options… does. Without `options`, it keeps those
   * it has and gains the values its notes hold.
   */
  setPropertySchema(input: {
    readonly name: unknown;
    readonly type: unknown;
    readonly options?: unknown;
    readonly renames?: unknown;
  }): {
    name: string;
    type: SettablePropertyType | null;
    options?: PropertyOption[];
    notes: string[];
  } {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (propertyNameProblem(name) !== null)
      throw new LocalError(422, 'invalid_name', `“${name}” can’t be a property’s name`);
    if (input.type !== null && !(PROPERTY_TYPES as readonly unknown[]).includes(input.type)) {
      throw new LocalError(
        422,
        'invalid_type',
        `type is one of ${PROPERTY_TYPES.join(', ')}, or null`,
      );
    }
    const type = input.type as SettablePropertyType | null;
    const workspace = this.workspace;
    const current = readPropertySchema(workspace)[name];
    if (type === null) {
      setPropertySchemaEntry(workspace, name, null);
      return { name, type, notes: [] };
    }
    if (!isChoiceType(type)) {
      if (input.options !== undefined || input.renames !== undefined) {
        throw new LocalError(422, 'invalid_options', 'Only a select or multiselect has options');
      }
      setPropertySchemaEntry(workspace, name, { type });
      return { name, type, notes: [] };
    }
    const before = current?.options ?? [];
    let entry: PropertySchemaEntry;
    let renames: Record<string, string> = {};
    let deleted = new Set<string>();
    if (input.options === undefined) {
      if (input.renames !== undefined) {
        throw new LocalError(422, 'invalid_options', 'renames needs options, the list after them');
      }
      const held = this.notes.live().flatMap((note) => {
        const value = note.properties[name];
        return value === undefined ? [] : optionValuesOf(value);
      });
      entry = withOptions({ type, options: before }, held);
    } else {
      const options = readOptions(input.options, before);
      renames = readRenames(input.renames, before, options);
      const renamed = new Set(Object.keys(renames));
      deleted = new Set(
        before
          .map((option) => option.value)
          .filter((value) => !renamed.has(value) && !findOption(options, value)),
      );
      entry = { type, options };
    }
    setPropertySchemaEntry(workspace, name, entry);
    const notes: string[] = [];
    if (Object.keys(renames).length > 0 || deleted.size > 0) {
      for (const note of this.notes.all()) {
        const value = note.properties[name];
        if (value === undefined) continue;
        const held = optionValuesOf(value);
        if (!held.some((each) => deleted.has(each) || Object.hasOwn(renames, each))) continue;
        const doc = this.notes.require(note.id).doc;
        if (remapPropertyOptions(doc, name, renames, deleted)) notes.push(note.id);
      }
    }
    return {
      name,
      type,
      options: [...(readPropertySchema(workspace)[name]?.options ?? [])],
      notes,
    };
  }

  /**
   * `list_properties` (PEN-377): every custom property the live notes have, and each one the
   * schema names, with its type, how many notes have it and a choice's options.
   */
  listProperties(): { properties: PropertyRow[] } {
    return {
      properties: propertyRows(
        this.notes.live().map((note) => note.properties),
        readPropertySchema(this.workspace),
      ),
    };
  }

  /**
   * The notes that have property [name] (PEN-377), by title, for the phone's Properties screen,
   * whose store doesn't hold the notes' properties.
   */
  propertyNotes(input: { readonly name: unknown }): { notes: { id: string; title: string }[] } {
    const name = typeof input.name === 'string' ? input.name : '';
    const notes = this.notes
      .live()
      .filter((note) => note.kind !== 'base' && Object.hasOwn(note.properties, name))
      .map((note) => ({ id: note.id, title: note.title }));
    notes.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
    return { notes };
  }

  /**
   * `rename_property` (PEN-377): renames a property in every note that has it and every base that
   * names it, merging into a note's own `to` (see `LocalPropertyChanges`), with an undo id.
   */
  renameProperty(input: { readonly from: unknown; readonly to: unknown }): PropertyRenamed {
    return this.properties.renameProperty(input);
  }

  /** `delete_property` (PEN-377): removes a property from every note that has it, with an undo id. */
  deleteProperty(input: { readonly name: unknown }): {
    name: string;
    notes: string[];
    undo: string;
  } {
    return this.properties.deleteProperty(input);
  }

  /** Undo for the app's Rename… or Delete… of a property, while this notebook is open. */
  undoPropertyChange(undo: string): { notes: string[]; bases: string[] } {
    return this.properties.undoPropertyChange(undo);
  }

  /**
   * `describe_tags` (PEN-68): each tag with what it means, its note count (with nested tags) and
   * its parents' descriptions; every tag, or `wanted` and the tags nested under each.
   */
  describeTags(wanted?: readonly string[]): { tags: DescribedTag[] } {
    return this.tagger.describeTags(wanted);
  }

  /** Every live note as a tag's AI description reads it (A1677), newest first. */
  tagPromptNotes(): TagPromptNote[] {
    return this.tagger.promptNotes();
  }

  /** `GET /api/tags?tag=`: the notes with a tag or one nested under it, newest first. */
  tagged(tag: string, limit?: number) {
    return this.tagger.tagged(tag, limit);
  }

  /** `POST /api/tags/rename` (A125): at once here, in every note that has it (Trash too). */
  renameTag(input: { readonly from: string; readonly to: string; readonly merge?: boolean }) {
    return this.tagger.renameTag(input);
  }

  /**
   * Deletes a tag, and those nested under it, from every note that has it (Trash too, so a
   * restore never brings it back), at once here: a frontmatter tag goes, and an inline `#tag`
   * loses its `#` and keeps its word, so the sentence it was in still reads. The notes stay.
   */
  deleteTag(input: { readonly tag: string }) {
    return this.tagger.deleteTag(input);
  }

  /**
   * The app's tag changes (Android's Tags screen, PEN-216): renames, merges and deletes with the
   * Mac's Undo. See `LocalTags.changeTags`.
   */
  changeTags(changes: readonly TagChange[]) {
    return this.tagger.changeTags(changes);
  }

  /** Add Tag… and Remove Tag… on notes (PEN-311 item 1). */
  tagNotes(ids: readonly string[], tag: string, add: boolean) {
    return this.tagger.tagNotes(ids, tag, add);
  }

  /** Undo for `changeTags`, while this notebook is open. */
  undoTagChange(undo: string) {
    return this.tagger.undoTagChange(undo);
  }

  /** `get_backlinks`: the notes linking to a note, and those naming its title without a link. */
  backlinks(id: string) {
    return this.searcher.backlinks(id);
  }

  /** Unresolved links and attachments for Android's graph (PEN-379). */
  graphExtras() {
    return this.searcher.graphExtras();
  }

  // --- folders ---

  /**
   * Runs one view of a base (PEN-268, B4): its rows, groups and summaries, the rows paged. The
   * view is picked by name or id (the first when none is given); `thisId` is the note the base is
   * seen beside, else the base itself is `this`.
   */
  queryBase(input: {
    readonly id: string;
    readonly view?: string;
    readonly offset?: number;
    readonly limit?: number;
    readonly thisId?: string;
  }): QueryJson & { readonly base: { readonly id: string; readonly title: string } } {
    return this.bases.query(input);
  }

  /** A base's screen for one view (PEN-271): what Android's Compose screen draws. */
  baseScreen(input: {
    readonly id: string;
    readonly view?: string;
    readonly offset?: number;
    readonly limit?: number;
  }): BaseScreen {
    return this.bases.screen(input);
  }

  /** A plugin's layout of a base's view (PEN-376): its rows, for the phone's plugin frame. */
  baseLayout(input: Parameters<LocalBases['layout']>[0]) {
    return this.bases.layout(input);
  }

  /** A base in a note (PEN-375): what an embed or a ```base block shows. */
  baseEmbed(input: Parameters<LocalBases['embed']>[0]) {
    return this.bases.embed(input);
  }

  /** One change to a base (PEN-271, B13): a view's tools, the view tabs, Base Settings. */
  changeBase(
    id: string,
    change: BaseChange | { readonly op: 'renameBase'; readonly title: string },
  ): { readonly view: string | null } {
    return this.bases.change(id, change);
  }

  /** Add Formula…'s check as you type. */
  checkBaseFormula(input: {
    readonly id: string;
    readonly view?: string;
    readonly name: string;
    readonly expression: string;
  }) {
    return this.bases.checkFormula(input);
  }

  /** A view's rows as a Markdown table or CSV. */
  exportBase(input: {
    readonly id: string;
    readonly view?: string;
    readonly format: 'markdown' | 'csv';
    readonly offset?: number;
    readonly limit?: number;
  }) {
    return this.bases.export(input);
  }

  /** New Note in a base's view, or in a Board's lane. */
  newNoteInBase(input: {
    readonly id: string;
    readonly view?: string;
    readonly lane?: PropertyValue;
  }) {
    return this.bases.newNote(input);
  }

  /** A Board's card moved to another lane. */
  moveBaseCard(input: {
    readonly id: string;
    readonly view?: string;
    readonly note: string;
    readonly lane: PropertyValue;
  }) {
    return this.bases.moveCard(input);
  }

  /** A base row's cell set (null clears it). */
  setBaseCell(input: {
    readonly note: string;
    readonly name: string;
    readonly value: PropertyValue | null;
  }) {
    return this.bases.setCell(input);
  }

  /** `GET /api/folders`: a folder's subfolders and notes in app order (by id or path). */
  listFolder(input: { readonly folderId?: string; readonly path?: string }, limit?: number) {
    return this.folderer.listFolder(input, limit);
  }

  /**
   * New Base (PEN-27, B2): a base with one Table in `folderId` (null: the top level), filtered to
   * that folder's notes, as the Mac's New Base makes it; or, with `guided`, the base Guided New
   * Base's steps chose (PEN-274). Returns its id.
   */
  createBase(input: {
    readonly folderId: string | null;
    readonly title?: string;
    readonly yaml?: string;
    readonly guided?: GuidedChoice;
  }): string {
    const folderId = input.folderId;
    const path =
      folderId === null ? null : folderPath(readWorkspace(this.ops.workspace).folders, folderId);
    if (folderId !== null && path === null) {
      throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    const base = input.guided
      ? guidedBase(input.guided, ulid(this.clock()))
      : emptyBase(ulid(this.clock()), path ? folderFilter(path) : undefined);
    const title = input.title?.replace(/[\r\n]+/g, ' ').trim() ?? '';
    // A file that can't be a base is refused before anything is made.
    if (input.yaml !== undefined) checkedBaseYaml(input.yaml, () => '');
    const id = this.notes.op(() => this.ops.createNote({ title, folderId, kind: 'base', base }));
    if (input.yaml !== undefined) this.bases.writeYaml(id, input.yaml);
    return id;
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
      return this.notes.op(() => {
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
      });
    } catch (error) {
      if (error instanceof ItemFileError)
        throw new LocalError(400, 'invalid_request', error.message);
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
        new Map(readItemFiles(of).map((file) => [file.path, JSON.stringify(file)]));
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
    if (path === PAGE_DATA_FILE) {
      const serialized = serializePageData(doc);
      if (serialized !== null) return serialized;
    }
    const text = readItemText(doc, path);
    if (text === null)
      throw new LocalError(404, 'file_not_found', `The item has no text file “${path}”`);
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
    const before = readItemText(doc, path);
    checkPath(path);
    this.checkItemBase(id, doc, [path], baseVersion);
    itemWrite(() => writeItemText(doc, path, text));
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
    const gone = paths.filter((path) => files[path] === null && !have.has(path));
    if (gone.length > 0) {
      throw new LocalError(
        404,
        'file_not_found',
        `The item has no file ${gone.join(', ')} to remove`,
      );
    }
    this.checkItemBase(id, doc, paths, baseVersion);
    const out = {
      created: [] as string[],
      changed: [] as string[],
      removed: [] as string[],
      same: [] as string[],
    };
    itemWrite(() =>
      doc.transact(() => {
        for (const path of paths) {
          const text = files[path]!;
          if (text === null) {
            deleteItemFile(doc, path);
            out.removed.push(path);
            continue;
          }
          const before = readItemText(doc, path);
          writeItemText(doc, path, text);
          (before === null ? out.created : before === text ? out.same : out.changed).push(path);
        }
      }),
    );
    return out;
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
    const text = readItemText(doc, path);
    if (text === null)
      throw new LocalError(404, 'file_not_found', `The item has no text file “${path}”`);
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
    itemWrite(() => writeItemText(doc, path, next));
    return edit.all ? count : 1;
  }

  /** Removes an item's file, or `file_not_found`. */
  deleteItemFile(id: string, kind: string, path: string, baseVersion: number | null = null): void {
    const { doc } = this.itemOf(id, kind, true);
    this.checkItemBase(id, doc, [path], baseVersion);
    if (!deleteItemFile(doc, path)) {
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
    itemWrite(() => renameItemFile(doc, from, to));
  }

  /** Renames a plugin's item (PEN-296): a note's title is its editor's, an item's is this. */
  renameItem(id: string, title: string): void {
    const doc = this.notes.op(() => this.ops.requireNote(id));
    if (!isItem(doc)) throw new LocalError(422, 'not_item', 'That is no plugin item');
    const clean = title.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) throw new LocalError(400, 'invalid_request', 'A name needs at least one character');
    setTitle(doc, clean);
  }

  /** Lists tasks across live notes in this notebook (`list_tasks`, PEN-214). */
  listTasks(
    input: {
      readonly folderId?: string | null;
      readonly status?: TaskStatusFilter;
      readonly query?: string;
      readonly limit?: number;
    } = {},
  ): {
    readonly tasks: readonly {
      readonly noteId: string;
      readonly shortId: string;
      readonly noteTitle: string;
      readonly noteKey: string | null;
      readonly folderId: string | null;
      readonly updatedAt: number;
      readonly index: number;
      readonly kind: TaskKind;
      readonly checked: boolean;
      readonly text: string;
      readonly heading?: string;
    }[];
    readonly total: number;
    readonly truncated: boolean;
  } {
    const status = input.status ?? 'open';
    let allowedFolders: ReadonlySet<string> | null = null;
    if (input.folderId !== undefined && input.folderId !== null) {
      if (!this.notes.folder(input.folderId)) {
        throw new LocalError(404, 'not_found', 'No such folder');
      }
      allowedFolders = folderSubtree(this.notes.folders(), input.folderId);
    }
    const namer = this.refNamer();
    const notes = this.notes
      .live()
      .filter((note) => {
        if (input.folderId === null) return note.folderId === null;
        if (allowedFolders) return note.folderId !== null && allowedFolders.has(note.folderId);
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));

    const all: Array<{
      noteId: string;
      shortId: string;
      noteTitle: string;
      noteKey: string | null;
      folderId: string | null;
      updatedAt: number;
      index: number;
      kind: TaskKind;
      checked: boolean;
      text: string;
      heading?: string;
    }> = [];

    for (const note of notes) {
      for (const task of note.tasks) {
        if (
          !matchesTaskFilter({ ...task, noteTitle: note.title }, { status, query: input.query })
        ) {
          continue;
        }
        all.push({
          noteId: note.id,
          shortId: namer(note.id),
          noteTitle: note.title,
          noteKey: note.key,
          folderId: note.folderId,
          updatedAt: note.updatedAt,
          index: task.index,
          kind: task.kind,
          checked: task.checked,
          text: task.text,
          ...(task.heading ? { heading: task.heading } : {}),
        });
      }
    }

    const limit =
      input.limit !== undefined ? Math.max(1, Math.min(500, Math.floor(input.limit))) : 200;
    const tasks = all.slice(0, limit);
    return { tasks, total: all.length, truncated: all.length > limit };
  }

  /** Conflict-safe inline toggle of a task in one note (`toggle_task`, PEN-214). */
  toggleTask(
    id: string,
    input: {
      readonly index: number;
      readonly checked?: boolean;
      readonly expectedText?: string;
    },
  ): {
    readonly id: string;
    readonly shortId: string;
    readonly toggled: boolean;
    readonly index: number;
    readonly checked: boolean;
    readonly text: string;
  } {
    const { doc } = this.notes.requireNote(id);
    if (!Number.isInteger(input.index) || input.index < 0) {
      throw new LocalError(400, 'invalid_request', 'Task index must be a non-negative integer');
    }
    const result = toggleTaskInDoc(doc, {
      index: input.index,
      ...(input.checked !== undefined ? { checked: input.checked } : {}),
      ...(input.expectedText !== undefined ? { expectedText: input.expectedText } : {}),
    });
    if (!result.toggled && result.kind === undefined) {
      throw new LocalError(404, 'not_found', 'No matching task at that index');
    }
    return {
      id,
      shortId: this.refNamer()(id),
      toggled: result.toggled,
      index: result.index,
      checked: result.checked,
      text: result.text,
    };
  }

  /** Guided New Base's steps for a source (PEN-274): folders, tags, properties, lanes, name. */
  guideNewBase(source: GuidedSource, choice?: GuidedChoice) {
    return this.bases.guide(source, choice);
  }

  /** The notebook's bases (`list_bases`): each one's title, folder, file and views. */
  listBases(input: { readonly folderId?: string | null } = {}) {
    return this.bases.list(input);
  }

  /** A base's title, folder, file and views. */
  aboutBase(id: string) {
    return this.bases.about(id);
  }

  /** A base's whole definition, as JSON and as its `.base` file's YAML (`read_base`). */
  readBaseFile(id: string) {
    return this.bases.read(id);
  }

  /** A base's YAML, changes and title at once, all or none (`update_base`). */
  updateBase(
    id: string,
    input: {
      readonly yaml?: string;
      readonly changes?: readonly BaseChange[];
      readonly title?: string;
    },
  ): void {
    this.bases.update(id, input);
  }

  /** `POST /api/folders`: idempotent by id, and with `reuseName` by name under the parent. */
  createFolder(input: {
    readonly id: string;
    readonly name: string;
    readonly parentId: string | null;
    readonly reuseName?: boolean;
  }): { status: 200 | 201; folder: LocalFolder } {
    return this.folderer.createFolder(input);
  }

  /** `PATCH /api/folders/:id`: rename, move, sort or reorder, with `expected…` preconditions. */
  patchFolder(id: string, patch: FolderPatch): LocalFolder {
    return this.folderer.patchFolder(id, patch);
  }

  /** `PATCH /api/folders/root`: the top level's sort order. */
  patchRoot(sortMode: SortMode) {
    return this.folderer.patchRoot(sortMode);
  }

  /** `DELETE /api/folders/:id`: the folder and its subfolders to Trash; their notes move up. */
  /** Merge Them on a folder name clash (PEN-311 item 10). */
  mergeFolder(sourceId: string, targetId: string) {
    return this.folderer.mergeFolder(sourceId, targetId);
  }

  deleteFolder(id: string, trashNotes: readonly string[] = []) {
    return this.folderer.deleteFolder(id, trashNotes);
  }

  // --- settings and attachments ---

  /** `GET /api/settings`: the notebook's own (A827). */
  settings(): { settings: Record<string, unknown> } {
    return this.settingsOf.settings();
  }

  /** `PUT /api/settings` (A410): `{ set, base }`, refused when one changed since its base. */
  changeSettings(body: { readonly set?: unknown; readonly base?: unknown }) {
    return this.settingsOf.change(body);
  }

  /** `POST /api/notes/:id/attachments` (T42): stored for the next sync, which commits it (A828). */
  attach(input: {
    readonly id: string;
    readonly name: string;
    readonly data: string;
    readonly alt?: string;
    readonly heading?: string;
  }) {
    return this.files.attach(input);
  }

  // --- Plugin blocks in notes (PEN-296 T5) ---

  /** A note's blocks whose source has extension `ext`. */
  blocksIn(id: string, ext: string): NoteBlock[] {
    return this.blocks.blocksIn(id, ext);
  }

  /** A block's source text. */
  readBlock(id: string, ext: string, source: string) {
    return this.blocks.readBlock(id, ext, source);
  }

  /** A new block from its source, at the end of the note or of a heading's section. */
  createBlock(input: Parameters<LocalBlocks['createBlock']>[0]) {
    return this.blocks.createBlock(input);
  }

  /** A block's new source and picture. */
  updateBlock(input: Parameters<LocalBlocks['updateBlock']>[0]) {
    return this.blocks.updateBlock(input);
  }

  // --- History (G6, A831, A858): versions are the commits that touched a note's logs ---

  /** `GET /api/notes/:id/versions`: newest first, with what is not committed yet. */
  versions(id: string, limit?: number, summaries?: boolean): Promise<GitHistory> {
    return this.versioner.versions(id, limit, summaries);
  }

  /** What each of the note's versions at `commits` changed, by commit (`versions` without summaries). */
  versionSummaries(id: string, commits: readonly string[]): Promise<Record<string, string>> {
    return this.versioner.summariesOf(id, commits);
  }

  /** `GET /api/notes/:id/versions/:version`. */
  versionDetail(id: string, version: number, commit?: string) {
    return this.versioner.versionDetail(id, version, commit);
  }

  /**
   * `POST /api/notes/:id/versions` (`save_version`): commits the note as it is now. With nothing
   * changed since the latest version, that one is the answer (`saved: false`).
   */
  saveVersion(id: string): Promise<{ id: string; version: GitVersion | null; saved: boolean }> {
    return this.versioner.saveVersion(id);
  }

  /** `POST /api/notes/:id/versions/:version/restore` (A80): its content back, as a new change. */
  restoreVersion(id: string, version: number, commit?: string) {
    return this.versioner.restoreVersion(id, version, commit);
  }

  /**
   * `POST /api/notes/:id/versions/:version/revert` (A81): undoes what that commit changed in the
   * note, keeping every later edit; overlaps are reported as conflicts and left as they are.
   */
  revertVersion(id: string, version: number, commit?: string) {
    return this.versioner.revertVersion(id, version, commit);
  }

  // --- agent activity (#172, A920) ---

  /** `GET /api/agent-activity`: agents' folder, note-place and settings changes, newest first. */
  agentActivity(): Promise<{ entries: ActivityEntry[] }> {
    return this.versioner.agentActivity();
  }

  /** `POST /api/agent-activity/:id/undo`: as a change by this device's writer, or 409. */
  undoAgentActivity(id: number) {
    return this.versioner.undoAgentActivity(id);
  }

  // --- comment threads (T60, A1064) ---

  /** This clone's writer id: the comments' author, and who "sent to me" means (A1064). */
  get writerId(): string | null {
    return this.comments.writerId;
  }

  /** One note's threads, in document order (A777): `GET /api/notes/:id/comments`. */
  noteThreads(id: string, status?: StatusFilter) {
    return this.comments.noteThreads(id, status);
  }

  /**
   * Threads across the notebook (A775), newest change first, scanning its notes (no hub keeps an
   * index here): by status, and with `sentToMe` only those sent to this clone's writer. Notes in
   * Trash keep their threads (A770) but are not listed with the rest.
   */
  allThreads(input: {
    readonly status?: StatusFilter;
    readonly sentToMe?: boolean;
    readonly noteId?: string;
    readonly limit?: number;
  }) {
    return this.comments.allThreads(input);
  }

  /**
   * One thread with every comment. Read by the writer it was sent to, Ryan's newest comment is
   * marked seen (A1061), so this may write: the caller saves and syncs as after an edit.
   */
  readCommentThread(id: string, threadId: string) {
    return this.comments.readCommentThread(id, threadId);
  }

  /**
   * Changes a note's threads as this clone's writer (A775): checked and planned as an agent's
   * (`planCommentChange`), written in one change. A reply in a thread sent to this writer marks
   * it replied (A1061).
   */
  changeComments(id: string, change: CommentChange) {
    return this.comments.changeComments(id, change);
  }
}

/** Marks as the MCP tools give them: `**bold**` for U+0002 … U+0003 (A118). */
export const markdownMarks = (text: string): string =>
  text.replaceAll(MATCH_START, '**').replaceAll(MATCH_END, '**');

/** Title, tags, description and custom properties as set_properties sets them (A16, A73, A1656, PEN-208). */
export function propertiesOp(input: {
  readonly title?: unknown;
  readonly tags?: unknown;
  readonly description?: unknown;
  readonly properties?: unknown;
}): EditOp {
  const keys = Object.keys(input).filter((key) => input[key as keyof typeof input] !== undefined);
  const unknown = keys.filter((key) => !SETTABLE_PROPERTIES.includes(key));
  if (unknown.length > 0) fail(unknownProperties(unknown));
  return {
    op: 'properties',
    ...(typeof input.title === 'string' ? { title: input.title } : {}),
    ...(Array.isArray(input.tags) ? { tags: input.tags as string[] } : {}),
    ...(typeof input.description === 'string' ? { description: input.description } : {}),
    ...(isRecord(input.properties)
      ? { properties: input.properties as Readonly<Record<string, PropertyValue>> }
      : {}),
  };
}

/** `set_property_schema`'s options: each `{ value, colour? }`, in order, once. */
function readOptions(input: unknown, before: readonly PropertyOption[]): PropertyOption[] {
  if (!Array.isArray(input)) {
    throw new LocalError(422, 'invalid_options', 'options is a list of options, in order');
  }
  if (input.length > PROPERTY_OPTION_LIMITS.count) {
    throw new LocalError(
      422,
      'invalid_options',
      `A property has at most ${PROPERTY_OPTION_LIMITS.count} options`,
    );
  }
  const out: PropertyOption[] = [];
  for (const each of input) {
    const { value, colour } = (isRecord(each) ? each : {}) as {
      value?: unknown;
      colour?: unknown;
    };
    const text = typeof value === 'string' ? cleanOptionValue(value) : null;
    if (text === null) {
      throw new LocalError(422, 'invalid_options', 'Each option is { value } or { value, colour }');
    }
    if (findOption(out, text)) {
      throw new LocalError(422, 'invalid_options', `“${text}” is in options twice`);
    }
    if (colour !== undefined && !(PROPERTY_OPTION_COLOURS as readonly unknown[]).includes(colour)) {
      throw new LocalError(
        422,
        'invalid_options',
        `colour is one of ${PROPERTY_OPTION_COLOURS.join(', ')}`,
      );
    }
    const kept = findOption(before, text)?.colour;
    out.push({
      value: text,
      colour:
        (colour as PropertyOptionColour | undefined) ??
        kept ??
        PROPERTY_OPTION_COLOURS[out.length % PROPERTY_OPTION_COLOURS.length]!,
    });
  }
  return out;
}

/** `set_property_schema`'s renames: each an option it had, to one of the new options. */
function readRenames(
  input: unknown,
  before: readonly PropertyOption[],
  options: readonly PropertyOption[],
): Record<string, string> {
  if (input === undefined) return {};
  if (!isRecord(input)) {
    throw new LocalError(422, 'invalid_renames', 'renames maps an option’s old text to its new');
  }
  const out: Record<string, string> = {};
  for (const [from, to] of Object.entries(input)) {
    const old = findOption(before, from);
    const now = typeof to === 'string' ? findOption(options, to) : undefined;
    if (!old) throw new LocalError(422, 'invalid_renames', `“${from}” isn’t one of its options`);
    if (!now) {
      throw new LocalError(422, 'invalid_renames', `Rename “${from}” to one of options`);
    }
    if (old.value !== now.value) out[old.value] = now.value;
  }
  return out;
}

/** An item's change, its refusals as the tools give them (PEN-296 T5). */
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
