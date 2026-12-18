/**
 * A git notebook's notes, inside the engine page (T50 G7, A874), as the app's Kotlin calls them:
 * one named operation per `PenmossApi` method, over the engine's channel (T9 of PEN-219, A1753).
 * So Room, the sync engine, the note screens, the Senders and the editor work for a git notebook,
 * and Kotlin still never reads Yjs (A11).
 *
 * - `tree`, `changes` and `batch` answer from the engine's replica: the tree from the
 *   WorkspaceDoc, each note's index row from its doc, and its content as Yjs updates. Uploads are
 *   taken in as local changes (`adopt`, A851), saved before the answer, and pushed once edits
 *   settle. Each note's change clock is its replica `rev` seen here, so whatever a sync brought (a
 *   push that failed after its fetch included) reaches the phone at its next pass, after a crash
 *   too: the revs are saved with the replica (A859's delivery rule).
 * - The rest answer through `LocalNotebook` (the CLI's local notes API), with the shapes the phone
 *   reads. Delete for good and History's restore ask the phone's owner first, in the app's own
 *   words (A877).
 *
 * The epoch (A1735) is the engine store's own: a store made afresh (its data lost) has a new one,
 * so every copy on the phone is replaced from git instead of being merged into nothing.
 */
import { isPluginKind } from '@penmoss/model/item';
import { type UnpackedPlugin, unpackPlugin } from '@penmoss/git-notebook/plugin-archive';
import {
  describeRegistry,
  installClash,
  originVersion,
  parseOrigin,
  type PluginOrigin,
  pluginAdds,
  pluginAsks,
  PluginRegistry,
  SHIPPED,
  SHIPPED_TEMPLATES,
  templateFiles,
  pageBaseOf,
  parseStates,
  foldersToCopy,
  type NotebookPluginSource,
} from '@penmoss/plugins';
import type { PropertyValue } from '@penmoss/core/properties';
import { isNotebookSetting } from '@penmoss/core/settings';
import {
  isPurged,
  isUpdate,
  markPurged,
  markRecoveredFrom,
  purgedIds,
  unmarkPurged,
  type GitNotebookEngine,
  type NotebookOps,
} from '@penmoss/git-notebook';
import {
  bundleFromJson,
  bundleToJson,
  LocalError,
  type LocalNotebook,
  type TransferItems,
} from '@penmoss/git-notebook/local';
import { effectiveParents, keyBetween, compareOrder } from '@penmoss/core/workspace';
import { textHash } from '@penmoss/core/mirror';
import { isTimeZone, todayIn } from '@penmoss/core/periodic';
import {
  isDeleted,
  isoWithOffset,
  readIdentity,
  readKey,
  readTitle,
  readTrashInfo,
  setDeleted,
  setKey,
} from '@penmoss/model/note';
import { NOTE_ROOT } from '@penmoss/model/replica';
import { SAMPLE_DRAWING_SCENE, SAMPLE_DRAWING_SVG, sampleNotes } from '@penmoss/model/sample-notes';
import { isActive, offeredSessions, readAgentSessions } from '@penmoss/model/agent-sessions';
import { ulid } from '@penmoss/core/ids';
import {
  fallbackFolder,
  inboxFolder,
  moveNote,
  readFolderTrash,
  deviceSettings,
  readWorkspace,
  registerNote,
  mergedSettings,
  addPropertyOptions,
  raiseFolderKeyFloor,
  readPropertySchema,
  readTagDescriptions,
  setFolderAiDescription,
  setTagDescription,
  writeSetting,
} from '@penmoss/model/workspace';
import {
  AI_DESCRIPTION_NOTEBOOK_SETTING,
  parseAiSetting,
  type AiSetting,
} from '@penmoss/core/ai-description';
import type { NotebookDescriber } from './describer';
import { phoneThreads } from '../comments-view';
import type { TagDescriber } from './tag-describer';
import { normaliseTag } from '@penmoss/core/tags';
import { parseGuidedChoice, parseGuidedSource } from '@penmoss/core/bases';
import { parseMarkdown } from '@penmoss/core';
import { appendCapture, captureTime, splitCapture } from '@penmoss/model/capture';
import { setProperty } from '@penmoss/model/properties';
import { mirrorMarkdown, readNoteState } from '@penmoss/model/markdown';
import { fromBase64, toBase64 } from 'lib0/buffer';
import * as Y from '@y/y';
import { capNoteText, noteExcerpt } from '@penmoss/core/note-text';
import { sha256Hex, sha256HexText } from '@penmoss/core/attachments';
import { MAX_COLOUR_GROUPS } from '@penmoss/ui/graph/model';
import { displayTitle } from '@penmoss/core/titles';
import { copyNote } from '@penmoss/model/records';

/** One of the app's calls (A1753): its operation, its arguments, and the bytes of an upload. */
export interface NotebookCall {
  /** `PenmossApi`'s method: `tree`, `moveNote`, `putAttachment`… */
  readonly op: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly bytes: Uint8Array | null;
}

/**
 * The answer: its value (and an attachment's bytes), or a refusal, which the app reads as an
 * `ApiException` with its status and code (and a refused settings change's keys and settings).
 */
export type NotebookAnswer =
  | { readonly ok: true; readonly value: unknown; readonly bytes?: Uint8Array }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
      readonly [detail: string]: unknown;
    };

/** What the server needs from the engine host and the app. */
export interface ServerHooks {
  /** A change was made here: the replica is saved before the answer, and pushed once settled. */
  changed(): Promise<void>;
  /**
   * Delete for good (A828, A855): the app's owner check, naming the note from the branch. Throws
   * (`not_confirmed`) when the person did not confirm.
   */
  confirmPurge(noteId: string): Promise<void>;
  /** History's restore or revert (A877): the owner check first, as for Delete for good. */
  confirmRestore(noteId: string, version: number, revert: boolean): Promise<void>;
  /** The device's name, as Trash says who moved a note there. */
  readonly label: string;
  readonly now: () => number;
  /**
   * A sync has landed since the page opened (T60, A1077): the WorkspaceDoc's sessions are as
   * fresh as the repository's, so a session missing from them is gone. False when not given.
   */
  readonly synced?: () => boolean;
}

/** The server's bookkeeping, saved with the engine's store (`android:server`). */
export interface ServerState {
  /** The engine store's epoch (A1735): new when the store is made afresh. */
  readonly epoch: string;
  /** The latest clock given to a change. */
  readonly clock: number;
  /** Each note's replica `rev` as last listed, and the clock it was listed at. */
  readonly notes: Readonly<Record<string, { readonly rev: number; readonly clock: number }>>;
  /** Notes deleted for good, as tombstones (`purged` rows), by the clock they were listed at. */
  readonly gone: Readonly<Record<string, number>>;
  /** Captures taken in (T34): capture id → note id, so a retry adds nothing. */
  readonly captures: Readonly<Record<string, { readonly noteId: string; readonly at: number }>>;
}

export const SERVER_STATE_KEY = 'android:server';

/** Rows per `/sync/changes` page (the server's page size). */
const CHANGES_PAGE = 200;
/** Notes per `/sync/batch` request (the server's limit). */
const BATCH_MAX_NOTES = 50;
/** Uploads per note in one request (the server's `BATCH_MAX_UPDATES`). */
const BATCH_MAX_UPDATES = 200;
/** Captures remembered for retries. */
const MAX_CAPTURES = 2_000;
const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const FOLDER_ID = /^[0-9A-Z]{26}$/;
/** A body's text field, or empty when it is not text. */
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

const CAPTURE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A capture's Inbox note id: the capture's own when it is a ULID, else one made from its SHA-256. */
export async function captureNoteId(captureId: string): Promise<string> {
  if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(captureId)) return captureId;
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`penmoss-capture:${captureId}`)),
  );
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of digest) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < 26) {
      out += CROCKFORD[(value >> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length === 26) break;
  }
  // A ULID's first character is 0–7 (48 bits of time).
  return CROCKFORD[CROCKFORD.indexOf(out[0]!) & 7] + out.slice(1);
}
const SHA256 = /^[0-9a-f]{64}$/;

/** At most this many settings in one change, as `putSettings`. */
const DEVICE_SETTINGS_PER_CHANGE = 50;
const SETTING_KEY = /^[A-Za-z0-9._-]{1,200}$/;

const EPOCH_MISMATCH = 'Epoch mismatch';
const GONE = 'Gone';

type Body = Record<string, unknown>;

const done = (value: unknown): NotebookAnswer => ({ ok: true, value });

const refusal = (
  status: number,
  code: string,
  message: string,
  extra: Body = {},
): NotebookAnswer => ({
  ...extra,
  ok: false,
  status,
  code,
  message,
});

