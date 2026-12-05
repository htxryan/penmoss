/**
 * This oracle owns Folder Trash's promise that deleting a folder loses nothing and restoring it
 * puts it back, checked on the WorkspaceDoc that `deleteFolder`, `restoreFolder` and
 * `readFolderTrash` leave behind. It owns those three functions in `src/workspace-trash.ts`.
 *
 * ```ts
 * deleteFolder(doc, 'projects') // → its notes move up to its parent, after the notes there, in order
 * readFolderTrash(doc) // → lists 'projects' with how many subfolders and notes it held
 * restoreFolder(doc, 'projects') // → each folder back as it was: name, place, sort, shared order, AI
 *                                // → each note back where it was, unless it moved or went since
 * ```
 *
 * Why does a restored folder's own record have to match more than its name and place? A folder
 * whose notes sit between its subfolders (its subfolders and notes share one Manual order) shows
 * them that way only while the folder says so; a restore that forgets it puts every subfolder
 * back above every note.
 *
 * Three parts carry the promise. The record: what the delete writes to Trash for the folder and
 * each subfolder. The move-up: the delete sends every note in the deleted folders to the deleted
 * folder's parent. The landing: where the delete put each note, which a restore compares with
 * where the note is now, to tell a note left alone from one moved since.
 *
 * - For every workspace and folder, the delete never deletes a note: the folder and every folder
 *   under it leave the tree, and their notes land in its parent, after the notes already there,
 *   "the folder's own first, then each subfolder's, depth first" (workspace-trash.ts:196-214).
 * - For every edit made after the delete, a restore brings back the folder and its subfolders
 *   "with its subfolders, their order and sort" (workspace-trash.ts:329), into the folder it was
 *   in, or the nearest folder above it still in the tree (workspace-trash.ts:306); each note
 *   comes back to its folder and place "unless it was moved or deleted since" (:331), and nothing
 *   else in the tree changes.
 * - For every state, Trash lists each deleted folder with its subfolder and note counts, and a
 *   restored folder leaves the list (workspace-trash.ts:3).
 * - None of these calls throws on a legal workspace.
 *
 * The model is a naive reference of who is in which folder: folder parents, each note's folder
 * and a landing stamp that changes on every move, and each Trash record. It never sees an order
 * key. Where the promise is about keys, the check compares production with itself across the
 * three snapshots (before the delete, before the restore, after it): a restored record must equal
 * its record before the delete it undoes (Trash keeps a folder's latest delete). The histories
 * build a workspace, delete a target, make further edits (moves, renames, sorts, a shared order,
 * AI settings, more deletes and restores, including the target's parent and the target itself)
 * and restore the target.
 *
 * Limits: every delete runs at one time, so Trash's 30-day purge, and the refusal it causes when
 * Trash forgets a parent, are not reached. The records the server's repair writes (`note:` and
 * `folder:` keys) and concurrent devices are not generated. Folders are always moved to legal
 * places, so stored and shown parents agree. Where a restored folder lands when its folder is
 * gone follows the nearest-folder rule; the `parentId` field's comment (workspace-trash.ts:38)
 * says the top level, and that disagreement is not judged here.
 */
import fc from 'fast-check';
import { describe } from 'vitest';
import { differs, oracleProperty, pass, type Observation, type Verdict } from '@tanstack/oracles';
import * as Y from '@y/y';
import {
  createFolder,
  deleteFolder,
  endPosition,
  moveFolder,
  moveNote,
  readFolderTrash,
  readWorkspace,
  registerNote,
  renameFolder,
  restoreFolder,
  setFolderAiDescription,
  setSortMode,
  setTogether,
  unregisterNote,
} from '../src/workspace';

// ---------------------------------------------------------------------------------------------
// Histories: abstract steps whose numbers pick among what exists; `resolve` makes them concrete.

