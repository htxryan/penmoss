/**
 * Recently used notes for the ⌘E switcher (T20): when this device last
 * opened each note (kept in localStorage, per device), combined with when the
 * note was last edited anywhere (the note list's synced `updatedAt`). A note
 * is as recent as the later of the two, so a note just edited on the phone
 * comes up on the laptop too.
 */
import type { NoteListEntry } from '../notes';
import { devicePref } from '../device-pref';
import type { KeyValueStore } from '../key-value';
import { bestEffort } from '@penmoss/core/best-effort';

const RECENT_STORAGE_KEY = 'penmoss.recent';
/** How many opened notes this device remembers. */
const MAX_REMEMBERED = 50;

/** Note id → when this device last opened it (ms). */
export type OpenedAt = ReadonlyMap<string, number>;

export function readOpened(storage: KeyValueStore | null): Map<string, number> {
  try {
    return parseOpened(storage?.getItem(RECENT_STORAGE_KEY) ?? null);
  } catch {
    return new Map();
  }
}

function parseOpened(stored: string | null): Map<string, number> {
  try {
    const parsed: unknown = JSON.parse(stored ?? '[]');
    if (!Array.isArray(parsed)) return new Map();
    const out = new Map<string, number>();
    for (const entry of parsed as unknown[]) {
      if (!Array.isArray(entry)) continue;
      const [id, at] = entry as unknown[];
      if (typeof id === 'string' && typeof at === 'number') out.set(id, at);
    }
    return out;
  } catch {
    return new Map();
  }
}

/** The opened notes with `id` opened at `at`, the newest MAX_REMEMBERED. */
function withOpened(opened: OpenedAt, id: string, at: number): Map<string, number> {
  const next = new Map(opened);
  next.set(id, at);
  return new Map([...next].sort((a, b) => b[1] - a[1]).slice(0, MAX_REMEMBERED));
}

/** Records that `storage`'s device opened `id` at `at`, keeping the newest MAX_REMEMBERED. */
export function rememberOpened(storage: KeyValueStore | null, id: string, at: number): void {
  if (!storage) return;
  bestEffort(() => {
    storage.setItem(
      RECENT_STORAGE_KEY,
      JSON.stringify([...withOpened(readOpened(storage), id, at)]),
    );
  });
}

/**
 * When this device last opened each note (T16 of PEN-219): a device preference, so a page whose
 * storage is blocked still remembers for as long as it is open.
 */
export const openedNotes = devicePref<OpenedAt>(RECENT_STORAGE_KEY, {
  parse: parseOpened,
  serialise: (opened) => JSON.stringify([...opened]),
});

/** This device opened `id` at `at`. */
export function noteOpened(id: string, at: number): void {
  openedNotes.write(withOpened(openedNotes.read(), id, at));
}

/** Asked for more than this, sorting them all is quicker than picking. */
const MOST_PICKED = 50;

/**
 * Notes most recently used first: the later of "opened here" and "edited
 * anywhere". The open note, if any, comes first (the switcher starts on the
 * one after it, like an app switcher).
 */
export function recentNotes(
  list: readonly NoteListEntry[],
  opened: OpenedAt,
  current: string | null,
  limit = 9,
): NoteListEntry[] {
  // Each note's time once, not at every comparison: Quick Open orders the whole notebook.
  const timed = list.map((entry) => ({
    entry,
    at: entry.id === current ? Infinity : Math.max(opened.get(entry.id) ?? 0, entry.updatedAt),
  }));
  type Timed = (typeof timed)[number];
  const order = (a: Timed, b: Timed) =>
    a.at === b.at ? (a.entry.id < b.entry.id ? 1 : -1) : b.at - a.at;
  if (limit >= timed.length || limit > MOST_PICKED) {
    return timed
      .sort(order)
      .slice(0, limit)
      .map(({ entry }) => entry);
  }
  // A few of them: picked in one pass, as the sidebar asks at each change to any note.
  const first: Timed[] = [];
  for (const each of timed) {
    if (first.length === limit && (limit === 0 || order(each, first.at(-1)!) > 0)) continue;
    const at = first.findIndex((other) => order(each, other) < 0);
    first.splice(at === -1 ? first.length : at, 0, each);
    if (first.length > limit) first.pop();
  }
  return first.map(({ entry }) => entry);
}

/**
 * The note this device opened last that is still in the list (not trashed or
 * gone), or null: where the Mac app goes back to on launch and from Settings.
 */
export function lastOpenedNote(list: readonly NoteListEntry[], opened: OpenedAt): string | null {
  const listed = new Set(list.map((entry) => entry.id));
  let last: string | null = null;
  let lastAt = -Infinity;
  for (const [id, at] of opened) {
    if (listed.has(id) && at > lastAt) [last, lastAt] = [id, at];
  }
  return last;
}