function newEpoch(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `git-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function emptyState(epoch: string = newEpoch()): ServerState {
  return { epoch, clock: 0, notes: {}, gone: {}, captures: {} };
}

/** What became of one of Room's old copies (A886). */
export type RecoverAnswer =
  | { readonly status: 'later' }
  | { readonly status: 'done' }
  | { readonly status: 'recovered'; readonly id: string; readonly title: string };

export class LocalServer {
  private state: ServerState;
  /**
   * Room's copies from a store Android cleared (A886) wait here: an exchange of one from another
   * epoch is deferred, so Room keeps it, until the app has had the page bring back what git
   * lacks of it ([releaseOldCopy]) or there are none left ([endOldCopies]).
   */
  private holding = false;
  private readonly released = new Set<string>();
  /** AI Descriptions' describer (PEN-161): Describe Now and Describe Notes Now go through it. */
  private describer: NotebookDescriber | null = null;
  /**
   * The plugin Install from GitHub last previewed (PEN-296 T9), kept so `installPlugin` names it
   * by [staged] rather than the app sending the archive again.
   */
  private staged: {
    readonly token: string;
    readonly plugin: UnpackedPlugin;
    readonly origin: PluginOrigin;
  } | null = null;
  private stagedCount = 0;
  /** A tag's AI description (A1677): Generate AI Description and Generate All. */
  private tagDescriber: TagDescriber | null = null;

  constructor(
    private readonly engine: GitNotebookEngine,
    private readonly ops: NotebookOps,
    private readonly notebook: LocalNotebook,
    private readonly hooks: ServerHooks,
    state: ServerState,
    /** Saves the bookkeeping (beside the engine's store). */
    private readonly saveState: (state: ServerState) => Promise<void>,
  ) {
    this.state = state;
  }

  get epoch(): string {
    return this.state.epoch;
  }

  /** At open: Room holds notes of these epochs; any but this store's are held (A886). */
  holdOldCopies(epochs: readonly string[]): void {
    this.holding = epochs.some((epoch) => epoch !== this.state.epoch);
  }

  /** The app is done with Room's old copy of `noteId`: Room's exchange of it goes ahead. */
  releaseOldCopy(noteId: string): void {
    this.released.add(noteId);
  }

  useDescriber(describer: NotebookDescriber | null, tags: TagDescriber | null = null): void {
    this.describer = describer;
    this.tagDescriber = tags;
  }

  /** No old copy waits any more. */
  endOldCopies(): void {
    this.holding = false;
    this.released.clear();
  }

  get current(): ServerState {
    return this.state;
  }

  private get workspace(): Y.Doc {
    return this.engine.replica.workspace;
  }

  /** Answers one of the app's calls; never throws (a failure is a refusal saying what went wrong). */
  async call(call: NotebookCall): Promise<NotebookAnswer> {
    try {
      return await this.operate(call.op, call.args, call.bytes);
    } catch (error) {
      if (error instanceof LocalError) {
        return refusal(error.status, error.code, error.message, error.details ?? {});
      }
      const coded = error as { status?: unknown; code?: unknown; message?: unknown };
      if (typeof coded?.status === 'number' && typeof coded.code === 'string') {
        return refusal(
          coded.status,
          coded.code,
          typeof coded.message === 'string' ? coded.message : coded.code,
        );
      }
      return refusal(500, 'error', error instanceof Error ? error.message : String(error));
    }
  }

  /** Runs a change alone (never beside a sync's build) and saves it before answering. */
  private async write<T>(change: () => T | Promise<T>): Promise<T> {
    return this.engine.exclusive(async () => {
      const result = await change();
      await this.hooks.changed();
      return result;
    });
  }

  /**
   * Every session the WorkspaceDoc lists (A1076): Send to…'s (`offered`, seen this week) first,
   * running ones (`active`) before them, then the rest, as `offeredSessions` orders them.
   */
  private agentSessions() {
    const now = this.hooks.now();
    const offered = offeredSessions(this.workspace, now);
    const keys = new Set(offered.map((each) => each.key));
    const rest = readAgentSessions(this.workspace).filter((each) => !keys.has(each.key));
    return {
      now,
      synced: this.hooks.synced?.() ?? false,
      sessions: [...offered, ...rest].map((each) => ({
        key: each.key,
        writer: each.writer,
        label: each.label,
        name: each.name,
        host: each.host,
        startedAt: each.startedAt,
        lastSeen: each.lastSeen,
        active: isActive(each, now),
        offered: keys.has(each.key),
      })),
    };
  }

  /** One operation by its name (`PenmossApi`'s method), with its arguments. */
  private async operate(op: string, args: Body, bytes: Uint8Array | null): Promise<NotebookAnswer> {
    switch (op) {
      case 'tree':
        return done(this.tree(typeof args['since'] === 'string' ? args['since'] : null));
      case 'changes': {
        const since = args['since'] ?? 0;
        if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 0) {
          return refusal(400, 'invalid_request', 'since must be a clock value');
        }
        return done(await this.changes(since));
      }
      case 'batch':
        return this.batch(args);
      case 'capture':
        return done(await this.capture(args));
      // Web clips (PEN-213): Kotlin fetches the page (this page's CSP reaches nothing); here it is
      // read, and the note put together, with the code the Mac and the browser app run.
      case 'clipRead':
        return done(await clipRead(args, bytes));
      case 'clipCompose':
        return done(await clipCompose(args));
      case 'sampleNotes':
        return done(await this.sampleNotes());
      case 'dailyNote': {
        const reply = await this.write(() =>
          this.notebook.daily({
            period: args['period'] === 'weekly' ? 'weekly' : 'daily',
            ...(typeof args['date'] === 'string' ? { date: args['date'] } : {}),
          }),
        );
        return done({ id: reply.id, created: reply.created });
      }
      case 'trash':
        return done({ notes: this.trashList() });
      case 'folderTrash':
        return done({ folders: this.folderTrash() });
      case 'createFolder':
        return this.createFolder(args);
      case 'setNoteKey': {
        const id = args['id'];
        if (typeof id !== 'string' || !NOTE_ID.test(id)) {
          return refusal(400, 'invalid_request', 'id must be a note id');
        }
        const reassign = args['reassign'] === true;
        const key = args['key'];
        if (!reassign && key !== null && typeof key !== 'string') {
          return refusal(400, 'invalid_request', 'pass key (string or null) or reassign: true');
        }
        return done(
          await this.write(() =>
            this.notebook.setNoteKey(id, {
              ...(reassign ? { reassign: true } : { key: key as string | null }),
            }),
          ),
        );
      }
      case 'setFolderKeys': {
        const id = args['id'];
        if (typeof id !== 'string' || !FOLDER_ID.test(id)) {
          return refusal(400, 'invalid_request', 'id must be a folder id');
        }
        const prefix = args['prefix'] === undefined ? null : args['prefix'];
        if (prefix !== null && typeof prefix !== 'string') {
          return refusal(400, 'invalid_request', 'prefix must be a string or null');
        }
        const floor = typeof args['floor'] === 'number' ? args['floor'] : undefined;
        const inherit = typeof args['inherit'] === 'boolean' ? args['inherit'] : undefined;
        return done(
          await this.write(() =>
            this.notebook.setFolderKeys(id, {
              prefix,
              ...(floor !== undefined ? { floor } : {}),
              ...(inherit !== undefined ? { inherit } : {}),
            }),
          ),
        );
      }
      case 'migrateFolderKeys': {
        const id = args['id'];
        if (typeof id !== 'string' || !FOLDER_ID.test(id)) {
          return refusal(400, 'invalid_request', 'id must be a folder id');
        }
        const prefix = typeof args['prefix'] === 'string' ? args['prefix'] : undefined;
        const apply = args['apply'] === true;
        const run = () =>
          this.notebook.migrateFolderKeys(id, {
            ...(prefix !== undefined ? { prefix } : {}),
            apply,
          });
        return done(apply ? await this.write(run) : run());
      }
      // New Base (PEN-27): a base with one Table, filtered to its folder, as the Mac makes it;
      // with `choice` and `title`, the base Guided New Base's steps chose (PEN-274).
      case 'createBase': {
        const folderId = args['folderId'] ?? null;
        if (folderId !== null && typeof folderId !== 'string') {
          return refusal(400, 'invalid_request', 'folderId must be a folder id or null');
        }
        const guided = args['choice'] === undefined ? undefined : parseGuidedChoice(args['choice']);
        if (guided === null) return refusal(400, 'invalid_request', 'choice is not a base choice');
        const title = typeof args['title'] === 'string' ? args['title'] : undefined;
        return done({
          id: await this.write(() =>
            this.notebook.createBase({
              folderId,
              ...(guided ? { guided } : {}),
              ...(title !== undefined ? { title } : {}),
            }),
          ),
        });
      }
      // New <Kind>… (PEN-296): an item of a plugin's kind from its start (Pages' Blank), in a
      // folder or at the top level.
      case 'createItem': {
        const folderId = args['folderId'] ?? null;
        const kind = args['kind'];
        const ext = args['ext'];
        if (folderId !== null && typeof folderId !== 'string') {
          return refusal(400, 'invalid_request', 'folderId must be a folder id or null');
        }
        if (typeof kind !== 'string' || typeof ext !== 'string') {
          return refusal(400, 'invalid_request', 'kind and ext must be strings');
        }
        const start = (SHIPPED_TEMPLATES[kind] ?? [])[0];
        const title = typeof args['title'] === 'string' ? args['title'] : undefined;
        // New Page…'s Describe It (A1874): a thread on the item, sent to the session picked.
        const describe = typeof args['describe'] === 'string' ? args['describe'] : undefined;
        const target = targetOf(args['target']);
        if (args['target'] !== undefined && args['target'] !== null && !target) {
          return refusal(400, 'invalid_request', 'target must be a session to send to');
        }
        return done({
          id: await this.write(() =>
            this.notebook.createItem({
              folderId,
              kind,
              ext,
              files: start ? templateFiles(start) : {},
              ...(title !== undefined ? { title } : {}),
              ...(describe ? { describe: { body: describe, ...(target ? { target } : {}) } } : {}),
            }),
          ),
        });
      }
      // The notebook's plugins (PEN-296): the shipped ones and its .penmoss/plugins folders,
      // with this phone's state (kept by Kotlin, passed as `states`), as Settings and the item
      // screen show them. The rules are the web app's, from @penmoss/plugins.
      case 'plugins': {
        const states = parseStates(typeof args['states'] === 'string' ? args['states'] : null);
        const registry = new PluginRegistry(SHIPPED, await this.engine.notebookPlugins(), states);
        return done(describeRegistry(registry));
      }
      // Install from GitHub on the phone (PEN-296 T9): the app downloads the archive (its token
      // stays in Kotlin) and hands its bytes here, where the web's own code reads it.
      // `pluginPreview` says what it adds and asks (and, for an update, what it asks beyond what
      // it had), and keeps it as `staged`; `installPlugin` puts the staged plugin in the
      // notebook, pushed at once, or one from the archive again if this page has not kept it.
      case 'pluginPreview':
      case 'installPlugin': {
        let plugin: UnpackedPlugin;
        let origin: PluginOrigin;
        const staged = args['staged'];
        if (op === 'installPlugin' && typeof staged === 'string') {
          if (this.staged?.token !== staged) {
            return refusal(410, 'plugin_preview_gone', 'This preview is no longer here');
          }
          ({ plugin, origin } = this.staged);
        } else {
          const kind = args['kind'];
          const parsed = parseOrigin(typeof args['origin'] === 'string' ? args['origin'] : null);
          if (!bytes || (kind !== 'zip' && kind !== 'tar.gz') || !parsed) {
            return refusal(400, 'invalid_request', 'the archive, kind and origin are needed');
          }
          const unpacked = await unpackPlugin({ kind, bytes }, parsed);
          if (!unpacked.ok) return refusal(422, unpacked.error.reason, unpacked.error.message);
          plugin = unpacked.value;
          origin = parsed;
        }
        const states = parseStates(typeof args['states'] === 'string' ? args['states'] : null);
        const there = new PluginRegistry(SHIPPED, await this.engine.notebookPlugins(), states).get(
          plugin.manifest.id,
        );
        const clash = installClash(there, origin);
        if (clash) return refusal(409, 'plugin_clash', clash);
        const folder = there?.folder ?? plugin.manifest.id;
        if (op === 'installPlugin') {
          try {
            await this.engine.setPluginFolder(folder, plugin.files);
          } catch (error) {
            return refusal(
              409,
              'plugin_not_installed',
              error instanceof Error ? error.message : String(error),
            );
          }
          this.staged = null;
          return done({ id: plugin.manifest.id, folder });
        }
        const token = `${Date.now().toString(36)}-${++this.stagedCount}`;
        this.staged = { token, plugin, origin };
        const registered = {
          id: plugin.manifest.id,
          manifest: plugin.manifest,
          shipped: false,
          status: 'off' as const,
        };
        const asks = pluginAsks(registered);
        const before = there ? new Set(pluginAsks(there)) : null;
        return done({
          id: plugin.manifest.id,
          name: plugin.manifest.name,
          author: plugin.manifest.author,
          description: plugin.manifest.description,
          version: originVersion(origin),
          repo: origin.repo,
          adds: pluginAdds(registered),
          asks,
          more: before ? asks.filter((ask) => !before.has(ask)) : [],
          bytes: plugin.bytes,
          update: there !== undefined,
          staged: token,
        });
      }
      // A notebook plugin's files, for its frames on the phone (PEN-296 T4): each path inside its
      // folder with its bytes as base64. The app hands them to the plugin page unread.
      case 'pluginBundle': {
        const folder = args['folder'];
        if (typeof folder !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(folder)) {
          return refusal(400, 'invalid_request', 'folder must be a plugin folder');
        }
        const files = await this.engine.pluginBundle(folder);
        return done({ files: [...files].map(([path, bytes]) => [path, toBase64(bytes)]) });
      }
      // Same Plugins in Every Notebook (PEN-338): the primary's folders as read at its head; which
      // of them another notebook lacks or holds otherwise; and one put in it, pushed at once.
      case 'pluginSources':
        return done({ sources: await this.engine.notebookPlugins() });
      case 'pluginFoldersToCopy': {
        const from = Array.isArray(args['sources'])
          ? args['sources'].filter(
              (each): each is NotebookPluginSource =>
                !!each &&
                typeof each === 'object' &&
                typeof (each as NotebookPluginSource).folder === 'string' &&
                (typeof (each as NotebookPluginSource).manifest === 'string' ||
                  (each as NotebookPluginSource).manifest === null),
            )
          : [];
        return done({ folders: foldersToCopy(from, await this.engine.notebookPlugins()) });
      }
      case 'putPluginFolder': {
        const folder = args['folder'];
        const files = args['files'];
        if (typeof folder !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(folder)) {
          return refusal(400, 'invalid_request', 'folder must be a plugin folder');
        }
        if (!Array.isArray(files)) return refusal(400, 'invalid_request', 'files must be a list');
        const map = new Map<string, Uint8Array>();
        for (const each of files) {
          if (!Array.isArray(each) || typeof each[0] !== 'string' || typeof each[1] !== 'string') {
            return refusal(400, 'invalid_request', 'each file is [path, base64]');
          }
          map.set(each[0], fromBase64(each[1]));
        }
        try {
          await this.engine.setPluginFolder(folder, map);
        } catch (error) {
          return refusal(
            409,
            'plugin_not_copied',
            error instanceof Error ? error.message : String(error),
          );
        }
        return done({});
      }
      // Rename… on a plugin's item (PEN-296).
      case 'renameItem': {
        const id = args['id'];
        const title = args['title'];
        if (typeof id !== 'string' || typeof title !== 'string') {
          return refusal(400, 'invalid_request', 'id and title must be strings');
        }
        await this.write(() => this.notebook.renameItem(id, title));
        return done({});
      }
      // Remove… (PEN-296): a plugin's folder out of the notebook, pushed at once.
      case 'removePlugin': {
        const folder = args['folder'];
        if (typeof folder !== 'string')
          return refusal(400, 'invalid_request', 'folder must be a string');
        try {
          await this.engine.setPluginFolder(folder, null);
        } catch (error) {
          return refusal(
            409,
            'plugin_not_removed',
            error instanceof Error ? error.message : String(error),
          );
        }
        return done({});
      }
      // Guided New Base's steps (PEN-274): the folders, tags and, for the chosen notes, their
      // properties, lanes, picture and name, worked out as the Mac's dialog does.
      case 'guideNewBase': {
        const source = parseGuidedSource(args['source']);
        if (!source) return refusal(400, 'invalid_request', 'source is not a base source');
        const choice = args['choice'] === undefined ? undefined : parseGuidedChoice(args['choice']);
        if (choice === null) return refusal(400, 'invalid_request', 'choice is not a base choice');
        return done(this.notebook.guideNewBase(source, choice));
      }
      case 'setRootSortMode':
        return done(await this.write(() => this.notebook.patchRoot(sortModeOf(args['sortMode']))));
      case 'aiSetting':
      case 'setAiSetting':
        return this.aiSetting(op === 'setAiSetting', args);
      case 'describeTag':
      case 'tagsToDescribe':
      case 'describeAllTags':
        return this.tagDescriptions(op, args);
      case 'aiNote':
      case 'describeNow':
      case 'describeAll':
        return this.noteDescriptions(op, args);
      // Move to Notebook… and Copy to Notebook… (PEN-217): the app takes a bundle from this
      // notebook's page, gives it to the other notebook's, then for a move removes the originals.
      case 'transferBundle': {
        const items = transferItems(args);
        const bundle = await this.engine.exclusive(() => this.notebook.transferBundle(items));
        return done({ bundle: bundleToJson(bundle) });
      }
      case 'transferTake': {
        const bundle = bundleFromJson(args['bundle']);
        const folderId = args['folderId'] ?? null;
        if (folderId !== null && (typeof folderId !== 'string' || !FOLDER_ID.test(folderId))) {
          return refusal(400, 'invalid_request', 'folderId must be a folder id or null');
        }
        return done(
          await this.write(() =>
            this.notebook.takeBundle(bundle, folderId, { tags: args['tags'] !== false }),
          ),
        );
      }
      case 'transferRemove': {
        const items = transferItems(args);
        return done(await this.write(() => this.notebook.removeTransferred(items)));
      }
      case 'restoreFolder':
        return done(await this.restoreFolder(folderIdOf(args)));
      case 'patchFolder':
        return done(await this.patchFolder(folderIdOf(args), args));
      // Merge Them on a folder name clash (PEN-311 item 10).
      case 'mergeFolder': {
        const source = folderIdOf(args);
        const target = textOf(args['into']);
        return done(await this.write(() => this.notebook.mergeFolder(source, target)));
      }
      // Add Tag… and Remove Tag… on notes or a folder's notes (PEN-311 item 1).
      case 'tagNotes': {
        const ids = Array.isArray(args['ids'])
          ? args['ids'].filter((each): each is string => typeof each === 'string')
          : [];
        const tag = textOf(args['tag']);
        const add = args['add'] !== false;
        return done(await this.write(() => this.notebook.tagNotes(ids, tag, add)));
      }
      // Tasks across notes (PEN-214): list and toggle checklist items and checkbox line symbols.
      case 'listTasks': {
        const rawStatus = textOf(args['status']);
        const status =
          rawStatus === 'completed' || rawStatus === 'all' ? rawStatus : ('open' as const);
        const query = typeof args['query'] === 'string' ? args['query'] : undefined;
        const limit = typeof args['limit'] === 'number' ? args['limit'] : undefined;
        return done(
          this.notebook.listTasks({
            status,
            ...(query !== undefined ? { query } : {}),
            ...(limit !== undefined ? { limit } : {}),
          }),
        );
      }
      case 'toggleTask': {
        const id = noteIdOf(args);
        const index = typeof args['index'] === 'number' ? args['index'] : -1;
        const checked = typeof args['checked'] === 'boolean' ? args['checked'] : undefined;
        const expectedText =
          typeof args['expectedText'] === 'string' ? args['expectedText'] : undefined;
        return done(
          await this.write(() =>
            this.notebook.toggleTask(id, {
              index,
              ...(checked !== undefined ? { checked } : {}),
              ...(expectedText !== undefined ? { expectedText } : {}),
            }),
          ),
        );
      }
      case 'deleteFolder': {
        const id = folderIdOf(args);
        // Move to Trash (PEN-311 item 5): the notes that go to Trash with it.
        const notes = Array.isArray(args['trashNotes'])
          ? args['trashNotes'].filter((each): each is string => typeof each === 'string')
          : [];
        return done(await this.write(() => this.notebook.deleteFolder(id, notes)));
      }
      case 'purgeNote':
        return this.purge(noteIdOf(args));
      case 'moveNote':
        return this.move(noteIdOf(args), args);
      // Duplicate (PEN-217): the copy just after it, as the Mac's Duplicate.
      case 'duplicateNote': {
        const id = noteIdOf(args);
        return done(await this.write(() => this.notebook.duplicateNote(id)));
      }
      // Templates and Note Composer (PEN-363, PEN-373): the notebook's templates (with their
      // properties, for folder templates), one template's content, Merge into Note… and Open
      // Random Note, as the Mac's.
      case 'templates': {
        const listed = this.notebook.templates();
        return done({
          folderId: listed.folderId,
          templates: listed.templates.map((template) => ({
            ...template,
            properties: this.notebook.templateContent(template.id).properties,
          })),
        });
      }
      case 'templateContent':
        return done(this.notebook.templateContent(noteIdOf(args)));
      case 'mergeNotes': {
        const from = noteIdOf(args);
        const into = noteIdOf({ id: args['into'] });
        const place = args['place'] === 'start' ? 'start' : 'end';
        return done(await this.write(() => this.notebook.mergeNotes(from, into, place)));
      }
      case 'randomNote': {
        const folderId = textOf(args['folderId']);
        const tag = textOf(args['tag']);
        const except = textOf(args['except']);
        return done({
          id: this.notebook.randomNote({
            folderId: folderId || null,
            tag: tag || null,
            except: except || null,
          }),
        });
      }
      case 'trashNote':
        return done(await this.trash(noteIdOf(args)));
      case 'restoreNote':
        return done(await this.restore(noteIdOf(args), args));
      case 'backlinks':
        return done(this.notebook.backlinks(noteIdOf(args)));
      case 'searchNotes': {
        // Search's operators, Match Case and aliases (PEN-378, PEN-365): a query Kotlin's own
        // index cannot answer is read here, by the same parser as every client's.
        const tag = textOf(args['tag']);
        const folderId = textOf(args['folderId']);
        const after = args['after'];
        const limit = args['limit'];
        return done(
          await this.notebook.search({
            q: textOf(args['q']) ?? '',
            mode: 'full-text',
            ...(tag ? { tag } : {}),
            ...(folderId ? { folderId } : {}),
            ...(typeof after === 'number' ? { after } : {}),
            ...(typeof limit === 'number' ? { limit } : {}),
            ...(args['matchCase'] === true ? { matchCase: true } : {}),
          }),
        );
      }
      case 'graphExtras':
        // Unresolved links and attachments for the graph's filters (PEN-379): Room keeps neither.
        return done(this.notebook.graphExtras());
      case 'graphMatches': {
        // Every note each search finds: the graph's Filter, then its colour groups (PEN-379).
        const queries = Array.isArray(args['queries'])
          ? (args['queries'] as unknown[]).filter((q): q is string => typeof q === 'string')
          : [];
        const ids: string[][] = [];
        for (const q of queries.slice(0, 1 + MAX_COLOUR_GROUPS)) {
          ids.push(
            q.trim()
              ? (await this.notebook.search({ q, mode: 'full-text', every: true })).results.map(
                  (result) => result.id,
                )
              : [],
          );
        }
        return done({ ids });
      }
      case 'queryBase': {
        // `GET /bases/:id/rows` (PEN-268): a view's rows, groups and summaries, run here by the
        // same engine as every client's, so Kotlin draws them and never evaluates.
        const view = textOf(args['view']);
        const thisId = textOf(args['thisId']);
        const offset = args['offset'];
        const limit = args['limit'];
        return done(
          this.notebook.queryBase({
            id: noteIdOf(args),
            ...(view ? { view } : {}),
            ...(thisId ? { thisId } : {}),
            ...(typeof offset === 'number' ? { offset } : {}),
            ...(typeof limit === 'number' ? { limit } : {}),
          }),
        );
      }
      // A base's screen and its edits (PEN-271): Kotlin draws what this answers and sends each
      // change as the Mac's page makes it, so the phone never evaluates or edits a base itself.
      case 'baseScreen': {
        const view = textOf(args['view']);
        const offset = args['offset'];
        const limit = args['limit'];
        return done(
          this.notebook.baseScreen({
            id: noteIdOf(args),
            ...(view ? { view } : {}),
            ...(typeof offset === 'number' ? { offset } : {}),
            ...(typeof limit === 'number' ? { limit } : {}),
          }),
        );
      }
      // A base in a note (PEN-375): the editor page asks the app, which asks here, so the
      // phone's embed shows what the Mac's does. `this` is the note the embed is in.
      case 'baseEmbed': {
        const view = args['view'];
        const thisId = args['thisId'];
        const layouts = args['layouts'];
        return done(
          this.notebook.baseEmbed({
            ...(typeof args['target'] === 'string' ? { target: args['target'] } : {}),
            ...(typeof args['yaml'] === 'string' ? { yaml: args['yaml'] } : {}),
            view: typeof view === 'string' ? view : null,
            thisId: typeof thisId === 'string' ? thisId : null,
            ...(layouts && typeof layouts === 'object'
              ? {
                  layouts: layouts as Readonly<
                    Record<string, readonly { readonly key: string; readonly type: string }[]>
                  >,
                }
              : {}),
          }),
        );
      }
      // A plugin's layout of a view (PEN-376): the rows its frame on the phone draws.
      case 'baseLayout': {
        const view = textOf(args['view']);
        const options = Array.isArray(args['options'])
          ? (args['options'] as unknown[]).flatMap((each) =>
              each &&
              typeof each === 'object' &&
              typeof (each as Body)['key'] === 'string' &&
              typeof (each as Body)['type'] === 'string'
                ? [{ key: (each as Body)['key'] as string, type: (each as Body)['type'] as string }]
                : [],
            )
          : [];
        return done(
          this.notebook.baseLayout({ id: noteIdOf(args), ...(view ? { view } : {}), options }),
        );
      }
      case 'changeBase': {
        const change = args['change'];
        if (!change || typeof change !== 'object' || typeof (change as Body)['op'] !== 'string') {
          return refusal(400, 'invalid_request', 'change must be a base change');
        }
        const id = noteIdOf(args);
        return done(
          await this.write(() =>
            this.notebook.changeBase(id, change as Parameters<LocalNotebook['changeBase']>[1]),
          ),
        );
      }
      // A base's comment threads (PEN-311 item 11): no editor page shows a base, so the git
      // engine lists them, as the editor page lists a note's, and makes the sheet's changes.
      case 'baseThreads': {
        const id = noteIdOf(args);
        const doc = this.ops.note(id);
        if (!doc) return refusal(404, 'note_not_found', 'No such note');
        return done(phoneThreads(doc));
      }
      case 'changeBaseComments': {
        const change = args['change'];
        if (!change || typeof change !== 'object' || typeof (change as Body)['op'] !== 'string') {
          return refusal(400, 'invalid_request', 'change must be a comment change');
        }
        const id = noteIdOf(args);
        await this.write(() =>
          this.notebook.changeComments(
            id,
            change as Parameters<LocalNotebook['changeComments']>[1],
          ),
        );
        return done(phoneThreads(this.ops.note(id)!));
      }
      case 'checkBaseFormula': {
        const view = textOf(args['view']);
        return done(
          this.notebook.checkBaseFormula({
            id: noteIdOf(args),
            ...(view ? { view } : {}),
            name: textOf(args['name']),
            expression: textOf(args['expression']),
          }),
        );
      }
      case 'exportBase': {
        const view = textOf(args['view']);
        return done(
          this.notebook.exportBase({
            id: noteIdOf(args),
            ...(view ? { view } : {}),
            format: args['format'] === 'csv' ? 'csv' : 'markdown',
          }),
        );
      }
      case 'newNoteInBase': {
        const view = textOf(args['view']);
        const id = noteIdOf(args);
        const lane = 'lane' in args ? (args['lane'] as PropertyValue) : undefined;
        return done(
          await this.write(() =>
            this.notebook.newNoteInBase({
              id,
              ...(view ? { view } : {}),
              ...(lane !== undefined ? { lane } : {}),
            }),
          ),
        );
      }
      case 'moveBaseCard': {
        const view = textOf(args['view']);
        const id = noteIdOf(args);
        const note = noteIdOf({ id: args['note'] });
        return done(
          await this.write(() =>
            this.notebook.moveBaseCard({
              id,
              ...(view ? { view } : {}),
              note,
              lane: (args['lane'] ?? null) as PropertyValue,
            }),
          ),
        );
      }
      case 'setBaseCell': {
        const note = noteIdOf({ id: args['note'] });
        const name = textOf(args['name']);
        if (!name) return refusal(400, 'invalid_request', 'name must be a property name');
        return done(
          await this.write(() =>
            this.notebook.setBaseCell({
              note,
              name,
              value: (args['value'] ?? null) as PropertyValue | null,
            }),
          ),
        );
      }
      case 'restoreVersion':
      case 'revertVersion':
        return this.restoreVersion(
          noteIdOf(args),
          versionOf(args),
          op === 'revertVersion',
          commitOf(args),
        );
      // History (G6, A831): the commits that touched the note's logs.
      case 'history':
        return done(
          await this.notebook.versions(
            this.notebook.noteIdOf(noteIdOf(args)),
            undefined,
            args['summaries'] !== false,
          ),
        );
      // History's summaries a few at a time, by commit (PEN-292), after the list from the log.
      case 'versionSummaries': {
        const commits = args['commits'];
        if (
          !Array.isArray(commits) ||
          commits.length > 1000 ||
          !commits.every((commit) => typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit))
        ) {
          return refusal(400, 'invalid_request', 'commits must be up to 1000 commit ids');
        }
        const id = this.notebook.noteIdOf(noteIdOf(args));
        return done({ summaries: await this.notebook.versionSummaries(id, commits as string[]) });
      }
      case 'versionDetail':
        return done(
          await this.notebook.versionDetail(
            this.notebook.noteIdOf(noteIdOf(args)),
            versionOf(args),
            commitOf(args),
          ),
        );
      case 'saveVersion': {
        const saved = await this.notebook.saveVersion(this.notebook.noteIdOf(noteIdOf(args)));
        if (!saved.version) return refusal(404, 'not_found', 'Nothing committed yet');
        return done(saved.version);
      }
      case 'putAttachment':
      case 'attachmentSize':
      case 'attachment':
        return this.attachment(op, args, bytes);
      case 'tags':
        return done(this.notebook.tags());
      // A page's calls for the notebook's data (PEN-297 T7), in @penmoss/plugins' PageData
      // shapes. The plugin page asks only for what the page was allowed on this phone.
      case 'pageData':
        return done(await this.pageData(textOf(args['method']), args['params']));
      // Add Property…'s suggestions (PEN-208): the names the notebook's notes use, with their type.
      case 'propertyNames':
        return done(this.notebook.propertyNames());
      // Select's and Multi-select's options (PEN-267, B6): the Metadata sheet's Edit Options…
      // reads them with their notes, and sets a property's type and options as the Mac's does.
      case 'propertySchema':
        return done(this.notebook.propertySchema());
      case 'setPropertySchema':
        return done(
          await this.write(() =>
            this.notebook.setPropertySchema({
              name: args['name'],
              // Kotlin leaves a null out (explicitNulls = false): no `type` takes it away.
              type: args['type'] ?? null,
              options: args['options'],
              renames: args['renames'],
            }),
          ),
        );
      // The Properties screen (PEN-377), as the Mac's Properties page: every property with its
      // type, notes and options; Rename… in every note and base; Delete… from every note.
      case 'listProperties':
        return done(this.notebook.listProperties());
      case 'propertyNotes':
        return done(this.notebook.propertyNotes({ name: args['name'] }));
      case 'renameProperty':
        return done(
          await this.write(() =>
            this.notebook.renameProperty({ from: args['from'], to: args['to'] }),
          ),
        );
      case 'deleteProperty':
        return done(await this.write(() => this.notebook.deleteProperty({ name: args['name'] })));
      // The Properties screen's Undo (B3), while this page is open: as the Mac's toast.
      case 'undoPropertyChange':
        return done(await this.write(() => this.notebook.undoPropertyChange(textOf(args['undo']))));
      // A value set in the sheet that isn't an option yet becomes one.
      case 'addPropertyOptions': {
        const values = Array.isArray(args['values'])
          ? (args['values'] as unknown[]).filter((each): each is string => typeof each === 'string')
          : [];
        const name = textOf(args['name']);
        const added = await this.write(() => addPropertyOptions(this.workspace, name, values));
        return done({ added, schema: readPropertySchema(this.workspace)[name] ?? null });
      }
      case 'renameTag':
        return done(
          await this.write(() =>
            this.notebook.renameTag({
              from: textOf(args['from']),
              to: textOf(args['to']),
              merge: true,
            }),
          ),
        );
      // Delete… and Merge Into… on the Tags screen (PEN-216), as the Mac's Tags page: the change
      // in every note that has the tag, the descriptions moved, and an undo id for the Undo.
      case 'changeTags': {
        const raw = Array.isArray(args['changes']) ? (args['changes'] as unknown[]) : [];
        const changes = raw.map((each) => {
          const change = (typeof each === 'object' && each !== null ? each : {}) as Record<
            string,
            unknown
          >;
          return {
            from: textOf(change['from']),
            // Kotlin leaves a null out (explicitNulls = false): no `to` deletes.
            to: typeof change['to'] === 'string' ? change['to'] : null,
          };
        });
        if (changes.length === 0) return refusal(400, 'invalid_request', 'No tag changes');
        return done(await this.write(() => this.notebook.changeTags(changes)));
      }
      case 'undoTagChange':
        return done(await this.write(() => this.notebook.undoTagChange(textOf(args['undo']))));
      // What a tag means (PEN-68, A1677): the Tags screen writes it here, as the Mac's Tags page
      // writes the WorkspaceDoc; blank text clears it.
      case 'setTagDescription': {
        const tag = normaliseTag(textOf(args['tag']));
        if (!tag) return refusal(400, 'invalid_request', 'Not a valid tag');
        const text = typeof args['description'] === 'string' ? args['description'] : '';
        await this.write(() => setTagDescription(this.workspace, tag, text));
        return done({ tag, description: readTagDescriptions(this.workspace)[tag] ?? null });
      }
      // The notebook's own settings only: the CLI's local API refuses the apps' (A827).
      case 'putSettings':
        return done(await this.write(() => this.notebook.changeSettings(args)));
      // The device's settings in this notebook's device map (A1014), for the app's own Settings:
      // never through `LocalNotebook`, whose agents may not change them.
      case 'deviceSettings':
        return done({ device: this.deviceSettings() });
      case 'changeDeviceSettings':
        return this.changeDeviceSettings(args);
      case 'agentSessions':
        return done(this.agentSessions());
      // Agent activity (#172, A920), read from the branch; an undo is a change like the others.
      case 'agentActivity':
        return done(await this.notebook.agentActivity());
      case 'undoAgentActivity': {
        const id = args['id'];
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
          return refusal(400, 'invalid_request', 'Invalid activity id');
        }
        return done(await this.write(() => this.notebook.undoAgentActivity(id)));
      }
      default:
        return refusal(404, 'not_found', `No such operation: ${op}`);
    }
  }

  /**
   * History's restore or revert (A877): the owner check first, as for Delete for good. Not inside
   * `write`: a restore saves the note as it is first, which syncs (A831).
   */
  private async restoreVersion(
    id: string,
    version: number,
    revert: boolean,
    commit: string | undefined,
  ): Promise<NotebookAnswer> {
    try {
      await this.hooks.confirmRestore(id, version, revert);
    } catch (error) {
      return ownerRefusal(error);
    }
    const restored = revert
      ? await this.notebook.revertVersion(id, version, commit)
      : await this.notebook.restoreVersion(id, version, commit);
    await this.engine.exclusive(() => this.hooks.changed());
    return done(restored);
  }

  /**
   * The device map (A1014): every `device/<key>`, the notebook's own keys left out as the Mac does,
   * one copy for every Mac and phone (A1741).
   */
  deviceSettings(): Record<string, unknown> {
    return deviceSettings(this.workspace);
  }

  /**
   * `PUT /android/device-settings` `{ set: { key: value | null } }` (A1014): each written as the
   * Mac writes it (`writeSetting`, the JSON value as it is), a null removing it so its default
   * shows. Answers the device map after the change.
   */
  private async changeDeviceSettings(body: Body): Promise<NotebookAnswer> {
    const set = body['set'];
    if (typeof set !== 'object' || set === null || Array.isArray(set)) {
      return refusal(400, 'invalid_request', 'Expected { set }');
    }
    const entries = Object.entries(set as Record<string, unknown>);
    if (entries.length === 0) return refusal(400, 'invalid_request', 'set names no setting');
    if (entries.length > DEVICE_SETTINGS_PER_CHANGE) {
      return refusal(
        400,
        'invalid_request',
        `At most ${DEVICE_SETTINGS_PER_CHANGE} settings at once`,
      );
    }
    for (const [key] of entries) {
      if (!SETTING_KEY.test(key)) return refusal(400, 'invalid_request', `Not a setting: ${key}`);
      if (isNotebookSetting(key)) {
        return refusal(403, 'setting_not_allowed', `${key} is the notebook's own setting`);
      }
    }
    const live = this.deviceSettings();
    const writes = entries.filter(
      ([key, value]) => JSON.stringify(live[key] ?? null) !== JSON.stringify(value ?? null),
    );
    if (writes.length > 0) {
      await this.write(() => {
        this.workspace.transact(() => {
          for (const [key, value] of writes) {
            writeSetting(this.workspace, key, value === null ? undefined : value);
          }
        });
      });
    }
    return done({ device: this.deviceSettings(), changed: writes.length > 0 });
  }

  // --- /sync ---

  /** One of a page's data calls (PEN-297 T7): `bases.query`, `notes.search`/`read`, `tags.list`. */
  private async pageData(method: string, raw: unknown): Promise<unknown> {
    const params = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const text = (name: string): string => {
      const value = params[name];
      if (typeof value !== 'string' || value.length === 0 || value.length > 200) {
        throw new LocalError(400, 'invalid_request', `${name} must be text`);
      }
      return value;
    };
    switch (method) {
      case 'bases.query': {
        const view = typeof params['view'] === 'string' ? params['view'] : undefined;
        const json = this.notebook.queryBase({ id: text('base'), ...(view ? { view } : {}) });
        return pageBaseOf({
          ...json,
          rows: json.rows.map((row) => ({ ...row, title: rowTitle(row.path) })),
        });
      }
      case 'notes.search': {
        const limit = typeof params['limit'] === 'number' ? params['limit'] : 20;
        const answer = await this.notebook.search({
          q: text('query'),
          mode: 'full-text',
          limit: Math.min(50, Math.max(1, Math.floor(limit))),
        });
        return answer.results.map((hit) => ({
          id: hit.id,
          title: hit.title,
          excerpt: hit.description ?? hit.snippet,
        }));
      }
      case 'notes.read': {
        const note = this.notebook.content(text('id'));
        return { id: note.id, title: note.title, tags: note.tags, markdown: note.markdown };
      }
      case 'tags.list':
        return this.notebook.tags().tags.map((tag) => ({ tag: tag.name, count: tag.notes }));
      default:
        throw new LocalError(400, 'invalid_request', `Pages can't ask for ${method}`);
    }
  }

  /**
   * The last tree's hash and what it was read from (PEN-292): every part of the tree comes from
   * the replica's WorkspaceDoc or its notes, so while neither has moved the hash stands, and a
   * pass that brought nothing lists nothing. The replica itself is part of the key, since a new
   * one starts its counters again.
   */
  private treeRead: { replica: object; workspace: number; notes: number; hash: string } | null =
    null;

  /** `GET /sync/tree` (A281), as the server's `syncTreeOf`, with the notebook's settings (A827). */
  tree(since: string | null) {
    const replica = this.engine.replica;
    const read = this.treeRead;
    if (
      since !== null &&
      read !== null &&
      read.hash === since &&
      read.replica === replica &&
      read.workspace === replica.workspaceVersion &&
      read.notes === replica.notesVersion
    ) {
      return { hash: since, unchanged: true };
    }
    const versions = { workspace: replica.workspaceVersion, notes: replica.notesVersion };
    const workspace = readWorkspace(this.workspace);
    const parents = effectiveParents(workspace.folders);
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const settings = this.ops.settings();
    const timeZone = this.ops.timeZone();
    const shown: Record<string, unknown> = { timeZone };
    for (const key of ['template.daily', 'template.weekly']) {
      if (typeof settings[key] === 'string') shown[key] = settings[key];
    }
    // Its badge (A1504): a phone's change comes back with the tree, so it stays (PEN-311 item 4).
    for (const [key, value] of Object.entries(settings)) {
      if (key.startsWith('badge.') && typeof value === 'string') shown[key] = value;
    }
    // Each note's kind from its summary (A1792), so a tree never decodes a note: describing all
    // 10,000 of a big notebook took 5 s on a Mac, on each app start's first pass.
    const kinds = new Map<string, { kind?: string; period?: string; key?: string }>();
    for (const note of workspace.notes) {
      if (isPurged(this.workspace, note.id)) continue;
      const info = replica.summary(note.id);
      const entry: { kind?: string; period?: string; key?: string } = {};
      if (info && (info.kind === 'daily' || info.kind === 'weekly') && info.period) {
        entry.kind = info.kind;
        entry.period = info.period;
      } else if (info?.kind === 'base') {
        // A base (PEN-27): its own row and icon, left out of the note lists.
        entry.kind = 'base';
      } else if (info && isPluginKind(info.kind)) {
        // A plugin's item (PEN-296): its kind's icon, and its plugin's screen.
        entry.kind = info.kind;
      }
      if (info?.key) entry.key = info.key;
      if (Object.keys(entry).length > 0) kinds.set(note.id, entry);
    }
    const tree = {
      rootSortMode: workspace.rootSortMode,
      // Captures go to the Journal's Inbox or today's note, as on the server (T34), in the
      // notebook's own time zone (A827).
      capture: { destination: 'daily', timeZone },
      settings: shown,
      // The device's settings kept in this notebook (A1014): what the app shows with no account
      // when this is the Journal notebook, and a Mac's change reaches it with the next pass.
      device: this.deviceSettings(),
      // What each tag means (PEN-68): the Tags screen shows them, offline too (A1677).
      tagDescriptions: readTagDescriptions(this.workspace),
      // Each property name's type and options (PEN-267): the Metadata sheet's choices, offline too.
      propertySchema: readPropertySchema(this.workspace),
      folders: workspace.folders
        .map((folder) => ({
          id: folder.id,
          name: folder.name,
          parentId: parents.get(folder.id) ?? null,
          position: folder.position,
          sortMode: folder.sortMode,
          ...(folder.keyPrefix ? { keyPrefix: folder.keyPrefix } : {}),
          ...(folder.keyFloor ? { keyFloor: folder.keyFloor } : {}),
          ...(folder.keyInherit === false ? { keyInherit: false } : {}),
        }))
        .sort(byId),
      notes: workspace.notes
        .filter((note) => !isPurged(this.workspace, note.id))
        .map((note) => ({
          id: note.id,
          folderId: note.folderId !== null && parents.has(note.folderId) ? note.folderId : null,
          position: note.position,
          ...kinds.get(note.id),
        }))
        .sort(byId),
    };
    const hash = textHash(JSON.stringify(tree));
    this.treeRead = { replica, ...versions, hash };
    return hash === since ? { hash, unchanged: true } : { hash, ...tree };
  }

  /**
   * Gives every note whose replica `rev` moved since it was last listed a new clock, and every
   * note deleted for good a tombstone; saves that before anything is answered from it.
   */
  private async scan(): Promise<void> {
    let clock = this.state.clock;
    const notes: Record<string, { rev: number; clock: number }> = { ...this.state.notes };
    const gone: Record<string, number> = { ...this.state.gone };
    let moved = false;
    const purged = purgedIds(this.workspace);
    const held = new Set(this.engine.replica.noteIds());
    for (const id of held) {
      if (purged.has(id)) continue;
      const rev = this.engine.replica.rev(id);
      if (notes[id]?.rev === rev && gone[id] === undefined) continue;
      notes[id] = { rev, clock: ++clock };
      delete gone[id];
      moved = true;
    }
    for (const id of new Set([...purged, ...Object.keys(notes)])) {
      if (held.has(id) && !purged.has(id)) continue;
      if (gone[id] !== undefined) continue;
      gone[id] = ++clock;
      delete notes[id];
      moved = true;
    }
    if (!moved) return;
    this.state = { ...this.state, clock, notes, gone };
    await this.saveState(this.state);
  }

  /** `GET /sync/changes`: notes changed after `since`, oldest change first. */
  async changes(since: number) {
    await this.scan();
    const rows: Array<{ id: string; clock: number }> = [];
    for (const [id, entry] of Object.entries(this.state.notes)) {
      if (entry.clock > since) rows.push({ id, clock: entry.clock });
    }
    for (const [id, clock] of Object.entries(this.state.gone)) {
      if (clock > since) rows.push({ id, clock });
    }
    rows.sort((a, b) => a.clock - b.clock);
    const page = rows.slice(0, CHANGES_PAGE);
    // Where each note is filed, read only when there is a row to file (PEN-292).
    const filed = new Map(
      page.length === 0
        ? []
        : readWorkspace(this.workspace).notes.map((note) => [note.id, note.folderId]),
    );
    const notes = page.map(({ id, clock }) => {
      if (this.state.gone[id] !== undefined) {
        return {
          id,
          clock,
          seq: clock,
          title: '',
          excerpt: '',
          updatedAt: 0,
          deleted: true,
          purged: true,
          links: [],
          tags: [],
        };
      }
      const info = this.notebook.describe(id, filed.get(id) ?? null);
      if (!info) {
        return {
          id,
          clock,
          seq: clock,
          title: '',
          excerpt: '',
          updatedAt: 0,
          deleted: true,
          purged: true,
          links: [],
          tags: [],
        };
      }
      const keyTargets = info.keyRefs
        .flatMap((ref) => this.notebook.notesByKey(ref.key).map((target) => target.id))
        .filter((target) => target !== id);
      const links = [
        ...new Set([
          ...info.links
            .map((link) => link.noteId)
            .filter((target): target is string => !!target && target !== id),
          ...keyTargets,
        ]),
      ].sort();
      return {
        id,
        clock,
        seq: clock,
        ...(info.key ? { key: info.key } : {}),
        title: info.title,
        excerpt: noteExcerpt(info.text),
        updatedAt: info.updatedAt,
        deleted: info.deleted,
        ...(info.kind === 'daily' || info.kind === 'weekly'
          ? { kind: info.kind, period: info.period }
          : info.kind === 'base' || isPluginKind(info.kind)
            ? { kind: info.kind }
            : {}),
        links,
        // A note in Trash keeps no tags (T18), as the server's index.
        tags: info.deleted ? [] : [...info.tags].sort(),
        // Its property values, in its order (B5): what Room keeps for bases. None in Trash.
        ...(info.deleted || Object.keys(info.properties).length === 0
          ? {}
          : { properties: info.properties }),
      };
    });
    const hasMore = rows.length > CHANGES_PAGE;
    return { clock: hasMore ? (page.at(-1)?.clock ?? since) : this.state.clock, hasMore, notes };
  }

  /** `POST /sync/batch`: each note's uploads taken in, then what the phone lacks of it. */
  private async batch(body: Body): Promise<NotebookAnswer> {
    const entries = body['notes'];
    if (!Array.isArray(entries) || entries.length > BATCH_MAX_NOTES) {
      return refusal(
        400,
        'invalid_request',
        `notes must be an array of at most ${BATCH_MAX_NOTES}`,
      );
    }
    for (const entry of entries as unknown[]) {
      const id = (entry as Body | null)?.['id'];
      if (typeof id !== 'string' || !NOTE_ID.test(id)) {
        return refusal(400, 'invalid_request', 'Each note needs an id');
      }
      const update = (entry as Body)['update'];
      if (
        update !== undefined &&
        update !== null &&
        !(
          Array.isArray(update) &&
          update.length <= BATCH_MAX_UPDATES &&
          update.every((u) => typeof u === 'string')
        )
      ) {
        return refusal(
          400,
          'invalid_request',
          `update must be a list of at most ${BATCH_MAX_UPDATES}`,
        );
      }
    }
    const uploads = (entries as Body[]).some(
      (entry) => Array.isArray(entry['update']) && (entry['update'] as unknown[]).length > 0,
    );
    const run = async () => {
      const out: unknown[] = [];
      for (const entry of entries as Body[]) out.push(await this.exchange(entry));
      return out;
    };
    // Uploads are saved before the answer confirms them (the phone then forgets its copies).
    const notes = uploads ? await this.write(run) : await run();
    return done({ notes });
  }

  private async exchange(entry: Body) {
    const id = entry['id'] as string;
    const epoch = typeof entry['epoch'] === 'string' ? entry['epoch'] : null;
    const list = Array.isArray(entry['update']) ? (entry['update'] as string[]) : [];
    const replica = this.engine.replica;
    if (isPurged(this.workspace, id) || this.engine.withheld()[id] !== undefined) {
      // Deleted for good (A828): never taken back in; a copy that synced before is told so. A
      // copy withheld from the push (A886) neither: Room keeps it, and an edit typed on it since
      // stays with it there, never in the notebook until the person keeps and syncs it.
      return {
        id,
        epoch: null,
        update: '',
        error: epoch !== null || list.length > 0 ? GONE : null,
      };
    }
    if (this.holding && epoch !== null && epoch !== this.state.epoch && !this.released.has(id)) {
      // Room's copy from before Android cleared this store (A886): kept as it is, for the app to
      // bring back what git lacks of it first. Room asks again at its next pass.
      return { id, epoch: null, update: '', error: null, deferred: true };
    }
    const existing = replica.note(id);
    if (epoch !== null && epoch !== this.state.epoch) {
      // The engine's store was made afresh (A1735): the phone's copy is replaced by git's, and its
      // unsent edits are kept apart, never merged into a note they were not made on.
      if (!existing) return { id, epoch: null, update: '', error: GONE };
      return {
        id,
        epoch: this.state.epoch,
        update: toBase64(Y.encodeStateAsUpdate(existing)),
        stateVector: toBase64(Y.encodeStateVector(existing)),
        error: EPOCH_MISMATCH,
        ...(await this.textPart(entry, id)),
      };
    }
    let applied: number | undefined;
    let error: string | null = null;
    if (list.length > 0) {
      applied = 0;
      for (const encoded of list) {
        let bytes: Uint8Array;
        try {
          bytes = fromBase64(encoded);
        } catch {
          error = 'Malformed update';
          break;
        }
        if (!isUpdate(bytes)) {
          error = 'Malformed update';
          break;
        }
        try {
          replica.adopt(id, bytes);
        } catch {
          error = 'Malformed update';
          break;
        }
        applied++;
      }
    }
    const doc = replica.note(id);
    if (!doc) return { id, epoch: null, update: '', error };
    let filed: { folderId: string | null } | null = null;
    if (entry['folderId'] !== undefined && (applied ?? 0) > 0)
      filed = this.fileFirstUpload(id, entry['folderId']);
    let update: Uint8Array;
    const vector = typeof entry['stateVector'] === 'string' ? entry['stateVector'] : null;
    try {
      update =
        vector === null
          ? Y.encodeStateAsUpdate(doc)
          : Y.encodeStateAsUpdate(doc, fromBase64(vector));
    } catch {
      update = Y.encodeStateAsUpdate(doc);
      error ??= 'Malformed state vector';
    }
    return {
      id,
      epoch: this.state.epoch,
      update: toBase64(update),
      stateVector: toBase64(Y.encodeStateVector(doc)),
      error,
      ...(applied === undefined ? {} : { applied }),
      ...(await this.textPart(entry, id)),
      ...(filed ? { filed } : {}),
    };
  }

  /** The text part of a batch reply (T40 P6, FD4): the text only when it differs from the phone's. */
  private async textPart(entry: Body, id: string) {
    if (entry['text'] !== true) return {};
    const info = this.notebook.describe(id);
    if (!info) return {};
    const text = capNoteText(info.text);
    const headings = capNoteText(info.headings);
    const hash = await sha256HexText(`${text}\u0000${headings}`);
    return entry['textHash'] === hash ? { textHash: hash } : { text, headings, textHash: hash };
  }

  /** Files a note's first upload in the folder it was made in (T43 fix c), only while unfiled. */
  private fileFirstUpload(id: string, folder: unknown): { folderId: string | null } | null {
    if (readWorkspace(this.workspace).notes.some((note) => note.id === id)) return null;
    let folderId = typeof folder === 'string' && FOLDER_ID.test(folder) ? folder : null;
    if (
      folderId !== null &&
      !readWorkspace(this.workspace).folders.some((each) => each.id === folderId)
    ) {
      const place = fallbackFolder(this.workspace, folderId);
      folderId = 'folderId' in place ? place.folderId : null;
    }
    registerNote(this.workspace, { id, folderId });
    // Auto-assign a sequential key when a newly uploaded regular note lands in a keyed folder.
    const doc = this.ops.note(id);
    if (doc && !readKey(doc) && (readIdentity(doc).kind ?? 'note') === 'note') {
      const allocated = this.ops.allocateKeyForFolder(folderId);
      if (allocated) {
        doc.transact(() => setKey(doc, allocated.key));
        if (allocated.counterFolderId !== null) {
          raiseFolderKeyFloor(this.workspace, allocated.counterFolderId, allocated.number);
        }
      }
    }
    return { folderId };
  }

  // --- notes and folders, in the shapes the phone reads ---

  private registry(id: string) {
    return readWorkspace(this.workspace).notes.find((note) => note.id === id) ?? null;
  }

  private requireNote(id: string): Y.Doc {
    const doc = this.ops.note(id);
    if (!doc || !this.registry(id) || isPurged(this.workspace, id)) {
      throw new LocalError(404, 'note_not_found', 'No such note');
    }
    return doc;
  }

  /** `POST /api/notes/:id/move`, with the phone's precondition and place (A359, NT7). */
  private async move(id: string, body: Body): Promise<NotebookAnswer> {
    const target = body['folderId'] ?? null;
    if (target !== null && (typeof target !== 'string' || !FOLDER_ID.test(target))) {
      return refusal(400, 'invalid_request', 'folderId must be a folder id or null');
    }
    return this.write(() => {
      const doc = this.ops.note(id);
      if (!doc || isPurged(this.workspace, id)) return refusal(404, 'not_found', 'No such note');
      if (isDeleted(doc)) return refusal(409, 'in_trash', 'The note is in Trash');
      const snapshot = readWorkspace(this.workspace);
      let folderId = target;
      if (folderId !== null && !snapshot.folders.some((each) => each.id === folderId)) {
        const place = fallbackFolder(this.workspace, folderId);
        if (!('folderId' in place)) return refusal(422, 'folder_not_found', 'No such folder');
        if (this.registry(id)) return refusal(422, 'folder_not_found', 'No such folder');
        folderId = place.folderId;
      }
      const entry = snapshot.notes.find((note) => note.id === id) ?? null;
      if ('fromFolderId' in body && entry) {
        const from = body['fromFolderId'] ?? null;
        if (entry.folderId !== folderId && entry.folderId !== from) {
          return refusal(
            409,
            'note_moved',
            'The note was moved since; read where it is now before moving it',
          );
        }
      }
      const place = (
        typeof body['place'] === 'object' && body['place'] !== null ? body['place'] : undefined
      ) as { before?: string; after?: string } | undefined;
      const siblings = snapshot.notes
        .filter((note) => note.folderId === folderId && note.id !== id)
        .sort(compareOrder);
      const position = orderKey(siblings, place);
      if (!entry) registerNote(this.workspace, { id, folderId, position });
      else if (entry.folderId !== folderId || place !== undefined)
        moveNote(this.workspace, id, folderId, position);
      return done({ id, folderId });
    });
  }

  /** `POST /api/notes/:id/trash` (T21): `{ folderId, deletedAt, seq }` as the phone reads it. */
  private async trash(id: string) {
    return this.write(() => {
      this.requireNote(id);
      const done = this.ops.trash(id);
      return { folderId: done.folderId, deletedAt: done.deletedAt, seq: this.state.clock + 1 };
    });
  }

  /** `POST /api/notes/:id/restore`, back where it was or into `folderId` (T40 P3a). */
  private async restore(id: string, body: Body) {
    return this.write(() => {
      this.requireNote(id);
      const done = this.ops.restore(id);
      let folderId = done.folderId;
      if ('folderId' in body) {
        const into = body['folderId'] ?? null;
        const known =
          into === null ||
          (typeof into === 'string' &&
            readWorkspace(this.workspace).folders.some((each) => each.id === into));
        if (known) {
          this.ops.move(id, into);
          folderId = into;
        }
      }
      return { folderId, restored: done.restored, seq: this.state.clock + 1 };
    });
  }

  /** `GET /api/trash`: the notes in Trash, newest first. */
  private trashList() {
    const out: Array<Record<string, unknown>> = [];
    for (const entry of readWorkspace(this.workspace).notes) {
      // A note not in Trash is passed by its summary, without decoding it (A1792).
      if (!this.engine.replica.summary(entry.id)?.deleted) continue;
      const doc = this.ops.note(entry.id);
      if (!doc || !isDeleted(doc) || isPurged(this.workspace, entry.id)) continue;
      const info = this.notebook.describe(entry.id, entry.folderId);
      const trash = readTrashInfo(doc);
      out.push({
        id: entry.id,
        title: info?.title ?? '',
        deletedAt: trash.at ?? 0,
        updatedAt: info?.updatedAt ?? 0,
      });
    }
    return out.sort((a, b) => Number(b['deletedAt']) - Number(a['deletedAt']));
  }

  /** `GET /api/folders/trash`: the folders in Trash. */
  private folderTrash() {
    return readFolderTrash(this.workspace, this.hooks.now()).map((folder) => ({
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId,
      deletedAt: folder.deletedAt,
      ...(folder.deletedBy ? { deletedBy: folder.deletedBy } : {}),
      folders: folder.folders,
      notes: folder.notes,
    }));
  }

  private async restoreFolder(id: string) {
    return this.write(() => {
      const done = this.ops.restoreFolder(id);
      return {
        id,
        restored: done.restored,
        parentGone: done.parentGone,
        notes: done.notes,
        skipped: done.skipped,
        parentId: done.parentId ?? null,
      };
    });
  }

  private async createFolder(body: Body): Promise<NotebookAnswer> {
    const parentId = body['parentId'] ?? null;
    if (parentId !== null && typeof parentId !== 'string') {
      return refusal(400, 'invalid_request', 'parentId must be a folder id or null');
    }
    const made = await this.write(() =>
      this.notebook.createFolder({ id: textOf(body['id']), name: textOf(body['name']), parentId }),
    );
    return done(made.folder);
  }

  /**
   * AI Descriptions on the phone (PEN-161, A1656): the notebook's setting (no `folderId`) or a
   * folder's, read or set.
   */
  private async aiSetting(set: boolean, args: Body): Promise<NotebookAnswer> {
    const workspace = this.ops.workspace;
    const next = set ? aiValueOf(args['value']) : null;
    if (set && !next) return refusal(400, 'invalid_request', 'value must be inherit, on or off');
    const folderId = args['folderId'] ?? null;
    if (folderId === null) {
      if (next) {
        await this.write(() =>
          writeSetting(
            workspace,
            AI_DESCRIPTION_NOTEBOOK_SETTING,
            next === 'inherit' ? undefined : next,
          ),
        );
      }
      return done({
        value: parseAiSetting(mergedSettings(workspace)[AI_DESCRIPTION_NOTEBOOK_SETTING]),
      });
    }
    const id = folderIdOf(args);
    const read = () => readWorkspace(workspace).folders.find((each) => each.id === id);
    if (!read()) return refusal(404, 'folder_not_found', 'No such folder');
    if (next) await this.write(() => setFolderAiDescription(workspace, id, next));
    return done({ value: parseAiSetting(read()?.aiDescription) });
  }

  /** A tag's description (A1677): one tag now, what Generate All… covers, or Generate All. */
  private async tagDescriptions(op: string, args: Body): Promise<NotebookAnswer> {
    const tags = this.tagDescriber;
    if (!tags) return refusal(503, 'unavailable', 'AI Descriptions is not running here');
    if (op === 'describeTag') {
      const tag = normaliseTag(textOf(args['tag']));
      if (!tag) return refusal(400, 'invalid_request', 'Not a valid tag');
      return done(await tags.describe(tag));
    }
    // Asked before anything is sent: core's set, so the dialog's number is the one Generate All
    // then describes (A1677).
    if (op === 'tagsToDescribe') {
      return done({ missing: tags.wanted(false).length, all: tags.wanted(true).length });
    }
    const wanted = tags.wanted(args['replace'] === true);
    // In the background: the answer says how many go, and each is written as it comes.
    void tags.batch(wanted);
    return done({ count: wanted.length });
  }

  /** A note's description (PEN-161): its status, Describe Now, and Describe Notes Now. */
  private async noteDescriptions(op: string, args: Body): Promise<NotebookAnswer> {
    const describer = this.describer;
    if (!describer) return refusal(503, 'unavailable', 'AI Descriptions is not running here');
    if (op === 'aiNote') {
      const status = await describer.status(noteIdOf(args));
      if (!status) return refusal(404, 'note_not_found', 'No such note');
      return done(status);
    }
    if (op === 'describeNow') {
      const answer = await describer.describeNow(noteIdOf(args));
      return done(
        answer ?? {
          ok: false,
          code: 'not-sent',
          message: 'Nothing was sent: AI Descriptions is off for this note, or it has no text.',
        },
      );
    }
    const folderId = typeof args['folderId'] === 'string' ? args['folderId'] : null;
    const snapshot = readWorkspace(this.ops.workspace);
    const inside = folderId ? this.subtree(snapshot.folders, folderId) : null;
    const ids: string[] = [];
    for (const each of snapshot.notes) {
      if (inside && !inside.has(each.folderId ?? '')) continue;
      if (await describer.wants(each.id)) ids.push(each.id);
    }
    // In the background: the answer says how many go, and each is written as it comes.
    void describer.batch(ids);
    return done({ count: ids.length });
  }

  /** A folder and every folder under it. */
  private subtree(
    folders: readonly { readonly id: string; readonly parentId: string | null }[],
    root: string,
  ): Set<string> {
    const out = new Set([root]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const folder of folders) {
        if (folder.parentId && out.has(folder.parentId) && !out.has(folder.id)) {
          out.add(folder.id);
          grew = true;
        }
      }
    }
    return out;
  }

  private async patchFolder(id: string, body: Body) {
    const from = (
      typeof body['from'] === 'object' && body['from'] !== null ? body['from'] : {}
    ) as Body;
    const place = (
      typeof body['place'] === 'object' && body['place'] !== null ? body['place'] : undefined
    ) as { before?: string; after?: string } | undefined;
    return this.write(() =>
      this.notebook.patchFolder(id, {
        ...(typeof body['name'] === 'string' ? { name: body['name'] } : {}),
        ...(typeof from['name'] === 'string' ? { expectedName: from['name'] } : {}),
        ...('parentId' in body
          ? { changeParent: true, parentId: (body['parentId'] as string | null) ?? null }
          : {}),
        ...('parentId' in from
          ? { expectParent: true, expectedParentId: (from['parentId'] as string | null) ?? null }
          : {}),
        ...(body['sortMode'] !== undefined ? { sortMode: sortModeOf(body['sortMode']) } : {}),
        ...(place ? { place } : {}),
      }),
    );
  }

  /**
   * Delete for good (A828, A855): the owner check first, named from the branch by the app; then
   * the mark, which the app's commit check lets through only for this confirmed note.
   */
  private async purge(id: string): Promise<NotebookAnswer> {
    if (isPurged(this.workspace, id)) return done(null);
    if (!this.ops.note(id)) return refusal(404, 'note_not_found', 'No such note');
    try {
      await this.hooks.confirmPurge(id);
    } catch (error) {
      return ownerRefusal(error);
    }
    await this.write(() => this.ops.purge(id));
    return done(null);
  }

  /**
   * Keep note (A855): takes back a Delete for good that has not landed, the note filed where it
   * was; the app checked the branch first (a landed purge is never taken back). Nothing is
   * deleted, so no owner check. `unkeep` (Undo) marks it again.
   */
  async keep(id: string, keep: boolean): Promise<void> {
    if (!NOTE_ID.test(id)) throw new LocalError(400, 'invalid_request', 'Not a note id');
    await this.write(() => {
      if (keep) unmarkPurged(this.workspace, id);
      else if (!isPurged(this.workspace, id)) markPurged(this.workspace, id, this.hooks.now());
    });
  }

  /**
   * A note as this phone's Room held it before the engine's store was cleared (A886: Android
   * evicts a WebView's IndexedDB when storage runs low). Its updates are Room's whole copy, the
   * edits the old store took in and never pushed among them. Asked only once a sync has fetched
   * the head (the host answers `later` before), so git's notes and its Delete for good marks are
   * known:
   *
   * - deleted for good (at head, or marked here): `done`, and nothing of it comes back: never
   *   under a new id, which neither the guard nor `reversed` would know (the PR #167 probe);
   * - git has every edit it holds, and its place in or out of Trash: `done`;
   * - else it comes back as a new note, "<title> (recovered)", filed where the note was, and in
   *   Trash when it was in Trash (here or in git): fresh content of this writer's, so no client
   *   id of the old store is ever written again (A850).
   *
   * Throws on a copy it cannot read; the app keeps that copy and says so.
   */
  async recover(input: {
    readonly noteId: string;
    readonly updates: readonly Uint8Array[];
    readonly folderId: string | null;
  }): Promise<RecoverAnswer> {
    if (!NOTE_ID.test(input.noteId)) throw new LocalError(400, 'invalid_request', 'Not a note id');
    const old = new Y.Doc();
    const copy = new Y.Doc();
    try {
      for (const bytes of input.updates) {
        if (!isUpdate(bytes)) throw new LocalError(400, 'invalid_request', 'Malformed update');
        Y.applyUpdate(old, bytes);
      }
      // Decided and written in one turn of the engine's lock, against the notebook as it is
      // then: a sync waiting ahead of it may fetch another device's Delete for good, and a
      // check made before the wait would bring the note back (the PR #167 delta check).
      const answer = await this.engine.exclusive(async (): Promise<RecoverAnswer> => {
        if (isPurged(this.workspace, input.noteId)) return { status: 'done' };
        const current = this.engine.replica.note(input.noteId);
        const inTrash = isDeleted(old) || (current !== undefined && isDeleted(current));
        if (current) {
          // What the old copy adds to git's: nothing, once git has every edit it holds and has it
          // in Trash too when it was there.
          const merged = new Y.Doc();
          try {
            Y.applyUpdate(merged, Y.encodeStateAsUpdate(current));
            const before = noteContent(merged);
            Y.applyUpdate(merged, Y.encodeStateAsUpdate(old));
            const trashLost = isDeleted(old) && !isDeleted(current);
            if (noteContent(merged) === before && !trashLost) return { status: 'done' };
          } finally {
            merged.destroy();
          }
        } else if (readTitle(old).trim() === '' && bodyOf(old) === bodyOf(null)) {
          return { status: 'done' };
        }
        const now = new Date(this.hooks.now());
        const id = ulid(now.getTime());
        const title = `${displayTitle(readTitle(old))} (recovered)`;
        const trashedAt = readTrashInfo(old).at ?? now.getTime();
        let folderId =
          input.folderId !== null && FOLDER_ID.test(input.folderId) ? input.folderId : null;
        if (
          folderId !== null &&
          !readWorkspace(this.workspace).folders.some((each) => each.id === folderId)
        ) {
          const place = fallbackFolder(this.workspace, folderId);
          folderId = 'folderId' in place ? place.folderId : null;
        }
        // Fresh items of this writer's (`copyNote`), the tags left behind as before.
        const made = copyNote(Y.encodeStateAsUpdate(old), { id, now, title, tags: false });
        Y.applyUpdate(copy, made.update);
        // In Trash it stays in Trash, never in a live folder.
        if (inTrash) setDeleted(copy, true, null, { at: trashedAt, folderId });
        this.engine.replica.adopt(id, Y.encodeStateAsUpdate(copy));
        registerNote(this.workspace, { id, folderId });
        // Where it came from, so a Delete for good of the original that races its first push
        // drops it at the commit, and main refuses it (A886).
        markRecoveredFrom(this.workspace, id, input.noteId);
        await this.hooks.changed();
        return { status: 'recovered', id, title };
      });
      this.releaseOldCopy(input.noteId);
      return answer;
    } finally {
      old.destroy();
      copy.destroy();
    }
  }

  /**
   * Keep and sync (A886): a copy withheld from the push, its original deleted for good on another
   * device, back in the notebook as the person confirmed (the app's owner check, naming it):
   * Room's rows of it, every edit typed on it since included, and what the engine kept, filed
   * where it was, its link kept. It is pushed at the next sync, and main lets it through only with
   * that confirmation.
   */
  async keepCopy(input: {
    readonly noteId: string;
    readonly origin: string;
    readonly folderId: string | null;
    readonly updates: readonly Uint8Array[];
  }): Promise<{ readonly status: 'kept'; readonly title: string }> {
    if (!NOTE_ID.test(input.noteId) || !NOTE_ID.test(input.origin)) {
      throw new LocalError(400, 'invalid_request', 'Not a note id');
    }
    for (const bytes of input.updates) {
      if (!isUpdate(bytes)) throw new LocalError(400, 'invalid_request', 'Malformed update');
    }
    return this.engine.exclusive(async () => {
      if (isPurged(this.workspace, input.noteId)) {
        throw new LocalError(409, 'purged', 'That copy is deleted for good');
      }
      const held = this.engine.withheld()[input.noteId];
      const replica = this.engine.replica;
      const docs = [...(held?.update ? [fromBase64(held.update)] : []), ...input.updates];
      if (docs.length === 0) throw new LocalError(400, 'invalid_request', 'Nothing to keep');
      for (const bytes of docs) replica.adopt(input.noteId, bytes);
      let folderId = input.folderId ?? held?.folderId ?? null;
      if (folderId !== null && !FOLDER_ID.test(folderId)) folderId = null;
      if (
        folderId !== null &&
        !readWorkspace(this.workspace).folders.some((each) => each.id === folderId)
      ) {
        const place = fallbackFolder(this.workspace, folderId);
        folderId = 'folderId' in place ? place.folderId : null;
      }
      registerNote(this.workspace, { id: input.noteId, folderId });
      markRecoveredFrom(this.workspace, input.noteId, held?.origin ?? input.origin);
      this.engine.keepCopy(input.noteId);
      await this.hooks.changed();
      return { status: 'kept', title: readTitle(replica.note(input.noteId)!) };
    });
  }

  /** A withheld copy the person deleted for good on this phone (A886): forgotten here too. */
  async forgetCopy(noteId: string): Promise<void> {
    if (!NOTE_ID.test(noteId)) throw new LocalError(400, 'invalid_request', 'Not a note id');
    await this.engine.exclusive(async () => {
      this.engine.forgetWithheld(noteId);
      await this.engine.save();
    });
  }

  /**
   * An old copy's text, for the person to save when it could not be brought back (A886): what
   * of it can be read, in the mirror's markdown; null when none of it can.
   */
  oldCopyText(
    noteId: string,
    updates: readonly Uint8Array[],
  ): { title: string; markdown: string } | null {
    const old = new Y.Doc();
    try {
      let read = 0;
      for (const bytes of updates) {
        try {
          if (!isUpdate(bytes)) continue;
          Y.applyUpdate(old, bytes);
          read++;
        } catch {
          // Unreadable: the rest may still be read.
        }
      }
      if (read === 0) return null;
      const markdown = mirrorMarkdown(readNoteState(old), noteId, this.hooks.now(), {
        link: () => null,
        assetPrefix: '',
      }).markdown;
      return { title: displayTitle(readTitle(old)), markdown };
    } catch {
      return null;
    } finally {
      old.destroy();
    }
  }

  /** Attachments (A828): kept in the engine's store and committed under `attachments/`. */
  private async attachment(
    op: string,
    args: Body,
    bytes: Uint8Array | null,
  ): Promise<NotebookAnswer> {
    const sha256 = textOf(args['sha256']);
    if (!SHA256.test(sha256)) return refusal(400, 'invalid_request', 'Not an attachment');
    if (op === 'putAttachment') {
      const ext = (typeof args['ext'] === 'string' ? args['ext'] : 'bin').toLowerCase();
      if (!/^[a-z0-9]{1,10}$/.test(ext))
        return refusal(400, 'invalid_request', 'Not a file extension');
      const kept = await this.write(() => this.ops.keepAttachment(bytes ?? new Uint8Array(), ext));
      if (kept.sha256 !== sha256)
        return refusal(400, 'hash_mismatch', 'The file does not have that SHA-256');
      return done({ sha256, path: kept.path });
    }
    const file = await this.findAttachment(sha256);
    // Its size, or null when the notebook doesn't have it.
    if (op === 'attachmentSize') return done({ size: file ? file.byteLength : null });
    return file
      ? { ok: true, value: null, bytes: file }
      : refusal(404, 'not_found', 'No such attachment');
  }

  /**
   * An attachment by its hash: in the store, else at the branch's head (another writer's), then
   * kept in the store (A1625). The clone is made again past its size (G0), and a picture read
   * once keeps showing through that, and offline. A clone without the head answers "not here".
   */
  private async findAttachment(sha256: string): Promise<Uint8Array | null> {
    const storage = this.engine.storage;
    for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'pdf', 'bin', 'heic', 'avif']) {
      const local = await storage.readAttachment(`${sha256}.${ext}`);
      if (local) return local;
    }
    const lastHead = this.engine.replica.state.lastHead;
    if (!lastHead) return null;
    const root = this.engine.transport.root;
    const folder = `${root}attachments/`;
    let files: ReadonlyMap<string, string>;
    try {
      files = await this.engine.transport.list(lastHead);
    } catch {
      return null;
    }
    for (const path of files.keys()) {
      const name = path.slice(folder.length);
      if (!path.startsWith(folder) || !name.startsWith(`${sha256}.`)) continue;
      const bytes = (await this.engine.transport.read(lastHead, [path])).get(path) ?? null;
      if (bytes && (await sha256Hex(bytes as Uint8Array<ArrayBuffer>)) === sha256) {
        // Kept only when its bytes are its name: the store is trusted as the branch is.
        await storage.writeAttachment(name, bytes).catch(() => undefined);
      }
      return bytes;
    }
    return null;
  }

  /**
   * `POST /api/capture` (T34, A335, A827): today's note's Captures, or a new note in the
   * Inbox, made here, offline, and pushed with the next sync. A retry of a capture adds nothing.
   */
  private async capture(body: Body) {
    const id = textOf(body['id']);
    const text = textOf(body['text']);
    // The phone's capture ids are its drafts' (UUIDs), as the server takes them (A335).
    if (!CAPTURE_ID.test(id)) throw new LocalError(400, 'invalid_request', 'A capture needs an id');
    if (!text.trim()) throw new LocalError(400, 'invalid_request', 'Nothing to capture');
    // A web clip (PEN-213): a new Inbox note titled by the page, its source kept as a property.
    const clip = clipOf(body['clip']);
    const destination = clip || body['destination'] === 'inbox' ? 'inbox' : 'daily';
    const known = this.state.captures[id];
    if (known) return { id, noteId: known.noteId, destination, changed: false };
    const at = Number.isFinite(Number(body['capturedAt']))
      ? Number(body['capturedAt'])
      : this.hooks.now();
    const zone =
      typeof body['timeZone'] === 'string' && isTimeZone(body['timeZone'])
        ? body['timeZone']
        : this.ops.timeZone();
    // Its Inbox note's id comes from the capture's, so a capture sent again after the store was
    // lost (a new epoch) makes the same note, never a second one.
    const noteIdOf = await captureNoteId(id);
    const noteId = await this.write(() => {
      if (destination === 'daily') {
        const day = this.ops.daily({
          kind: 'daily',
          date: todayIn(zone, new Date(at)).toString(),
          create: true,
        });
        appendCapture(this.ops.note(day.id)!, text, captureTime(new Date(at), zone));
        return day.id;
      }
      const { title, body: markdown } = clip
        ? { title: clip.title, body: text }
        : splitCapture(text);
      const inbox = this.inbox();
      const made = this.ops.createNote({
        id: noteIdOf,
        title,
        folderId: inbox,
        body: parseMarkdown(markdown).doc,
      });
      if (clip) setProperty(this.ops.note(made)!, 'source', clip.source);
      return made;
    });
    const captures = Object.entries({ ...this.state.captures, [id]: { noteId, at } })
      .sort((a, b) => a[1].at - b[1].at)
      .slice(-MAX_CAPTURES);
    this.state = { ...this.state, captures: Object.fromEntries(captures) };
    await this.saveState(this.state);
    return { id, noteId, destination, changed: true };
  }

  /**
   * `POST /api/sample-notes` (PEN-211): the sample notes the first run's new notebook starts with,
   * as the Mac's first run writes them (`@penmoss/model/sample-notes`): the drawing's two files
   * kept as attachments, then the guide and the garden note, at the top. Only into a notebook with
   * no notes yet; `id` is the guide's, null when nothing was written.
   */
  private async sampleNotes(): Promise<{ id: string | null }> {
    return this.engine.exclusive(async () => {
      if (readWorkspace(this.workspace).notes.length > 0) return { id: null };
      const encoder = new TextEncoder();
      const scene = await this.ops.keepAttachment(
        encoder.encode(SAMPLE_DRAWING_SCENE),
        'excalidraw',
      );
      const svg = await this.ops.keepAttachment(encoder.encode(SAMPLE_DRAWING_SVG), 'svg');
      const at = this.hooks.now();
      const notes = sampleNotes(
        { parseMarkdown },
        {
          platform: 'android',
          created: isoWithOffset(new Date(at)),
          at,
          ids: { guide: ulid(at), garden: ulid(at), thread: ulid(at), comment: ulid(at) },
          drawing: { svg: svg.path, scene: scene.path },
        },
      );
      for (const note of notes) {
        this.engine.replica.adopt(note.id, note.update);
        registerNote(this.workspace, { id: note.id, folderId: null });
      }
      await this.hooks.changed();
      return { id: notes[0]!.id };
    });
  }

  /** The Inbox that captures filed as new notes go to: the notebook's own, else a derived one. */
  private inbox(): string {
    return inboxFolder(this.workspace, this.ops.salt);
  }
}

