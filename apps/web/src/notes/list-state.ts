/**
 * Note list cache and live-change throttling (T45, PEN-205, PEN-408): maintains the merged
 * `NoteListEntry[]` and an indexed `byId` map with referential stability across re-merges so
 * `useNoteEntry(id)` never re-renders views of unrelated notes when another note is edited.
 */
import type { KeyRef, NoteLink } from '@penmoss/core/links';
import type { ExtractedTask } from '@penmoss/core/tasks';
import type { NoteKind } from '@penmoss/model/note';
import type { NoteMeta } from '@penmoss/model/record';
import { createEmitter } from '../store';
import {
  applyLive,
  mergeNotes,
  sameEntry,
  sameListing,
  type LiveNote,
  type NoteListEntry,
} from './list';
import { isReserved, type LocalNotes } from './service-types';

/** How often another window's edits (text and time only) re-sort this window's list (T45). */
const LIST_REFRESH_MS = 1000;
/** How often typing in a note's body moves its edit time in the lists (PEN-205). */
const EDITED_DELAY_MS = 1000;

export class NoteListCache {
  local = new Map<string, NoteMeta>();
  readonly live = new Map<string, LiveNote>();
  /** Notes deleted here, hidden at once (their records follow). */
  readonly deleted = new Set<string>();
  entries: NoteListEntry[] = [];
  private byId = new Map<string, NoteListEntry>();
  loaded = false;
  /** `refreshLocal`'s reads: how many started, and the latest one whose result is in `local`. */
  private localReads = 0;
  private localApplied = 0;
  /** Notes read alone while a whole read was under way, and how many reads had started by then. */
  private readonly readAlone = new Map<string, number>();
  /** A list refresh for another window's edits, at most once a second (T45). */
  private listTimer: ReturnType<typeof setTimeout> | null = null;
  /** Edit times held back from the list for up to a second (`noteChanged`). */
  private readonly editedAt = new Map<string, number>();
  private editedTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = createEmitter();

  constructor(private readonly onSyncChanged: () => void) {}

  stop(): void {
    if (this.listTimer) clearTimeout(this.listTimer);
    this.listTimer = null;
    if (this.editedTimer) clearTimeout(this.editedTimer);
    this.editedTimer = null;
  }

  subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  list = (): NoteListEntry[] => this.entries;

  /** O(1) lookup returning a referentially stable entry when unchanged across list refreshes. */
  entry = (id: string): NoteListEntry | undefined => this.byId.get(id);

  knows = (id: string): boolean | null => {
    if (this.local.has(id) || this.live.has(id)) return true;
    if (!this.loaded) return null;
    return false;
  };

  /** Whether it is in Trash: deleted here a moment ago, or as last read. */
  inTrash = (id: string): boolean => this.deleted.has(id) || this.local.get(id)?.deleted === true;

  kindOf = (id: string): NoteKind | null =>
    this.local.get(id)?.kind ?? this.live.get(id)?.kind ?? (this.local.has(id) ? 'note' : null);

  beginLocalRead(): number {
    return ++this.localReads;
  }

  applyLocalRead(read: number, metas: readonly NoteMeta[]): boolean {
    if (read < this.localApplied) return false;
    this.localApplied = read;
    const before = this.local;
    this.local = new Map(metas.map((meta) => [meta.noteId, meta]));
    // A note read alone since this read began is newer than what it holds.
    for (const [id, since] of this.readAlone) {
      if (since >= read) {
        const meta = before.get(id);
        if (meta) this.local.set(id, meta);
        else this.local.delete(id);
      }
      if (since <= read) this.readAlone.delete(id);
    }
    this.loaded = true;
    this.changed();
    return true;
  }

  async applyPulledMeta(wanted: ReadonlySet<string>, store: LocalNotes): Promise<void> {
    if (!store.getMeta) return;
    let listChanged = false;
    const ids = [...wanted];
    const since = this.localReads;
    const metas =
      (await store.getMetas?.(ids)) ?? (await Promise.all(ids.map((id) => store.getMeta!(id))));
    // A whole read that began later is applied already: it holds these as new or newer.
    if (this.localApplied > since) return;
    for (const [i, id] of ids.entries()) {
      const meta = metas[i];
      const before = this.local.get(id);
      if (this.localReads > this.localApplied) this.readAlone.set(id, since);
      if (meta) this.local.set(id, meta);
      else this.local.delete(id);
      if (!before || !meta || !sameListing(before, meta)) listChanged = true;
    }
    // A title, tag, link or Trash change shows at once; an edit's text and time (every write
    // while typing) re-sort the list at most once a second.
    if (listChanged) this.listChangedNow();
    else this.listChangedSoon();
  }

