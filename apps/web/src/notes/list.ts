/**
 * The note list: a source's local records (IndexedDB), with the live changes of open notes.
 */
import type { KeyRef, NoteLink } from '@penmoss/core/links';
import type { ExtractedTask } from '@penmoss/core/tasks';
import type { NoteKind } from '@penmoss/model/note';
import type { NoteMeta, PropertyTypes, PropertyValues } from '@penmoss/model/record';
import { WORKSPACE_RECORD_KEY } from '@penmoss/model/workspace';
import { displayTitle } from '@penmoss/core/titles';

export interface NoteListEntry {
  readonly id: string;
  /** Sequential key (e.g. `PEN-342`); absent when unkeyed. */
  readonly key?: string;
  /** Empty when the note has no title (shown as "Untitled"). */
  readonly title: string;
  readonly excerpt: string;
  readonly updatedAt: number;
  /** The record's `unsynced` flag: edited on this device. */
  readonly unsynced: boolean;
  /** Frontmatter and inline tags (T18), sorted. */
  readonly tags: readonly string[];
  /** Its custom properties' names and types (PEN-208); absent when it has none. */
  readonly propertyTypes?: PropertyTypes;
  /** Its custom properties' values (B5); absent when it has none. */
  readonly properties?: PropertyValues;
  /** What it is: a note (when absent), a daily or weekly note (and, from T2, a base). */
  readonly kind?: NoteKind;
  /** Checklist items and stacked checkbox line symbols in the note (PEN-214). */
  readonly tasks?: readonly ExtractedTask[];
}

/**
 * Whether two lists name the same notes in the same order: ids, titles, keys and kinds. Typing
 * changes the list once a second by an edit time, which moves no link and no row.
 */
export function sameNames(
  before: readonly NoteListEntry[],
  list: readonly NoteListEntry[],
): boolean {
  return (
    before.length === list.length &&
    list.every((note, i) => {
      const old = before[i]!;
      return (
        old === note ||
        (old.id === note.id &&
          old.title === note.title &&
          old.key === note.key &&
          old.kind === note.kind)
      );
    })
  );
}

/** Live changes from an open note, newer than either list. */
export interface LiveNote {
  readonly title: string;
  /** Current sequential key (`null` when cleared, `undefined` when not read yet). */
  readonly key?: string | null;
  readonly updatedAt: number;
  /** Read a moment after typing pauses (a document walk); absent until then. */
  readonly tags?: readonly string[];
  /**
   * The note's links, read with its tags: the stored record's are refreshed at most once a
   * text interval, so the open note's Local Graph would miss a link just made (T51, A936).
   */
  readonly links?: readonly NoteLink[];
  /** Bare key mentions in prose, refreshed alongside links. */
  readonly keyRefs?: readonly KeyRef[];
  /** Extracted tasks refreshed alongside links. */
  readonly tasks?: readonly ExtractedTask[];
  /** A note made here this session is a base (PEN-27), before its stored record is read. */
  readonly kind?: NoteKind;
}

export { displayTitle };

/** Milliseconds from a number (ms) or an ISO 8601 string; 0 when unknown. */
export function toMillis(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/** Each record's entry: a record is replaced, never changed, so its entry stands for as long. */
const entries = new WeakMap<NoteMeta, NoteListEntry>();

function entryOf(meta: NoteMeta): NoteListEntry {
  let entry = entries.get(meta);
  if (!entry) {
    entry = {
      id: meta.noteId,
      ...(meta.key ? { key: meta.key } : {}),
      title: meta.title,
      excerpt: meta.excerpt,
      updatedAt: meta.updatedAt,
      unsynced: meta.unsynced,
      tags: meta.tags ?? [],
      ...(meta.propertyTypes ? { propertyTypes: meta.propertyTypes } : {}),
      ...(meta.properties ? { properties: meta.properties } : {}),
      ...(meta.kind ? { kind: meta.kind } : {}),
      ...(meta.tasks?.length ? { tasks: meta.tasks } : {}),
    };
    entries.set(meta, entry);
  }
  return entry;
}

/**
 * One entry per note, newest first. Live changes from open notes override the records. `before`
 * is the last list, for speed only: from its order, one change among 50,000 notes sorts at once.
 */
export function mergeNotes(
  local: Iterable<NoteMeta>,
  live: ReadonlyMap<string, LiveNote> = new Map(),
  before: readonly NoteListEntry[] = [],
): NoteListEntry[] {
  const byId = new Map<string, NoteListEntry>();
  /** Deleted: hidden. */
  const deleted = new Set<string>();
  for (const meta of local) {
    // The workspace document shares the store under a reserved key (T7); it is not a note.
    if (meta.noteId === WORKSPACE_RECORD_KEY) continue;
    if (meta.deleted) {
      deleted.add(meta.noteId);
      continue;
    }
    byId.set(meta.noteId, entryOf(meta));
  }
  for (const [id, change] of live) {
    if (deleted.has(id)) continue;
    const entry = byId.get(id);
    const key = change.key !== undefined ? change.key : (entry?.key ?? null);
    byId.set(id, {
      id,
      ...(key ? { key } : {}),
      excerpt: entry?.excerpt ?? '',
      unsynced: entry?.unsynced ?? false,
      title: change.title,
      updatedAt: Math.max(change.updatedAt, entry?.updatedAt ?? 0),
      tags: change.tags ?? entry?.tags ?? [],
      ...(entry?.propertyTypes ? { propertyTypes: entry.propertyTypes } : {}),
      ...(entry?.properties ? { properties: entry.properties } : {}),
      ...((entry?.kind ?? change.kind) ? { kind: entry?.kind ?? change.kind } : {}),
      ...(change.tasks !== undefined
        ? change.tasks.length > 0
          ? { tasks: change.tasks }
          : {}
        : entry?.tasks?.length
          ? { tasks: entry.tasks }
          : {}),
    });
  }
  const ordered: NoteListEntry[] = [];
  for (const { id } of before) {
    const entry = byId.get(id);
    if (!entry) continue;
    ordered.push(entry);
    byId.delete(id);
  }
  for (const entry of byId.values()) ordered.push(entry);
  return ordered.sort(newestFirst);
}

const newestFirst = (a: NoteListEntry, b: NoteListEntry) =>
  b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1);