type Step =
  | { readonly kind: 'folder'; readonly parent: number }
  | { readonly kind: 'note'; readonly folder: number }
  | { readonly kind: 'moveNote'; readonly note: number; readonly folder: number }
  | { readonly kind: 'moveFolder'; readonly folder: number; readonly parent: number }
  | { readonly kind: 'rename'; readonly folder: number; readonly name: number }
  | { readonly kind: 'sort'; readonly folder: number; readonly mode: number }
  | { readonly kind: 'together'; readonly folder: number }
  | { readonly kind: 'ai'; readonly folder: number; readonly value: number }
  | { readonly kind: 'unregister'; readonly note: number }
  | { readonly kind: 'delete'; readonly folder: number }
  | { readonly kind: 'restore'; readonly trash: number };

interface History {
  readonly setup: readonly Step[];
  readonly target: number;
  readonly between: readonly Step[];
}

const pick = fc.nat({ max: 20 });
const step: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constant('folder' as const), parent: pick }), weight: 4 },
  { arbitrary: fc.record({ kind: fc.constant('note' as const), folder: pick }), weight: 5 },
  fc.record({ kind: fc.constant('moveNote' as const), note: pick, folder: pick }),
  fc.record({ kind: fc.constant('moveFolder' as const), folder: pick, parent: pick }),
  fc.record({ kind: fc.constant('rename' as const), folder: pick, name: pick }),
  fc.record({ kind: fc.constant('sort' as const), folder: pick, mode: pick }),
  fc.record({ kind: fc.constant('together' as const), folder: pick }),
  fc.record({ kind: fc.constant('ai' as const), folder: pick, value: pick }),
  fc.record({ kind: fc.constant('unregister' as const), note: pick }),
  fc.record({ kind: fc.constant('delete' as const), folder: pick }),
  fc.record({ kind: fc.constant('restore' as const), trash: pick }),
);
const arbitrary: fc.Arbitrary<History> = fc.record({
  setup: fc.array(step, { maxLength: 14 }),
  target: pick,
  between: fc.array(step, { maxLength: 6 }),
});

// The plan: concrete calls with ids. Every note move gets an order key with a fraction no other
// call makes (the app's own keys have none), so a note is back at its landing only if a restore
// put it there.
type Action =
  | { readonly kind: 'folder'; readonly id: string; readonly parent: string | null }
  | { readonly kind: 'note'; readonly id: string; readonly folder: string | null }
  | {
      readonly kind: 'moveNote';
      readonly id: string;
      readonly folder: string | null;
      readonly key: string;
    }
  | { readonly kind: 'moveFolder'; readonly id: string; readonly parent: string | null }
  | { readonly kind: 'rename'; readonly id: string; readonly name: string }
  | { readonly kind: 'sort'; readonly id: string; readonly mode: 'manual' | 'alpha' | 'modified' }
  | { readonly kind: 'together'; readonly id: string }
  | { readonly kind: 'ai'; readonly id: string; readonly value: 'inherit' | 'on' | 'off' }
  | { readonly kind: 'unregister'; readonly id: string }
  | { readonly kind: 'delete'; readonly id: string }
  | { readonly kind: 'restore'; readonly id: string };

interface Plan {
  readonly setup: readonly Action[];
  readonly target: string;
  readonly between: readonly Action[];
}

const NAMES = ['Projects', 'Garden', 'Archive', 'Inbox'] as const;
const MODES = ['manual', 'alpha', 'modified'] as const;
const AI = ['inherit', 'on', 'off'] as const;
const FRACTION = '123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const fractionKey = (n: number): string => {
  let digits = '';
  for (let rest = n + 1; rest > 0; rest = Math.floor(rest / FRACTION.length)) {
    digits = FRACTION[rest % FRACTION.length]! + digits;
  }
  return `a5${digits}`;
};

