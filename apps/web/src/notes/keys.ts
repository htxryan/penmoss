/**
 * Sequential note keys (`PEN-342`): allocation, duplicate-key conflict detection, per-note key
 * assignment/reassignment, and opt-in legacy title-prefix migration.
 */
import {
  findKeyConflicts,
  nextKeyForPrefix,
  parseNoteKey,
  planKeyMigration,
  type KeyMigrationPlan,
} from '@penmoss/core/keys';
import type { FolderRecord } from '@penmoss/core/workspace';
import { readKey, readTitle, setKey, setTitle, type NoteKind } from '@penmoss/model/note';
import type { NoteMeta } from '@penmoss/model/record';
import { changeRecord } from '@penmoss/model/records';
import type { LiveNote, NoteListEntry } from './list';
import type { OpenNote } from './open-note';
import { isReserved, type LocalNotes, type NoteRegistry } from './service-types';

export interface NoteKeysHost {
  readonly local: () => ReadonlyMap<string, NoteMeta>;
  readonly live: () => ReadonlyMap<string, LiveNote>;
  readonly entries: () => readonly NoteListEntry[];
  readonly entry: (id: string) => NoteListEntry | undefined;
  readonly isPurged: (id: string) => boolean;
  readonly clearLive: (id: string) => void;
  readonly openLoaded: (id: string) => OpenNote | undefined;
  readonly localStore: () => Promise<LocalNotes>;
  readonly refreshLocal: () => Promise<void>;
  readonly registry: NoteRegistry | undefined;
}

export class NoteKeys {
  constructor(private readonly host: NoteKeysHost) {}

  /** All known sequential keys across live and trashed notes (monotonic allocation). */
  private allKnownKeys(): Array<string | null> {
    const seen = new Map<string, string | null>();
    for (const meta of this.host.local().values()) {
      if (isReserved(meta.noteId)) continue;
      seen.set(meta.noteId, meta.key ?? null);
    }
    for (const [id, live] of this.host.live()) {
      if (live.key !== undefined) seen.set(id, live.key);
    }
    return [...seen.values()];
  }

  /** Assigns a key for a newly created note, raising its folder's counter floor if matched. */
  assignForCreate(options: {
    readonly key?: string | null;
    readonly folderId?: string | null;
    readonly kind: NoteKind;
  }): string | null {
    const registry = this.host.registry;
    if (typeof options.key === 'string') {
      const parsed = parseNoteKey(options.key);
      if (parsed) {
        const counter =
          options.folderId !== undefined ? registry?.keyCounterFor?.(options.folderId) : null;
        if (counter && counter.prefix === parsed.prefix) {
          registry?.raiseKeyFloor?.(counter.folderId, parsed.number);
        }
        return parsed.key;
      }
      return null;
    }
    if (options.key === undefined && options.kind === 'note' && options.folderId !== undefined) {
      const counter = registry?.keyCounterFor?.(options.folderId);
      if (counter) {
        const next = this.nextKeyFor(counter.prefix, counter.floor);
        registry?.raiseKeyFloor?.(counter.folderId, next.number);
        return next.key;
      }
    }
    return null;
  }

  /** Whether a note here, in Trash or not, has this key. */
  hasKey(key: string): boolean {
    return this.allKnownKeys().includes(key);
  }

  /** Computes the next unused key for `prefix` given a counter `floor`. */
  nextKeyFor(prefix: string, floor: number): { readonly key: string; readonly number: number } {
    const given = this.host.registry?.keyFloor?.(prefix) ?? 0;
    return nextKeyForPrefix(prefix, this.allKnownKeys(), Math.max(floor, given));
  }

  /** Live duplicate key conflicts (`key -> conflicting live notes`). */
  keyConflicts(): ReadonlyMap<string, readonly NoteListEntry[]> {
    const entries = this.host.entries();
    const raw = findKeyConflicts(entries);
    const out = new Map<string, readonly NoteListEntry[]>();
    for (const [key, ids] of raw) {
      const notes = ids
        .map((id) => this.host.entry(id))
        .filter((entry): entry is NoteListEntry => entry !== undefined);
      if (notes.length > 1) out.set(key, notes);
    }
    return out;
  }

