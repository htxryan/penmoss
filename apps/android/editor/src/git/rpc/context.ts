/**
 * Shared RPC types, state, response helpers, and argument validators for Android's engine page
 * (PEN-413, amends A1753: refusals carry `code` + `message`, never HTTP status codes).
 */
import type { AiSetting } from '@penmoss/core/ai-description';
import type { GitNotebookEngine, NotebookOps } from '@penmoss/git-notebook';
import { LocalError, type LocalNotebook, type TransferItems } from '@penmoss/git-notebook/local';
import type * as Y from '@y/y';
import type { NotebookDescriber } from '../describer';
import type { TagDescriber } from '../tag-describer';

/** One of the app's calls: its operation, its arguments, and the bytes of an upload. */
export interface NotebookCall {
  /** One operation name from `NOTEBOOK_OPS`: `tree`, `moveNote`, `putAttachment`… */
  readonly op: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly bytes: Uint8Array | null;
}

/**
 * The answer: its value (and an attachment's bytes), or a refusal carrying `code` and `message`
 * (and optional structured details such as refused settings keys/values) — no HTTP status codes.
 */
export type NotebookAnswer =
  | { readonly ok: true; readonly value: unknown; readonly bytes?: Uint8Array }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly [detail: string]: unknown;
    };

/** What the RPC handlers need from the engine host and the app. */
export interface RpcHooks {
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

/** The RPC layer's bookkeeping, saved in the engine's KV store under `RPC_STATE_KEY`. */
export interface RpcState {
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

/**
 * Persisted IndexedDB KV key for `RpcState`. Kept as `'android:server'` for on-device upgrade
 * compatibility so existing installs keep their saved epoch and sync clocks (A1735).
 */
export const RPC_STATE_KEY = 'android:server';

export const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const FOLDER_ID = /^[0-9A-Z]{26}$/;

export type Body = Record<string, unknown>;

export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

export const done = (value: unknown): NotebookAnswer => ({ ok: true, value });

export const refusal = (code: string, message: string, extra: Body = {}): NotebookAnswer => ({
  ...extra,
  ok: false,
  code,
  message,
});

function newEpoch(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `git-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function emptyState(epoch: string = newEpoch()): RpcState {
  return { epoch, clock: 0, notes: {}, gone: {}, captures: {} };
}

/** Shared context passed to every domain handler. */
export interface RpcContext {
  readonly engine: GitNotebookEngine;
  readonly ops: NotebookOps;
  readonly notebook: LocalNotebook;
  readonly hooks: RpcHooks;
  readonly workspace: Y.Doc;
  getState(): RpcState;
  saveState(next: RpcState): Promise<void>;
  write<T>(change: () => T | Promise<T>): Promise<T>;
  isDeferred(id: string, epoch: string | null): boolean;
  getDescriber(): NotebookDescriber | null;
  getTagDescriber(): TagDescriber | null;
}

export type OpHandler = (
  args: Body,
  bytes: Uint8Array | null,
) => NotebookAnswer | Promise<NotebookAnswer>;

/** The owner check said no (or could not ask): nothing was changed. */
export function ownerRefusal(error: unknown): NotebookAnswer {
  const coded = error as { code?: unknown; message?: unknown } | null;
  return refusal(
    typeof coded?.code === 'string' ? coded.code : 'not_confirmed',
    typeof coded?.message === 'string' ? coded.message : 'Not confirmed on this phone.',
  );
}

export function sortModeOf(value: unknown): 'manual' | 'alpha' | 'modified' {
  if (value === 'manual' || value === 'alpha' || value === 'modified') return value;
  throw new LocalError(400, 'invalid_request', 'sortMode must be manual, alpha or modified');
}

/** The notes and folders a transfer names (PEN-217): `{ notes?: ids, folders?: ids }`. */
export function transferItems(body: Body): TransferItems {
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
export function noteIdOf(args: Body): string {
  const id = args['id'];
  if (typeof id !== 'string' || !NOTE_ID.test(id)) {
    throw new LocalError(400, 'invalid_request', 'id must be a note id');
  }
  return id;
}

/** The folder a call names (`id`, or `folderId` for a folder's AI setting). */
export function folderIdOf(args: Body): string {
  const id = args['id'] ?? args['folderId'];
  if (typeof id !== 'string' || !FOLDER_ID.test(id)) {
    throw new LocalError(400, 'invalid_request', 'Not a folder id');
  }
  return id;
}

/** The commit that made the version, when the app names it so (History's list is windowed, PEN-298). */
export function commitOf(args: Body): string | undefined {
  const commit = args['commit'];
  if (commit === undefined || commit === null || commit === '') return undefined;
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new LocalError(400, 'invalid_request', 'Invalid commit id');
  }
  return commit;
}

export function versionOf(args: Body): number {
  const version = args['version'];
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw new LocalError(400, 'invalid_request', 'Invalid version id');
  }
  return version;
}

export function aiValueOf(raw: unknown): AiSetting | null {
  return raw === 'inherit' || raw === 'on' || raw === 'off' ? raw : null;
}

/** A comment's target as Kotlin sends it (`writer`, `session`, `label`), or null. */
export function targetOf(
  value: unknown,
): { writer: string; session: string; label: string } | null {
  if (!value || typeof value !== 'object') return null;
  const { writer, session, label } = value as Record<string, unknown>;
  return typeof writer === 'string' && typeof session === 'string' && typeof label === 'string'
    ? { writer, session, label }
    : null;
}