/** Makes the abstract steps concrete, using the model's own state for what exists (legality). */
function resolve(history: History): Plan {
  let state = emptyState();
  let folders = 0;
  let notes = 0;
  let keys = 0;
  const concrete = (raw: Step): Action | null => {
    const live = [...state.folders.keys()];
    const liveNotes = [...state.notes.keys()];
    const among = <T>(list: readonly T[], n: number): T | undefined => list[n % list.length];
    switch (raw.kind) {
      case 'folder':
        return {
          kind: 'folder',
          id: `f${++folders}`,
          parent: [null, ...live][raw.parent % (live.length + 1)]!,
        };
      case 'note':
        return {
          kind: 'note',
          id: `n${++notes}`,
          folder: [null, ...live][raw.folder % (live.length + 1)]!,
        };
      case 'moveNote': {
        const id = among(liveNotes, raw.note);
        if (id === undefined) return null;
        const folder = [null, ...live][raw.folder % (live.length + 1)]!;
        return { kind: 'moveNote', id, folder, key: fractionKey(keys++) };
      }
      case 'moveFolder': {
        const id = among(live, raw.folder);
        if (id === undefined) return null;
        const places = [null, ...live.filter((other) => !within(state, other, id))];
        return { kind: 'moveFolder', id, parent: places[raw.parent % places.length]! };
      }
      case 'rename': {
        const id = among(live, raw.folder);
        return id === undefined
          ? null
          : { kind: 'rename', id, name: NAMES[raw.name % NAMES.length]! };
      }
      case 'sort': {
        const id = among(live, raw.folder);
        return id === undefined
          ? null
          : { kind: 'sort', id, mode: MODES[raw.mode % MODES.length]! };
      }
      case 'together': {
        const id = among(live, raw.folder);
        return id === undefined ? null : { kind: 'together', id };
      }
      case 'ai': {
        const id = among(live, raw.folder);
        return id === undefined ? null : { kind: 'ai', id, value: AI[raw.value % AI.length]! };
      }
      case 'unregister': {
        const id = among(liveNotes, raw.note);
        return id === undefined ? null : { kind: 'unregister', id };
      }
      case 'delete': {
        const id = among(live, raw.folder);
        return id === undefined ? null : { kind: 'delete', id };
      }
      case 'restore': {
        const id = among([...state.trash.keys()], raw.trash);
        return id === undefined ? null : { kind: 'restore', id };
      }
    }
  };
  const run = (steps: readonly Step[]): Action[] => {
    const out: Action[] = [];
    for (const raw of steps) {
      const action = concrete(raw);
      if (action === null) continue;
      out.push(action);
      state = apply(state, action).state;
    }
    return out;
  };
  const setup = run(history.setup);
  if (state.folders.size === 0) {
    const action: Action = { kind: 'folder', id: `f${++folders}`, parent: null };
    setup.push(action);
    state = apply(state, action).state;
  }
  const live = [...state.folders.keys()];
  const target = live[history.target % live.length]!;
  state = apply(state, { kind: 'delete', id: target }).state;
  const between = run(history.between);
  return { setup, target, between };
}

// ---------------------------------------------------------------------------------------------
// The model: who is in which folder. No order keys; a note's `landing` changes on every move.

interface TrashRecord {
  readonly parent: string | null;
  readonly subfolders: readonly { readonly id: string; readonly parent: string | null }[];
  readonly notes: readonly {
    readonly id: string;
    readonly folder: string;
    readonly landing: number;
    readonly movedTo: string | null;
    readonly movedLanding: number;
  }[];
}

interface State {
  readonly folders: ReadonlyMap<string, string | null>;
  readonly notes: ReadonlyMap<string, { readonly folder: string | null; readonly landing: number }>;
  readonly trash: ReadonlyMap<string, TrashRecord>;
  readonly landings: number;
}

interface RestoreResult {
  readonly restored: boolean;
  readonly parentGone: boolean;
  readonly parentId?: string | null;
  readonly notes: number;
  readonly skipped: readonly string[];
  readonly refused?: true;
}

const emptyState = (): State => ({
  folders: new Map(),
  notes: new Map(),
  trash: new Map(),
  landings: 0,
});

/** Whether `id` is `ancestor` or below it. */
function within(state: State, id: string | null, ancestor: string): boolean {
  for (let at = id; at !== null; at = state.folders.get(at) ?? null)
    if (at === ancestor) return true;
  return false;
}