  /** Sets or clears a note's sequential key (open replica if loaded, else stored record). */
  async setNoteKey(id: string, key: string | null): Promise<string | null> {
    const canonical = key === null ? null : (parseNoteKey(key)?.key ?? null);
    if (key !== null && !canonical) throw new Error(`Invalid note key: ${key}`);
    const open = this.host.openLoaded(id);
    if (open) {
      open.replica.doc.transact(() => setKey(open.replica.doc, canonical));
      await open.saveNow();
    } else {
      const store = await this.host.localStore();
      await store.update(id, (current) =>
        current ? changeRecord(current, (doc) => setKey(doc, canonical)) : null,
      );
      this.host.clearLive(id);
      await this.host.refreshLocal();
    }
    if (canonical) {
      const parsed = parseNoteKey(canonical)!;
      const folderId = this.host.registry?.folderOf?.(id) ?? null;
      const counter = this.host.registry?.keyCounterFor?.(folderId);
      if (counter && counter.prefix === parsed.prefix) {
        this.host.registry?.raiseKeyFloor?.(counter.folderId, parsed.number);
      }
    }
    return canonical;
  }

  /** Reassigns a note to the next unused key from its folder's (or current key's) counter. */
  async reassignNoteKey(id: string): Promise<string> {
    const folderId = this.host.registry?.folderOf?.(id) ?? null;
    const counter = this.host.registry?.keyCounterFor?.(folderId);
    const currentKey = this.host.live().get(id)?.key ?? this.host.local().get(id)?.key ?? null;
    const currentParsed = currentKey ? parseNoteKey(currentKey) : null;
    const prefix = counter?.prefix ?? currentParsed?.prefix ?? null;
    if (!prefix) throw new Error('No key counter is configured for this note’s folder.');
    const floor = counter && counter.prefix === prefix ? counter.floor : 0;
    const next = this.nextKeyFor(prefix, floor);
    await this.setNoteKey(id, next.key);
    if (counter && counter.prefix === prefix) {
      this.host.registry?.raiseKeyFloor?.(counter.folderId, next.number);
    }
    return next.key;
  }

  /** Preview or apply opt-in legacy `<PREFIX>-<n>: <title>` extraction for notes in a folder subtree. */
  async migrateFolderKeys(
    folderId: string,
    folders: ReadonlyMap<
      string,
      Pick<FolderRecord, 'id' | 'parentId' | 'keyPrefix' | 'keyFloor' | 'keyInherit'>
    >,
    noteIds: readonly string[],
    prefix: string | null,
    apply: boolean,
  ): Promise<KeyMigrationPlan> {
    const subtreeNotes = noteIds.flatMap((id) => {
      const entry = this.host.entry(id);
      if (!entry) return [];
      return [
        {
          id: entry.id,
          title: entry.title,
          key: entry.key ?? null,
          kind: entry.kind,
        },
      ];
    });
    const existingKeys: Array<string | null | undefined> = [];
    for (const meta of this.host.local().values()) {
      if (this.host.isPurged(meta.noteId) || isReserved(meta.noteId)) continue;
      existingKeys.push(meta.key);
    }
    const plan = planKeyMigration({
      folderId,
      folders,
      notes: subtreeNotes,
      existingKeys,
      prefix,
    });
    if (apply && plan.items.length > 0) {
      for (const item of plan.items) {
        const open = this.host.openLoaded(item.id);
        if (open) {
          open.replica.doc.transact(() => {
            if (!readKey(open.replica.doc)) setKey(open.replica.doc, item.key);
            if (readTitle(open.replica.doc) === item.oldTitle) {
              setTitle(open.replica.doc, item.newTitle);
            }
          });
          await open.saveNow();
        } else {
          const store = await this.host.localStore();
          await store.update(item.id, (current) =>
            current
              ? changeRecord(current, (doc) => {
                  if (!readKey(doc)) setKey(doc, item.key);
                  if (readTitle(doc) === item.oldTitle) {
                    setTitle(doc, item.newTitle);
                  }
                })
              : null,
          );
          this.host.clearLive(item.id);
        }
      }
      await this.host.refreshLocal();
    }
    return plan;
  }
}