/** The longest title a clip's note takes (a page's title is rarely half this). */
const CLIP_TITLE_MAX = 300;

/** A capture's `clip` (PEN-213): its note's title and the page's address, or null. */
function clipOf(value: unknown): { readonly title: string; readonly source: string } | null {
  if (!value || typeof value !== 'object') return null;
  const clip = value as Body;
  const title = textOf(clip['title']).trim().slice(0, CLIP_TITLE_MAX);
  const source = textOf(clip['source']);
  if (!title || !/^https?:\/\//i.test(source)) {
    throw new LocalError(400, 'invalid_request', 'A clip needs a title and a web address');
  }
  return { title, source };
}

/** `clipRead` (PEN-213): the page's bytes, decoded and read as the Mac reads them. */
async function clipRead(args: Body, bytes: Uint8Array | null) {
  const [{ decodePage }, { readPage }] = await Promise.all([
    import('@penmoss/core/clip'),
    import('@penmoss/editor/clip'),
  ]);
  const url = textOf(args['url']);
  if (!bytes || !/^https?:\/\//i.test(url)) {
    throw new LocalError(400, 'invalid_request', 'A page needs its bytes and address');
  }
  const contentType = typeof args['contentType'] === 'string' ? args['contentType'] : null;
  return { page: readPage(decodePage(bytes, contentType), url, new DOMParser()) };
}