/**
 * `entries` (a merged list) with one live change applied, as `mergeNotes`
 * would give it, in linear time: open notes change on every keystroke, and
 * a full re-merge sorts the whole list each time. Null when the note is not
 * listed (merge instead).
 */
export function applyLive(
  entries: readonly NoteListEntry[],
  id: string,
  change: LiveNote,
): NoteListEntry[] | null {
  const index = entries.findIndex((entry) => entry.id === id);
  const entry = entries[index];
  if (!entry) return null;
  const nextKey = change.key !== undefined ? change.key : (entry.key ?? null);
  const updated: NoteListEntry = {
    ...entry,
    title: change.title,
    updatedAt: Math.max(change.updatedAt, entry.updatedAt),
    tags: change.tags ?? entry.tags,
    ...(change.tasks !== undefined
      ? change.tasks.length > 0
        ? { tasks: change.tasks }
        : {}
      : entry.tasks?.length
        ? { tasks: entry.tasks }
        : {}),
  };
  if (change.tasks !== undefined && change.tasks.length === 0) {
    delete (updated as { tasks?: readonly ExtractedTask[] }).tasks;
  }
  if (nextKey) (updated as { key?: string }).key = nextKey;
  else delete (updated as { key?: string }).key;
  const rest = entries.filter((_, i) => i !== index);
  let at = rest.findIndex((other) => newestFirst(updated, other) < 0);
  if (at === -1) at = rest.length;
  rest.splice(at, 0, updated);
  return rest;
}

/** Whether two list entries differ only in what every write changes (text, time, size). */
export function sameListing(a: NoteMeta, b: NoteMeta): boolean {
  return (
    a.title === b.title &&
    a.key === b.key &&
    a.deleted === b.deleted &&
    a.deletedAt === b.deletedAt &&
    a.deletedFrom === b.deletedFrom &&
    a.unsynced === b.unsynced &&
    a.linksVersion === b.linksVersion &&
    a.tags.join('\n') === b.tags.join('\n') &&
    JSON.stringify(a.propertyTypes ?? null) === JSON.stringify(b.propertyTypes ?? null) &&
    a.kind === b.kind &&
    a.valuesVersion === b.valuesVersion &&
    a.createdAt === b.createdAt &&
    a.picture === b.picture &&
    JSON.stringify(a.properties ?? null) === JSON.stringify(b.properties ?? null) &&
    JSON.stringify(a.links ?? null) === JSON.stringify(b.links ?? null) &&
    JSON.stringify(a.keyRefs ?? null) === JSON.stringify(b.keyRefs ?? null) &&
    JSON.stringify(a.tasks ?? null) === JSON.stringify(b.tasks ?? null)
  );
}

/** Whether two merged `NoteListEntry` snapshots carry the exact same fields (for reference reuse). */
export function sameEntry(a: NoteListEntry, b: NoteListEntry): boolean {
  if (
    a.id !== b.id ||
    a.key !== b.key ||
    a.title !== b.title ||
    a.excerpt !== b.excerpt ||
    a.updatedAt !== b.updatedAt ||
    a.unsynced !== b.unsynced ||
    a.kind !== b.kind ||
    a.tags.length !== b.tags.length
  ) {
    return false;
  }
  for (let i = 0; i < a.tags.length; i++) {
    if (a.tags[i] !== b.tags[i]) return false;
  }
  if (
    a.properties !== b.properties &&
    JSON.stringify(a.properties ?? null) !== JSON.stringify(b.properties ?? null)
  ) {
    return false;
  }
  if (
    a.propertyTypes !== b.propertyTypes &&
    JSON.stringify(a.propertyTypes ?? null) !== JSON.stringify(b.propertyTypes ?? null)
  ) {
    return false;
  }
  if (a.tasks !== b.tasks && JSON.stringify(a.tasks ?? null) !== JSON.stringify(b.tasks ?? null)) {
    return false;
  }
  return true;
}