/** The nearest folder at or above `id` still in the tree, through Trash's records (:306). */
function fallback(state: State, id: string | null): { folder: string | null } | 'refused' {
  const gone = new Map<string, string | null>();
  for (const [recordId, record] of state.trash) {
    gone.set(recordId, record.parent);
    for (const sub of record.subfolders) gone.set(sub.id, sub.parent);
  }
  const seen = new Set<string>();
  for (let at = id; ;) {
    if (at === null || state.folders.has(at)) return { folder: at };
    if (!gone.has(at) || seen.has(at)) return 'refused';
    seen.add(at);
    at = gone.get(at)!;
  }
}

/** One action's effect on who is where; a restore also gives its result. */
function apply(state: State, action: Action): { state: State; result?: RestoreResult } {
  const folders = new Map(state.folders);
  const notes = new Map(state.notes);
  const trash = new Map(state.trash);
  let landings = state.landings;
  const next = (): State => ({ folders, notes, trash, landings });
  switch (action.kind) {
    case 'folder':
      folders.set(action.id, action.parent);
      return { state: next() };
    case 'note':
      notes.set(action.id, { folder: action.folder, landing: ++landings });
      return { state: next() };
    case 'moveNote':
      notes.set(action.id, { folder: action.folder, landing: ++landings });
      return { state: next() };
    case 'moveFolder':
      folders.set(action.id, action.parent);
      return { state: next() };
    case 'unregister':
      notes.delete(action.id);
      return { state: next() };
    case 'delete': {
      // The folder and everything under it go; their notes land in its parent (:196-197).
      const destination = state.folders.get(action.id) ?? null;
      const doomed = [...state.folders.keys()].filter((id) => within(state, id, action.id));
      const moved: TrashRecord['notes'][number][] = [];
      for (const [id, note] of state.notes) {
        if (note.folder === null || !doomed.includes(note.folder)) continue;
        const movedLanding = ++landings;
        moved.push({
          id,
          folder: note.folder,
          landing: note.landing,
          movedTo: destination,
          movedLanding,
        });
        notes.set(id, { folder: destination, landing: movedLanding });
      }
      trash.set(action.id, {
        parent: destination,
        subfolders: doomed
          .filter((id) => id !== action.id)
          .map((id) => ({ id, parent: state.folders.get(id) ?? null })),
        notes: moved,
      });
      for (const id of doomed) folders.delete(id);
      return { state: next() };
    }
    case 'restore': {
      const nothing: RestoreResult = { restored: false, parentGone: false, notes: 0, skipped: [] };
      const record = state.trash.get(action.id);
      if (!record) return { state, result: nothing };
      if (state.folders.has(action.id)) {
        trash.delete(action.id);
        return { state: next(), result: nothing };
      }
      const parentGone = record.parent !== null && !state.folders.has(record.parent);
      const place = fallback(state, record.parent);
      if (place === 'refused') return { state, result: { ...nothing, refused: true } };
      const subfolders = record.subfolders.filter((sub) => !state.folders.has(sub.id));
      const coming = new Set([action.id, ...subfolders.map((sub) => sub.id)]);
      folders.set(action.id, place.folder);
      for (const sub of subfolders) {
        // A subfolder comes back under its own folder, which comes back with it (:329).
        folders.set(
          sub.id,
          sub.parent === null || coming.has(sub.parent) || state.folders.has(sub.parent)
            ? sub.parent
            : action.id,
        );
      }
      const skipped: string[] = [];
      let back = 0;
      for (const note of record.notes) {
        const now = state.notes.get(note.id);
        // "unless it was moved or deleted since" (:331)
        if (!now || now.folder !== note.movedTo || now.landing !== note.movedLanding) {
          skipped.push(note.id);
          continue;
        }
        notes.set(note.id, { folder: note.folder, landing: note.landing });
        back += 1;
      }
      trash.delete(action.id);
      return {
        state: next(),
        result: { restored: true, parentGone, parentId: place.folder, notes: back, skipped },
      };
    }
    case 'rename':
    case 'sort':
    case 'together':
    case 'ai':
      return { state };
  }
}

interface Membership {
  readonly folders: Readonly<Record<string, string | null>>;
  readonly notes: Readonly<Record<string, string | null>>;
  readonly trash: readonly {
    readonly id: string;
    readonly folders: number;
    readonly notes: number;
  }[];
}