/** `clipCompose` (PEN-213): the note, from the page read, the pictures stored and the screenshot. */
async function clipCompose(args: Body) {
  const [{ composeClip }, core] = await Promise.all([
    import('@penmoss/editor/clip'),
    import('@penmoss/core'),
  ]);
  const url = textOf(args['url']);
  const stored = new Map<string, string>();
  const pictures = args['stored'];
  if (pictures && typeof pictures === 'object') {
    for (const [address, path] of Object.entries(pictures as Body)) {
      if (typeof path === 'string' && path.startsWith('attachments/')) stored.set(address, path);
    }
  }
  const shot = args['screenshot'] as Body | null | undefined;
  const screenshot =
    shot && typeof shot['path'] === 'string' && shot['path'].startsWith('attachments/')
      ? { path: shot['path'], cut: shot['cut'] === true }
      : null;
  const read = args['page'] as import('@penmoss/editor/clip').ReadPage | null | undefined;
  return composeClip(
    {
      url,
      finalUrl: textOf(args['finalUrl']) || url,
      text: textOf(args['text']),
      read: read && typeof read === 'object' ? read : null,
      stored,
      screenshot,
    },
    new DOMParser(),
    core,
  );
}

/** The owner check said no (or could not ask): nothing was changed. */
function ownerRefusal(error: unknown): NotebookAnswer {
  const coded = error as { code?: unknown; message?: unknown } | null;
  return refusal(
    403,
    typeof coded?.code === 'string' ? coded.code : 'not_confirmed',
    typeof coded?.message === 'string' ? coded.message : 'Not confirmed on this phone.',
  );
}

