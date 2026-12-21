/**
 * Non-RPC channel recovery operations for Android's engine page (A855, A886, PEN-413):
 * holding/releasing Room's old-epoch copies, recovering unsent edits after WebView IndexedDB
 * eviction, keeping/forgetting withheld copies, and extracting readable markdown from old copies.
 */
import { ulid } from '@penmoss/core/ids';
import { displayTitle } from '@penmoss/core/titles';
import {
  isPurged,
  isUpdate,
  markPurged,
  markRecoveredFrom,
  unmarkPurged,
  type GitNotebookEngine,
} from '@penmoss/git-notebook';
import { LocalError } from '@penmoss/git-notebook/local';
import { mirrorMarkdown, readNoteState } from '@penmoss/model/markdown';
import { isDeleted, readTitle, readTrashInfo, setDeleted } from '@penmoss/model/note';
import { copyNote } from '@penmoss/model/records';
import { NOTE_ROOT } from '@penmoss/model/replica';
import { fallbackFolder, readWorkspace, registerNote } from '@penmoss/model/workspace';
import * as Y from '@y/y';
import { fromBase64 } from 'lib0/buffer';
import { FOLDER_ID, NOTE_ID, type RpcHooks } from './context';

/** What became of one of Room's old copies (A886). */
export type RecoverAnswer =
  | { readonly status: 'later' }
  | { readonly status: 'done' }
  | { readonly status: 'recovered'; readonly id: string; readonly title: string };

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

export class RpcRecovery {
  /**
   * Room's copies from a store Android cleared (A886) wait here: an exchange of one from another
   * epoch is deferred, so Room keeps it, until the app has had the page bring back what git
   * lacks of it (`releaseOldCopy`) or there are none left (`endOldCopies`).
   */
  private holding = false;
  private readonly released = new Set<string>();

  constructor(
    private readonly engine: GitNotebookEngine,
    private readonly hooks: RpcHooks,
    private readonly write: <T>(change: () => T | Promise<T>) => Promise<T>,
    private readonly getEpoch: () => string,
  ) {}

  private get workspace(): Y.Doc {
    return this.engine.replica.workspace;
  }

  /** At open: Room holds notes of these epochs; any but this store's are held (A886). */
  holdOldCopies(epochs: readonly string[]): void {
    this.holding = epochs.some((epoch) => epoch !== this.getEpoch());
  }

  /** The app is done with Room's old copy of `noteId`: Room's exchange of it goes ahead. */
  releaseOldCopy(noteId: string): void {
    this.released.add(noteId);
  }

  /** No old copy waits any more. */
  endOldCopies(): void {
    this.holding = false;
    this.released.clear();
  }

  isDeferred(noteId: string, epoch: string | null): boolean {
    return (
      this.holding && epoch !== null && epoch !== this.getEpoch() && !this.released.has(noteId)
    );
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
   * A note as this phone's Room held it before the engine's store was cleared (A886).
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
      const answer = await this.engine.exclusive(async (): Promise<RecoverAnswer> => {
        if (isPurged(this.workspace, input.noteId)) return { status: 'done' };
        const current = this.engine.replica.note(input.noteId);
        const inTrash = isDeleted(old) || (current !== undefined && isDeleted(current));
        if (current) {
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
        const made = copyNote(Y.encodeStateAsUpdate(old), { id, now, title, tags: false });
        Y.applyUpdate(copy, made.update);
        if (inTrash) setDeleted(copy, true, null, { at: trashedAt, folderId });
        this.engine.replica.adopt(id, Y.encodeStateAsUpdate(copy));
        registerNote(this.workspace, { id, folderId });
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

  /** Keep and sync (A886): restores a copy withheld from push after owner confirmation. */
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

  /** An old copy's text, for the person to save when it could not be brought back (A886). */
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
}