const membership = (state: State): Membership => ({
  folders: Object.fromEntries(state.folders),
  notes: Object.fromEntries([...state.notes].map(([id, note]) => [id, note.folder])),
  trash: [...state.trash]
    .map(([id, record]) => ({ id, folders: record.subfolders.length, notes: record.notes.length }))
    .sort((a, b) => (a.id < b.id ? -1 : 1)),
});

interface Expected {
  readonly afterDelete: Membership & {
    readonly moved: readonly string[];
    readonly destination: string | null;
  };
  readonly beforeRestore: Membership;
  readonly restore: RestoreResult;
  readonly afterRestore: Membership;
  /** Notes the restore puts back where they were before the delete. */
  readonly back: readonly string[];
  /** Folders the restore brings back, each as it was before the delete. */
  readonly restoredFolders: readonly string[];
  /**
   * The checkpoint holding the tree as it was before the delete the restore undoes: the target
   * can be restored and deleted again in between, and Trash keeps only its latest delete.
   */
  readonly source: string;
  readonly states: readonly string[];
}

function model(plan: Plan): Expected {
  let state = emptyState();
  for (const action of plan.setup) state = apply(state, action).state;
  const beforeDelete = state;
  state = apply(state, { kind: 'delete', id: plan.target }).state;
  const record = state.trash.get(plan.target)!;
  const afterDelete = {
    ...membership(state),
    moved: record.notes.map((note) => note.id),
    destination: record.parent,
  };
  const states = new Set<string>();
  let source = 'before delete';
  for (const [index, action] of plan.between.entries()) {
    if (action.kind === 'delete' && action.id === record.parent) states.add('parent gone');
    if (action.kind === 'delete' && action.id === plan.target) {
      source = `before step ${index}`;
      states.add('deleted again');
    }
    state = apply(state, action).state;
  }
  const beforeRestore = state;
  const { state: restored, result } = apply(state, { kind: 'restore', id: plan.target });
  const undone = beforeRestore.trash.get(plan.target) ?? {
    parent: null,
    subfolders: [],
    notes: [],
  };
  const back = undone.notes
    .filter((note) => !result!.skipped.includes(note.id))
    .map((note) => note.id);
  const restoredFolders = result!.restored
    ? [
        plan.target,
        ...undone.subfolders.map((sub) => sub.id).filter((id) => !beforeRestore.folders.has(id)),
      ]
    : [];
  if (record.subfolders.length > 0) states.add('subfolders');
  if (record.notes.length > 0) states.add('notes moved up');
  if (result!.skipped.length > 0) states.add('note moved since');
  if (result!.parentGone) states.add('parent gone');
  const shared = [plan.target, ...record.subfolders.map((sub) => sub.id)];
  if (plan.setup.some((action) => action.kind === 'together' && shared.includes(action.id))) {
    states.add('shared order');
  }
  if (beforeDelete.trash.size > 0) states.add('trash not empty');
  return {
    afterDelete,
    beforeRestore: membership(beforeRestore),
    restore: result!,
    afterRestore: membership(restored),
    back,
    restoredFolders,
    source,
    states: [...states],
  };
}

// ---------------------------------------------------------------------------------------------
// The driver: the real WorkspaceDoc, observed as plain data at four checkpoints.

const NOW = 1_000_000;

interface FolderSeen {
  readonly name: string;
  readonly parent: string | null;
  readonly position: string;
  readonly sortMode: string;
  readonly together: boolean;
  readonly ai: string | null;
}
interface Snapshot {
  readonly folders: Readonly<Record<string, FolderSeen>>;
  readonly notes: Readonly<
    Record<string, { readonly folder: string | null; readonly position: string }>
  >;
  readonly trash: readonly {
    readonly id: string;
    readonly folders: number;
    readonly notes: number;
  }[];
}