function sortModeOf(value: unknown): 'manual' | 'alpha' | 'modified' {
  if (value === 'manual' || value === 'alpha' || value === 'modified') return value;
  throw new LocalError(400, 'invalid_request', 'sortMode must be manual, alpha or modified');
}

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

/** A note's title and body as structure, to tell whether a merge changed what it shows. */
function noteContent(doc: Y.Doc): string {
  return JSON.stringify({ title: readTitle(doc), body: bodyOf(doc) });
}

/** A note's body as structure; `null`: an empty one's. */
function bodyOf(doc: Y.Doc | null): string {
  const read = doc ?? new Y.Doc();
  try {
    return JSON.stringify(read.get(NOTE_ROOT).toDeltaDeep().toJSON());
  } finally {
    if (!doc) read.destroy();
  }
}

/** The notes and folders a transfer names (PEN-217): `{ notes?: ids, folders?: ids }`. */
function transferItems(body: Body): TransferItems {
  const ids = (value: unknown, test: RegExp): string[] => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || !test.test(id))) {
      throw new LocalError(400, 'invalid_request', 'notes and folders must be lists of ids');
    }
    return value as string[];
  };
  const notes = ids(body['notes'], NOTE_ID);
  const folders = ids(body['folders'], FOLDER_ID);
  if (notes.length + folders.length === 0) {
    throw new LocalError(400, 'invalid_request', 'Name at least one note or folder');
  }
  return { notes, folders };
}

