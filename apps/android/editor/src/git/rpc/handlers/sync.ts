/**
 * Sync RPC handlers (`tree`, `changes`, `batch`) for Android's engine page (PEN-413).
 */
import { sha256HexText } from '@penmoss/core/attachments';
import { textHash } from '@penmoss/core/mirror';
import { titleLinks } from '@penmoss/core/links';
import { capNoteText } from '@penmoss/core/note-text';
import { effectiveParents } from '@penmoss/core/workspace';
import { isPurged, isUpdate, purgedIds } from '@penmoss/git-notebook';
import { isPluginKind } from '@penmoss/model/item';
import { readIdentity, readKey, setKey } from '@penmoss/model/note';
import {
  deviceSettings,
  fallbackFolder,
  raiseFolderKeyFloor,
  readPropertySchema,
  readTagDescriptions,
  readWorkspace,
  registerNote,
} from '@penmoss/model/workspace';
import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import {
  FOLDER_ID,
  NOTE_ID,
  done,
  refusal,
  type Body,
  type NotebookAnswer,
  type OpHandler,
  type RpcContext,
  type RpcState,
} from '../context';

const CHANGES_PAGE = 200;
const BATCH_MAX_NOTES = 50;
const BATCH_MAX_UPDATES = 200;
const EPOCH_MISMATCH = 'Epoch mismatch';
const GONE = 'Gone';

export type SyncOp = 'tree' | 'changes' | 'batch';