function snapshot(doc: Y.Doc): Snapshot {
  const workspace = readWorkspace(doc);
  return {
    folders: Object.fromEntries(
      workspace.folders.map((folder) => [
        folder.id,
        {
          name: folder.name,
          parent: folder.parentId,
          position: folder.position,
          sortMode: folder.sortMode,
          together: folder.together === true,
          ai: folder.aiDescription ?? null,
        },
      ]),
    ),
    notes: Object.fromEntries(
      workspace.notes.map((note) => [note.id, { folder: note.folderId, position: note.position }]),
    ),
    trash: readFolderTrash(doc, NOW)
      .map((entry) => ({ id: entry.id, folders: entry.folders, notes: entry.notes }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

function perform(doc: Y.Doc, action: Action): void {
  switch (action.kind) {
    case 'folder':
      return createFolder(doc, { id: action.id, name: 'Folder', parentId: action.parent });
    case 'note':
      return registerNote(doc, { id: action.id, folderId: action.folder });
    case 'moveNote':
      return moveNote(doc, action.id, action.folder, action.key);
    case 'moveFolder':
      return moveFolder(doc, action.id, action.parent, endPosition(doc, action.parent, 'folders'));
    case 'rename':
      return renameFolder(doc, action.id, action.name);
    case 'sort':
      return setSortMode(doc, action.id, action.mode);
    case 'together':
      return setTogether(doc, action.id);
    case 'ai':
      return setFolderAiDescription(doc, action.id, action.value);
    case 'unregister':
      return unregisterNote(doc, action.id);
    case 'delete':
      return deleteFolder(doc, action.id, null, { now: NOW });
    case 'restore':
      restoreFolder(doc, action.id);
      return;
  }
}

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void): void {
  const doc = new Y.Doc();
  try {
    for (const action of plan.setup) perform(doc, action);
    observe('before delete', snapshot(doc));
    deleteFolder(doc, plan.target, null, { now: NOW });
    observe('after delete', snapshot(doc));
    for (const [index, action] of plan.between.entries()) {
      observe(`before step ${index}`, snapshot(doc));
      perform(doc, action);
    }
    observe('before restore', snapshot(doc));
    const result = restoreFolder(doc, plan.target);
    observe('restore result', {
      restored: result.restored,
      parentGone: result.parentGone,
      ...('parentId' in result ? { parentId: result.parentId } : {}),
      notes: result.notes,
      skipped: [...result.skipped].sort(),
      ...(result.refused ? { refused: true } : {}),
    });
    observe('after restore', snapshot(doc));
  } catch (error) {
    observe('error', error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  } finally {
    doc.destroy();
  }
}

// ---------------------------------------------------------------------------------------------
// The check.

const seen = (trace: readonly Observation[], checkpoint: string): Snapshot | undefined =>
  trace.find((observation) => observation.checkpoint === checkpoint)?.value as Snapshot | undefined;

/** "Compares by order key, then id, so every client shows the same order" (core order.ts). */
const byOrder = (a: { position: string; id: string }, b: { position: string; id: string }) =>
  a.position !== b.position ? (a.position < b.position ? -1 : 1) : a.id < b.id ? -1 : 1;

/** The deleted notes in the order the delete owes (:214), from the tree before it. */
function visitOrder(before: Snapshot, target: string): string[] {
  const out: string[] = [];
  const visit = (folder: string) => {
    out.push(
      ...Object.entries(before.notes)
        .filter(([, note]) => note.folder === folder)
        .map(([id, note]) => ({ id, position: note.position }))
        .sort(byOrder)
        .map((note) => note.id),
    );
    for (const sub of Object.entries(before.folders)
      .filter(([, record]) => record.parent === folder)
      .map(([id, record]) => ({ id, position: record.position }))
      .sort(byOrder)) {
      visit(sub.id);
    }
  };
  visit(target);
  return out;
}

const parentsOf = (snap: Snapshot) =>
  Object.fromEntries(Object.entries(snap.folders).map(([id, folder]) => [id, folder.parent]));
const foldersOf = (snap: Snapshot) =>
  Object.fromEntries(Object.entries(snap.notes).map(([id, note]) => [id, note.folder]));

const LAW_THROW = 'no throw';
const LAW_DELETE = 'delete moves notes up';
const LAW_RESTORE = 'restore puts it back';
const LAW_TRASH = 'trash lists what it holds';

function checkDelete(
  plan: Plan,
  trace: readonly Observation[],
  expected: Expected,
): Verdict | undefined {
  const before = seen(trace, 'before delete')!;
  const after = seen(trace, 'after delete')!;
  const { destination, moved } = expected.afterDelete;
  const landed = Object.entries(after.notes)
    .filter(([, note]) => note.folder === destination)
    .map(([id, note]) => ({ id, position: note.position }))
    .sort(byOrder)
    .map((note) => note.id);
  return (
    differs('after delete', LAW_DELETE, parentsOf(after), expected.afterDelete.folders) ??
    differs('after delete', LAW_DELETE, foldersOf(after), expected.afterDelete.notes) ??
    differs(
      'after delete',
      LAW_DELETE,
      landed.slice(landed.length - moved.length),
      visitOrder(before, plan.target),
      'the moved notes are not last in their new folder, in the order they had',
    )
  );
}

function checkRestore(trace: readonly Observation[], expected: Expected): Verdict | undefined {
  const before = seen(trace, expected.source)!;
  const between = seen(trace, 'before restore')!;
  const after = seen(trace, 'after restore')!;
  const result = trace.find((observation) => observation.checkpoint === 'restore result')?.value;
  const parents = expected.afterRestore.folders;
  const owedFolders = Object.fromEntries(
    Object.keys(after.folders).map((id) => [
      id,
      expected.restoredFolders.includes(id)
        ? { ...before.folders[id]!, parent: parents[id] ?? null }
        : between.folders[id],
    ]),
  );
  const owedNotes = Object.fromEntries(
    Object.keys(after.notes).map((id) => [
      id,
      expected.back.includes(id) ? before.notes[id] : between.notes[id],
    ]),
  );
  return (
    differs('before restore', LAW_RESTORE, parentsOf(between), expected.beforeRestore.folders) ??
    differs('before restore', LAW_RESTORE, foldersOf(between), expected.beforeRestore.notes) ??
    differs('restore result', LAW_RESTORE, result, {
      ...expected.restore,
      skipped: [...expected.restore.skipped].sort(),
    }) ??
    differs('after restore', LAW_RESTORE, parentsOf(after), parents) ??
    differs('after restore', LAW_RESTORE, foldersOf(after), expected.afterRestore.notes) ??
    differs(
      'after restore',
      LAW_RESTORE,
      after.folders,
      owedFolders,
      'a folder did not come back as it was',
    ) ??
    differs(
      'after restore',
      LAW_RESTORE,
      after.notes,
      owedNotes,
      'a note did not come back where it was',
    )
  );
}

function check(plan: Plan, trace: readonly Observation[], expected: Expected): Verdict {
  const error = trace.find((observation) => observation.checkpoint === 'error');
  if (error) return differs('error', LAW_THROW, error.value, null, 'a call threw')!;
  return (
    checkDelete(plan, trace, expected) ??
    differs(
      'after delete',
      LAW_TRASH,
      seen(trace, 'after delete')!.trash,
      expected.afterDelete.trash,
    ) ??
    differs(
      'after restore',
      LAW_TRASH,
      seen(trace, 'after restore')!.trash,
      expected.afterRestore.trash,
    ) ??
    checkRestore(trace, expected) ??
    pass
  );
}

// ---------------------------------------------------------------------------------------------
// Constructed histories: each reaches one edge every run. Folder numbers count from 1 in
// creation order; 0 picks the top level.

const tree: readonly Step[] = [
  { kind: 'folder', parent: 0 }, // f1, the target
  { kind: 'folder', parent: 1 }, // f2 in f1
  { kind: 'folder', parent: 2 }, // f3 in f2
  { kind: 'note', folder: 1 },
  { kind: 'note', folder: 2 },
  { kind: 'note', folder: 3 },
  { kind: 'note', folder: 1 },
  { kind: 'note', folder: 0 },
];

describe('Folder Trash', () => {
  oracleProperty({
    id: 'workspace-trash',
    law: {
      statement:
        'For every workspace, folder and later edits: deleting the folder moves its notes, and ' +
        'its subfolders’ notes, to its parent after the notes there, in order; restoring brings ' +
        'back each folder as it was (name, place, sort mode, shared order, AI setting) into the ' +
        'folder it was in or the nearest one above, and each note to where it was unless it ' +
        'moved or went since; Trash lists each deleted folder with its counts; nothing throws.',
      authority:
        'packages/model/src/workspace-trash.ts:2-3, :196-214 (deleteFolder), :306, :329-332 ' +
        '(restoreFolder); packages/core/src/workspace/tree.ts:22 (a shared Manual order).',
      limits:
        'One delete time, so the 30-day purge and the refusal it causes are not reached; no ' +
        'server repair records; no concurrent devices; the top-level-versus-nearest-folder ' +
        'wording of TrashedFolder.parentId is not judged.',
    },
    owns: [
      'src/workspace-trash.ts#deleteFolder',
      'src/workspace-trash.ts#restoreFolder',
      'src/workspace-trash.ts#readFolderTrash',
    ],
    histories: {
      arbitrary,
      runs: 100,
      fixedSeeds: [1],
      states: ['subfolders', 'notes moved up', 'note moved since', 'parent gone', 'shared order'],
      measured: ['trash not empty', 'deleted again'],
      constructed: [
        {
          name: 'a folder with subfolders and notes',
          enters: ['subfolders', 'notes moved up'],
          build: (): History => ({ setup: tree, target: 0, between: [] }),
        },
        {
          name: 'a note moved after the delete',
          enters: ['subfolders', 'notes moved up', 'note moved since'],
          build: (): History => ({
            setup: tree,
            target: 0,
            between: [{ kind: 'moveNote', note: 0, folder: 0 }],
          }),
        },
        {
          name: 'the parent deleted after the delete',
          enters: ['subfolders', 'notes moved up', 'note moved since', 'parent gone'],
          build: (): History => ({
            setup: [
              { kind: 'folder', parent: 0 },
              ...tree.map((s) =>
                s.kind === 'folder'
                  ? { ...s, parent: s.parent + 1 }
                  : s.kind === 'note' && s.folder > 0
                    ? { ...s, folder: s.folder + 1 }
                    : s,
              ),
            ],
            target: 1,
            between: [{ kind: 'delete', folder: 0 }],
          }),
        },
        {
          name: 'a folder whose notes sit among its subfolders',
          enters: ['subfolders', 'notes moved up', 'shared order'],
          build: (): History => ({
            setup: [...tree, { kind: 'together', folder: 0 }],
            target: 0,
            between: [],
          }),
        },
      ],
    },
    resolve,
    model: (plan) => model(plan),
    reached: (_plan, _trace, expected) => expected.states,
    driver,
    check,
    calibrations: [
      {
        name: 'a moved note dropped',
        law: LAW_DELETE,
        history: { constructed: 'a folder with subfolders and notes' },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === 'after delete'
              ? {
                  ...o,
                  value: {
                    ...(o.value as Snapshot),
                    notes: Object.fromEntries(Object.entries((o.value as Snapshot).notes).slice(1)),
                  },
                }
              : o,
          ),
      },
      {
        name: 'a restored folder renamed',
        law: LAW_RESTORE,
        history: { constructed: 'a note moved after the delete' },
        corrupt: (trace) =>
          trace.map((o) => {
            if (o.checkpoint !== 'after restore') return o;
            const snap = o.value as Snapshot;
            const f1 = snap.folders['f1'];
            return f1
              ? {
                  ...o,
                  value: { ...snap, folders: { ...snap.folders, f1: { ...f1, name: 'Wrong' } } },
                }
              : o;
          }),
      },
      {
        name: 'a trash count off by one',
        law: LAW_TRASH,
        history: { constructed: 'a folder with subfolders and notes' },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === 'after delete'
              ? {
                  ...o,
                  value: {
                    ...(o.value as Snapshot),
                    trash: (o.value as Snapshot).trash.map((t) => ({ ...t, notes: t.notes + 1 })),
                  },
                }
              : o,
          ),
      },
      {
        name: 'a call that throws',
        law: LAW_THROW,
        history: { constructed: 'a folder with subfolders and notes' },
        corrupt: (trace) => [...trace, { checkpoint: 'error', value: 'Error: boom' }],
      },
    ],
  });
});