/** The note a call names (`id`). */
function noteIdOf(args: Body): string {
  const id = args['id'];
  if (typeof id !== 'string' || !NOTE_ID.test(id))
    throw new LocalError(400, 'invalid_request', 'id must be a note id');
  return id;
}

/** The folder a call names (`id`, or `folderId` for a folder's AI setting). */
function folderIdOf(args: Body): string {
  const id = args['id'] ?? args['folderId'];
  if (typeof id !== 'string' || !FOLDER_ID.test(id))
    throw new LocalError(400, 'invalid_request', 'Not a folder id');
  return id;
}

/** The version a History call names. */
/** The commit that made the version, when the app names it so (History's list is windowed, PEN-298). */
function commitOf(args: Body): string | undefined {
  const commit = args['commit'];
  if (commit === undefined || commit === null || commit === '') return undefined;
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit))
    throw new LocalError(400, 'invalid_request', 'Invalid commit id');
  return commit;
}

function versionOf(args: Body): number {
  const version = args['version'];
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1)
    throw new LocalError(400, 'invalid_request', 'Invalid version id');
  return version;
}

function aiValueOf(raw: unknown): AiSetting | null {
  return raw === 'inherit' || raw === 'on' || raw === 'off' ? raw : null;
}

/** A page's title for a base row: its file's name, as the base's own title column shows it. */
function rowTitle(path: string): string {
  return (path.split('/').pop() ?? '').replace(/\.[^.]+$/, '');
}

/** A comment's target as Kotlin sends it (`writer`, `session`, `label`), or null. */
function targetOf(value: unknown): { writer: string; session: string; label: string } | null {
  if (!value || typeof value !== 'object') return null;
  const { writer, session, label } = value as Record<string, unknown>;
  return typeof writer === 'string' && typeof session === 'string' && typeof label === 'string'
    ? { writer, session, label }
    : null;
}