export function createSyncHandlers(ctx: RpcContext): Record<SyncOp, OpHandler> {
  /**
   * The last tree's hash and what it was read from (PEN-292): every part of the tree comes from
   * the replica's WorkspaceDoc or its notes, so while neither has moved the hash stands.
   */
  let treeRead: { replica: object; workspace: number; notes: number; hash: string } | null = null;

  const tree = (since: string | null) => {
    const replica = ctx.engine.replica;
    if (
      since !== null &&
      treeRead !== null &&
      treeRead.hash === since &&
      treeRead.replica === replica &&
      treeRead.workspace === replica.workspaceVersion &&
      treeRead.notes === replica.notesVersion
    ) {
      return { hash: since, unchanged: true };
    }
    const versions = { workspace: replica.workspaceVersion, notes: replica.notesVersion };
    const workspace = readWorkspace(ctx.workspace);
    const parents = effectiveParents(workspace.folders);
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const settings = ctx.ops.settings();
    const timeZone = ctx.ops.timeZone();
    const shown: Record<string, unknown> = { timeZone };
    for (const key of ['template.daily', 'template.weekly']) {
      if (typeof settings[key] === 'string') shown[key] = settings[key];
    }
    for (const [key, value] of Object.entries(settings)) {
      if (key.startsWith('badge.') && typeof value === 'string') shown[key] = value;
    }
    const kinds = new Map<string, { kind?: string; period?: string; key?: string }>();
    for (const note of workspace.notes) {
      if (isPurged(ctx.workspace, note.id)) continue;
      const info = replica.summary(note.id);
      const entry: { kind?: string; period?: string; key?: string } = {};
      if (info && (info.kind === 'daily' || info.kind === 'weekly') && info.period) {
        entry.kind = info.kind;
        entry.period = info.period;
      } else if (info?.kind === 'base') {
        entry.kind = 'base';
      } else if (info && isPluginKind(info.kind)) {
        entry.kind = info.kind;
      }
      if (info?.key) entry.key = info.key;
      if (Object.keys(entry).length > 0) kinds.set(note.id, entry);
    }
    const payload = {
      rootSortMode: workspace.rootSortMode,
      capture: { destination: 'daily', timeZone },
      settings: shown,
      device: deviceSettings(ctx.workspace),
      tagDescriptions: readTagDescriptions(ctx.workspace),
      propertySchema: readPropertySchema(ctx.workspace),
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
        .filter((note) => !isPurged(ctx.workspace, note.id))
        .map((note) => ({
          id: note.id,
          folderId: note.folderId !== null && parents.has(note.folderId) ? note.folderId : null,
          position: note.position,
          ...kinds.get(note.id),
        }))
        .sort(byId),
    };
    const hash = textHash(JSON.stringify(payload));
    treeRead = { replica, ...versions, hash };
    return hash === since ? { hash, unchanged: true } : { hash, ...payload };
  };

  /** What the last scan read, and the state it left: until one moves, a scan finds nothing. */
  let scanned: { replica: object; workspace: number; notes: number; state: RpcState } | null = null;

  const scan = async (): Promise<void> => {
    const state = ctx.getState();
    const replica = ctx.engine.replica;
    if (
      scanned !== null &&
      scanned.state === state &&
      scanned.replica === replica &&
      scanned.workspace === replica.workspaceVersion &&
      scanned.notes === replica.notesVersion
    ) {
      return;
    }
    const versions = { workspace: replica.workspaceVersion, notes: replica.notesVersion };
    let clock = state.clock;
    const notes: Record<string, { rev: number; clock: number }> = { ...state.notes };
    const gone: Record<string, number> = { ...state.gone };
    let moved = false;
    const purged = purgedIds(ctx.workspace);
    const held = new Set(ctx.engine.replica.noteIds());
    for (const id of held) {
      if (purged.has(id)) continue;
      const rev = ctx.engine.replica.rev(id);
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
    const next = moved ? { ...state, clock, notes, gone } : state;
    if (moved) await ctx.saveState(next);
    scanned = { replica, ...versions, state: next };
  };

  /**
   * Every change by its clock, sorted once per state: a phone takes a first sync in pages of
   * `CHANGES_PAGE`, and reading the whole notebook for each made that quadratic.
   */
  let listed: { state: RpcState; rows: Array<{ id: string; clock: number }> } | null = null;

  const rowsOf = (state: RpcState) => {
    if (listed?.state === state) return listed.rows;
    const rows: Array<{ id: string; clock: number }> = [];
    for (const [id, entry] of Object.entries(state.notes)) rows.push({ id, clock: entry.clock });
    for (const [id, clock] of Object.entries(state.gone)) rows.push({ id, clock });
    rows.sort((a, b) => a.clock - b.clock);
    listed = { state, rows };
    return rows;
  };

  const changes = async (since: number) => {
    await scan();
    const state = ctx.getState();
    const rows = rowsOf(state);
    let from = 0;
    for (let high = rows.length; from < high;) {
      const mid = (from + high) >> 1;
      if (rows[mid]!.clock > since) high = mid;
      else from = mid + 1;
    }
    const page = rows.slice(from, from + CHANGES_PAGE);
    const notes = page.map(({ id, clock }) => {
      if (state.gone[id] !== undefined) {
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
      const info = ctx.notebook.describe(id);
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
        .flatMap((ref) => ctx.notebook.notesByKey(ref.key).map((target) => target.id))
        .filter((target) => target !== id);
      const links = [
        ...new Set([
          ...info.links
            .map((link) => link.noteId)
            .filter((target): target is string => !!target && target !== id),
          ...keyTargets,
        ]),
      ].sort();
      // Links written before a note had their title: the phone matches them by it (A2007).
      const unresolved = titleLinks(info.links);
      return {
        id,
        clock,
        seq: clock,
        ...(info.key ? { key: info.key } : {}),
        title: info.title,
        excerpt: info.excerpt,
        updatedAt: info.updatedAt,
        deleted: info.deleted,
        ...(info.kind === 'daily' || info.kind === 'weekly'
          ? { kind: info.kind, period: info.period }
          : info.kind === 'base' || isPluginKind(info.kind)
            ? { kind: info.kind }
            : {}),
        links,
        ...(unresolved.length > 0 ? { unresolved } : {}),
        tags: info.deleted ? [] : [...info.tags].sort(),
        ...(info.deleted || Object.keys(info.properties).length === 0
          ? {}
          : { properties: info.properties }),
      };
    });
    const hasMore = rows.length - from > CHANGES_PAGE;
    return { clock: hasMore ? (page.at(-1)?.clock ?? since) : state.clock, hasMore, notes };
  };

  const textPart = async (entry: Body, id: string) => {
    if (entry['text'] !== true) return {};
    const info = ctx.notebook.describe(id);
    if (!info) return {};
    const text = capNoteText(info.text);
    const headings = capNoteText(info.headings);
    const hash = await sha256HexText(`${text}\u0000${headings}`);
    return entry['textHash'] === hash ? { textHash: hash } : { text, headings, textHash: hash };
  };

  const fileFirstUpload = (id: string, folder: unknown): { folderId: string | null } | null => {
    if (readWorkspace(ctx.workspace).notes.some((note) => note.id === id)) return null;
    let folderId = typeof folder === 'string' && FOLDER_ID.test(folder) ? folder : null;
    if (
      folderId !== null &&
      !readWorkspace(ctx.workspace).folders.some((each) => each.id === folderId)
    ) {
      const place = fallbackFolder(ctx.workspace, folderId);
      folderId = 'folderId' in place ? place.folderId : null;
    }
    registerNote(ctx.workspace, { id, folderId });
    const doc = ctx.ops.note(id);
    if (doc && !readKey(doc) && (readIdentity(doc).kind ?? 'note') === 'note') {
      const allocated = ctx.ops.allocateKeyForFolder(folderId);
      if (allocated) {
        doc.transact(() => setKey(doc, allocated.key));
        if (allocated.counterFolderId !== null) {
          raiseFolderKeyFloor(ctx.workspace, allocated.counterFolderId, allocated.number);
        }
      }
    }
    return { folderId };
  };

  const exchange = async (entry: Body) => {
    const id = entry['id'] as string;
    const epoch = typeof entry['epoch'] === 'string' ? entry['epoch'] : null;
    const list = Array.isArray(entry['update']) ? (entry['update'] as string[]) : [];
    const replica = ctx.engine.replica;
    const currentEpoch = ctx.getState().epoch;
    if (isPurged(ctx.workspace, id) || ctx.engine.withheld()[id] !== undefined) {
      return {
        id,
        epoch: null,
        update: '',
        error: epoch !== null || list.length > 0 ? GONE : null,
      };
    }
    if (ctx.isDeferred(id, epoch)) {
      return { id, epoch: null, update: '', error: null, deferred: true };
    }
    const existing = replica.note(id);
    if (epoch !== null && epoch !== currentEpoch) {
      if (!existing) return { id, epoch: null, update: '', error: GONE };
      return {
        id,
        epoch: currentEpoch,
        update: toBase64(Y.encodeStateAsUpdate(existing)),
        stateVector: toBase64(Y.encodeStateVector(existing)),
        error: EPOCH_MISMATCH,
        ...(await textPart(entry, id)),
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
    if (entry['folderId'] !== undefined && (applied ?? 0) > 0) {
      filed = fileFirstUpload(id, entry['folderId']);
    }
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
      epoch: currentEpoch,
      update: toBase64(update),
      stateVector: toBase64(Y.encodeStateVector(doc)),
      error,
      ...(applied === undefined ? {} : { applied }),
      ...(await textPart(entry, id)),
      ...(filed ? { filed } : {}),
    };
  };

  const batch = async (body: Body): Promise<NotebookAnswer> => {
    const entries = body['notes'];
    if (!Array.isArray(entries) || entries.length > BATCH_MAX_NOTES) {
      return refusal('invalid_request', `notes must be an array of at most ${BATCH_MAX_NOTES}`);
    }
    for (const entry of entries as unknown[]) {
      const id = (entry as Body | null)?.['id'];
      if (typeof id !== 'string' || !NOTE_ID.test(id)) {
        return refusal('invalid_request', 'Each note needs an id');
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
        return refusal('invalid_request', `update must be a list of at most ${BATCH_MAX_UPDATES}`);
      }
    }
    const uploads = (entries as Body[]).some(
      (entry) => Array.isArray(entry['update']) && (entry['update'] as unknown[]).length > 0,
    );
    const run = async () => {
      const out: unknown[] = [];
      for (const entry of entries as Body[]) out.push(await exchange(entry));
      return out;
    };
    const notes = uploads ? await ctx.write(run) : await run();
    return done({ notes });
  };

  return {
    tree: (args) => done(tree(typeof args['since'] === 'string' ? args['since'] : null)),
    changes: async (args) => {
      const since = args['since'] ?? 0;
      if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 0) {
        return refusal('invalid_request', 'since must be a clock value');
      }
      return done(await changes(since));
    },
    batch: (args) => batch(args),
  };
}