  private listChangedNow(): void {
    if (this.listTimer) clearTimeout(this.listTimer);
    this.listTimer = null;
    this.changed();
  }

  private listChangedSoon(): void {
    this.listTimer ??= setTimeout(() => {
      this.listTimer = null;
      this.changed();
    }, LIST_REFRESH_MS);
  }

  noteChanged(id: string, title: string, key?: string | null): void {
    const previous = this.live.get(id);
    const sameKey = key === undefined || (previous?.key ?? this.local.get(id)?.key ?? null) === key;
    if (previous && previous.title === title && sameKey) {
      this.editedAt.set(id, Date.now());
      this.editedTimer ??= setTimeout(() => this.flushEdited(), EDITED_DELAY_MS);
      return;
    }
    this.editedAt.delete(id);
    this.setLive(id, {
      ...previous,
      title,
      ...(key !== undefined ? { key } : {}),
      updatedAt: Date.now(),
    });
  }

  flushEdited(): void {
    if (this.editedTimer) clearTimeout(this.editedTimer);
    this.editedTimer = null;
    const edited = [...this.editedAt];
    this.editedAt.clear();
    for (const [id, updatedAt] of edited) {
      const previous = this.live.get(id);
      if (previous && previous.updatedAt !== updatedAt) {
        this.setLive(id, { ...previous, updatedAt });
      }
    }
  }

  hasPendingEdit(id: string): boolean {
    return this.editedAt.has(id);
  }

  noteTagsChanged(id: string, tags: readonly string[]): void {
    const previous = this.live.get(id);
    if (previous?.tags && previous.tags.join(' ') === tags.join(' ')) return;
    const entry = this.byId.get(id);
    if (!previous && entry && entry.tags.join(' ') === tags.join(' ')) return;
    this.setLive(id, {
      ...previous,
      title: previous?.title ?? entry?.title ?? '',
      updatedAt: previous?.updatedAt ?? 0,
      tags,
    });
  }

  noteLinksChanged(
    id: string,
    links: readonly NoteLink[],
    keyRefs?: readonly KeyRef[],
    tasks?: readonly ExtractedTask[],
  ): void {
    const previous = this.live.get(id);
    const known = previous?.links ?? this.local.get(id)?.links ?? [];
    const knownKeys = previous?.keyRefs ?? this.local.get(id)?.keyRefs ?? [];
    const knownTasks = previous?.tasks ?? this.local.get(id)?.tasks ?? [];
    const sameLinks = JSON.stringify(known) === JSON.stringify(links);
    const sameKeyRefs =
      keyRefs === undefined || JSON.stringify(knownKeys) === JSON.stringify(keyRefs);
    const sameTasks = tasks === undefined || JSON.stringify(knownTasks) === JSON.stringify(tasks);
    if (sameLinks && sameKeyRefs && sameTasks) return;
    const entry = this.byId.get(id);
    this.setLive(id, {
      ...previous,
      title: previous?.title ?? entry?.title ?? '',
      updatedAt: previous?.updatedAt ?? 0,
      links,
      ...(keyRefs !== undefined ? { keyRefs } : {}),
      ...(tasks !== undefined ? { tasks } : {}),
    });
  }

  setLive(id: string, change: LiveNote): void {
    this.live.set(id, change);
    const patched = applyLive(this.entries, id, change);
    if (!patched) return this.changed();
    const nextEntry = patched.find((item) => item.id === id);
    if (nextEntry) this.byId.set(id, nextEntry);
    this.entries = patched;
    this.listeners.emit();
  }

  changed(): void {
    // Its record says so now, and says too when another window or device takes it out of Trash.
    for (const id of this.deleted) if (this.local.get(id)?.deleted) this.deleted.delete(id);
    const merged = mergeNotes(this.local.values(), this.live, this.entries);
    const prevById = this.byId;
    const nextById = new Map<string, NoteListEntry>();
    const nextEntries: NoteListEntry[] = [];
    for (const candidate of merged) {
      if (this.deleted.has(candidate.id) || isReserved(candidate.id)) continue;
      const existing = prevById.get(candidate.id);
      const stable =
        existing && existing !== candidate && sameEntry(existing, candidate) ? existing : candidate;
      nextEntries.push(stable);
      nextById.set(stable.id, stable);
    }
    this.entries = nextEntries;
    this.byId = nextById;
    this.listeners.emit();
    this.onSyncChanged();
  }
}
