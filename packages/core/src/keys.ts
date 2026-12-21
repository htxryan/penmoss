/**
 * Auto-incrementing note keys (e.g. `PEN-342`): parsing, validation, natural sorting,
 * bare-key mention scanning, folder counter resolution, conflict detection, and title-prefix
 * migration. Shared by Mac, Web, Relay, Android, CLI, and MCP so every surface enforces
 * identical rules.
 */
import type { FolderRecord } from './workspace/tree';

/** Uppercase alphanumeric prefix starting with a letter, 1–10 characters (e.g. `PEN`, `Q1`). */
const KEY_PREFIX_RE = /^[A-Z][A-Z0-9]{0,9}$/;

/** Full note key: `<PREFIX>-<number>` with positive integer >= 1 and no leading zero. */
const NOTE_KEY_RE = /^([A-Z][A-Z0-9]{0,9})-([1-9][0-9]{0,7})$/;

/** Maximum floor/sequence number supported safely without scientific notation or overflow. */
export const MAX_KEY_NUMBER = 99_999_999;

export interface ParsedNoteKey {
  readonly prefix: string;
  readonly number: number;
  readonly key: string;
}

export interface FolderKeyConfig {
  readonly prefix: string;
  readonly floor: number;
  readonly inherit: boolean;
}

export interface KeyMentionRange {
  readonly key: string;
  readonly prefix: string;
  readonly number: number;
  readonly index: number;
  readonly length: number;
}

export interface TitleKeyMigration {
  readonly prefix: string;
  readonly number: number;
  readonly key: string;
  readonly trimmedTitle: string;
}

/** Normalises a folder key prefix (trims & uppercases), or null when invalid. */
export function normaliseKeyPrefix(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toUpperCase();
  return KEY_PREFIX_RE.test(clean) ? clean : null;
}

/** User-facing validation error for a folder key prefix, or null when valid. */
export function keyPrefixProblem(raw: string): string | null {
  const clean = raw.trim().toUpperCase();
  if (!clean) return 'Enter a prefix such as PEN.';
  if (clean.length > 10) return 'A prefix can be at most 10 characters.';
  if (!/^[A-Z]/.test(clean)) return 'A prefix must start with a letter.';
  if (!KEY_PREFIX_RE.test(clean)) return 'Use only letters and numbers (A–Z, 0–9).';
  return null;
}

/** Parses and normalises a note key (`pen-342` -> `{ prefix: 'PEN', number: 342, key: 'PEN-342' }`). */
export function parseNoteKey(raw: string | null | undefined): ParsedNoteKey | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toUpperCase();
  const match = NOTE_KEY_RE.exec(clean);
  if (!match) return null;
  const prefix = match[1]!;
  const number = Number.parseInt(match[2]!, 10);
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_KEY_NUMBER) return null;
  return { prefix, number, key: `${prefix}-${number}` };
}

/** User-facing validation error for a manually entered note key, or null when valid. */
export function noteKeyProblem(raw: string): string | null {
  const clean = raw.trim().toUpperCase();
  if (!clean) return 'Enter a key such as PEN-1.';
  if (!parseNoteKey(clean))
    return 'Use a prefix, a dash, and a positive number (for example PEN-42).';
  return null;
}

/** Formats a prefix and positive sequence number into a canonical key (`PEN-342`). */
export function formatNoteKey(prefix: string, number: number): string {
  const norm = normaliseKeyPrefix(prefix);
  if (!norm) throw new RangeError(`Invalid key prefix: ${prefix}`);
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_KEY_NUMBER) {
    throw new RangeError(`Invalid key number: ${number}`);
  }
  return `${norm}-${number}`;
}

/** Natural order for note keys: prefix A–Z, then numeric sequence (`PEN-9` before `PEN-10`). Empty sorts last. */
export function compareNoteKeys(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const pa = parseNoteKey(a);
  const pb = parseNoteKey(b);
  if (!pa && !pb) return 0;
  if (!pa) return 1;
  if (!pb) return -1;
  if (pa.prefix !== pb.prefix) return pa.prefix < pb.prefix ? -1 : 1;
  return pa.number - pb.number;
}

/**
 * Rendered title prefix for git filenames (`PEN-342 Title`, or `PEN-342` when untitled, or `Title`
 * when unkeyed).
 */
export function prefixedTitle(key: string | null | undefined, title: string): string {
  const cleanKey = parseNoteKey(key)?.key;
  const cleanTitle = title.trim();
  if (!cleanKey) return title;
  return cleanTitle ? `${cleanKey} ${cleanTitle}` : cleanKey;
}

const KEY_MENTION_RE = /\b([A-Z][A-Z0-9]{0,9})-([1-9][0-9]{0,7})\b/g;

/** Characters that disqualify a preceding/following boundary (URLs, paths, compound tokens). */
function isBeforeBoundaryBlocked(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9_/:.-]/.test(ch);
}

function isAfterBoundaryBlocked(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9_-]/.test(ch);
}

/** Ranges of `http://...` or `https://...` URLs in plain text, skipped during mention scanning. */
const URL_SPAN_RE = /\bhttps?:\/\/[^\s<>()[\]"']+/gi;

function urlSpans(text: string): Array<readonly [number, number]> {
  if (!text.includes('://')) return [];
  const spans: Array<readonly [number, number]> = [];
  URL_SPAN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_SPAN_RE.exec(text)) !== null) {
    spans.push([match.index, match.index + match[0].length]);
  }
  return spans;
}

/**
 * Finds bare key mentions (e.g. `PEN-342`) in plain prose text. Skips URLs, paths (`/PEN-342`),
 * and compound identifiers (`foo-PEN-342`, `PEN-342-bar`).
 *
 * When `filter` is provided:
 * - `knownKeys`: only returns mentions present in `knownKeys` (used by editor decorations).
 * - `activePrefixes`: only returns mentions whose prefix is in `activePrefixes`.
 */
export function keyMentionRanges(
  text: string,
  filter?: {
    readonly knownKeys?: ReadonlySet<string> | ReadonlyMap<string, unknown>;
    readonly activePrefixes?: ReadonlySet<string>;
  },
): KeyMentionRange[] {
  if (!text || !text.includes('-')) return [];
  const urls = urlSpans(text);
  const out: KeyMentionRange[] = [];
  KEY_MENTION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = KEY_MENTION_RE.exec(text)) !== null) {
    const index = match.index;
    const raw = match[0];
    const end = index + raw.length;
    if (isBeforeBoundaryBlocked(text[index - 1]) || isAfterBoundaryBlocked(text[end])) continue;
    if (urls.some(([uStart, uEnd]) => index >= uStart && end <= uEnd)) continue;
    const prefix = match[1]!;
    const number = Number.parseInt(match[2]!, 10);
    if (!Number.isSafeInteger(number) || number < 1 || number > MAX_KEY_NUMBER) continue;
    const key = `${prefix}-${number}`;
    if (filter?.knownKeys && !filter.knownKeys.has(key)) continue;
    if (filter?.activePrefixes && !filter.activePrefixes.has(prefix)) continue;
    out.push({ key, prefix, number, index, length: raw.length });
  }
  return out;
}

/**
 * Walks up folder ancestors from `folderId` to find the nearest active key counter config.
 * The folder itself always uses its own `keyPrefix` if set; ancestors apply when `keyInherit !== false`.
 */
export function effectiveFolderKeyConfig(
  folderId: string | null | undefined,
  folders: ReadonlyMap<
    string,
    Pick<FolderRecord, 'id' | 'parentId' | 'keyPrefix' | 'keyFloor' | 'keyInherit'>
  >,
): { readonly folderId: string; readonly config: FolderKeyConfig } | null {
  let cursor = folderId ?? null;
  const seen = new Set<string>();
  let depth = 0;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const folder = folders.get(cursor);
    if (!folder) break;
    const prefix = normaliseKeyPrefix(folder.keyPrefix);
    const inherit = folder.keyInherit !== false;
    if (prefix && (depth === 0 || inherit)) {
      const floor =
        typeof folder.keyFloor === 'number' &&
        Number.isSafeInteger(folder.keyFloor) &&
        folder.keyFloor >= 0
          ? folder.keyFloor
          : 0;
      return { folderId: folder.id, config: { prefix, floor, inherit } };
    }
    cursor = folder.parentId;
    depth += 1;
  }
  return null;
}

/** Allocates the next key for `prefix`: `max(floor, highestExisting(prefix)) + 1`. */
export function nextKeyForPrefix(
  prefix: string,
  existingKeys: Iterable<string | null | undefined>,
  floor = 0,
): ParsedNoteKey {
  const norm = normaliseKeyPrefix(prefix);
  if (!norm) throw new RangeError(`Invalid key prefix: ${prefix}`);
  let highest = Number.isSafeInteger(floor) && floor > 0 ? floor : 0;
  for (const raw of existingKeys) {
    const parsed = parseNoteKey(raw);
    if (parsed && parsed.prefix === norm && parsed.number > highest) {
      highest = parsed.number;
    }
  }
  const number = highest + 1;
  return { prefix: norm, number, key: `${norm}-${number}` };
}

/**
 * Detects duplicate keys across live (non-deleted) notes.
 * Returns a map from canonical key -> sorted list of colliding note IDs (only entries with >= 2 notes).
 */
export function findKeyConflicts(
  notes: Iterable<{
    readonly id: string;
    readonly key?: string | null;
    readonly deleted?: boolean;
  }>,
): Map<string, string[]> {
  const byKey = new Map<string, string[]>();
  for (const note of notes) {
    if (note.deleted) continue;
    const parsed = parseNoteKey(note.key);
    if (!parsed) continue;
    let list = byKey.get(parsed.key);
    if (!list) {
      list = [];
      byKey.set(parsed.key, list);
    }
    list.push(note.id);
  }
  const conflicts = new Map<string, string[]>();
  for (const [key, ids] of byKey) {
    if (ids.length >= 2) {
      conflicts.set(key, [...ids].sort());
    }
  }
  return conflicts;
}

/** Returns the other note IDs colliding on the same key as `noteId`, or empty when no conflict. */
export function conflictsForNote(
  noteId: string,
  key: string | null | undefined,
  conflicts: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  const parsed = parseNoteKey(key);
  if (!parsed) return [];
  const ids = conflicts.get(parsed.key);
  if (!ids || ids.length < 2) return [];
  return ids.filter((id) => id !== noteId);
}

const TITLE_KEY_PREFIX_RE = /^([A-Z][A-Z0-9]{0,9})-([1-9][0-9]{0,7})(?::\s*|\s+)(.+)$/;

/**
 * Parses a legacy title-prefixed note title (e.g. `PEN-342: Fix sync` or `PEN-342 Fix sync`)
 * into `{ prefix, number, key, trimmedTitle }`. Optionally restricts to `expectedPrefix`.
 */
export function parseTitleKeyPrefix(
  title: string,
  expectedPrefix?: string | null,
): TitleKeyMigration | null {
  const trimmed = title.trim();
  const match = TITLE_KEY_PREFIX_RE.exec(trimmed);
  if (!match) return null;
  const prefix = match[1]!;
  const want = expectedPrefix ? normaliseKeyPrefix(expectedPrefix) : null;
  if (want && prefix !== want) return null;
  const number = Number.parseInt(match[2]!, 10);
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_KEY_NUMBER) return null;
  const trimmedTitle = match[3]!.trim();
  if (!trimmedTitle) return null;
  return { prefix, number, key: `${prefix}-${number}`, trimmedTitle };
}

export interface KeyMigrationNote {
  readonly id: string;
  readonly title: string;
  readonly key?: string | null | undefined;
  readonly kind?: string | null | undefined;
  readonly deleted?: boolean | undefined;
}

interface KeyMigrationItem {
  readonly id: string;
  readonly key: string;
  readonly oldTitle: string;
  readonly newTitle: string;
}

type KeyMigrationCounterAction =
  | { readonly kind: 'raiseFloor'; readonly folderId: string; readonly floor: number }
  | { readonly kind: 'setFolderKeys'; readonly folderId: string; readonly config: FolderKeyConfig }
  | null;

export interface KeyMigrationPlan {
  readonly prefix: string | null;
  readonly floor: number;
  readonly nextNumber: number;
  readonly items: readonly KeyMigrationItem[];
  readonly counterAction: KeyMigrationCounterAction;
}

function isMigratableNoteKind(kind: string | null | undefined): boolean {
  return (
    kind === undefined || kind === null || kind === 'note' || kind === 'daily' || kind === 'weekly'
  );
}

function asciiCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Plans opt-in legacy `<PREFIX>-<n>: <title>` key migration for a folder subtree (A1979).
 *
 * Shared across Mac/Web (`Notes.migrateFolderKeys`), CLI, MCP, and Android (`NotebookOps.migrateFolderKeys`)
 * so every surface applies identical rules:
 * - Only notes (`note`, `daily`, `weekly`, or absent kind) without an existing key and not deleted.
 * - Target prefix order: explicit normalised `prefix`, else effective folder counter (including
 *   inherited ancestor), else dominant prefix across candidate titles (ASCII tie-broken).
 * - Items sorted by sequence number, then note ID (ASCII tie-broken).
 * - Floor seeds from the effective folder counter (when matching prefix), all non-purged existing
 *   keys in the notebook (Trash included), and the migrated items themselves.
 * - Counter action raises the owning ancestor's floor when matching prefix, else sets the target
 *   folder's counter while preserving its `keyInherit` flag; skipped when nothing migrates.
 */
export function planKeyMigration(input: {
  readonly folderId: string;
  readonly folders: ReadonlyMap<
    string,
    Pick<FolderRecord, 'id' | 'parentId' | 'keyPrefix' | 'keyFloor' | 'keyInherit'>
  >;
  readonly notes: Iterable<KeyMigrationNote>;
  readonly existingKeys: Iterable<string | null | undefined>;
  readonly prefix?: string | null;
}): KeyMigrationPlan {
  const rawPrefix = typeof input.prefix === 'string' ? input.prefix.trim() : '';
  const wantedPrefix = rawPrefix ? normaliseKeyPrefix(rawPrefix) : null;
  if (rawPrefix && !wantedPrefix) {
    return { prefix: null, floor: 0, nextNumber: 1, items: [], counterAction: null };
  }

  const candidates: Array<KeyMigrationItem & { readonly prefix: string; readonly number: number }> =
    [];
  for (const note of input.notes) {
    if (note.deleted || note.key || !isMigratableNoteKind(note.kind)) continue;
    const parsed = parseTitleKeyPrefix(note.title, wantedPrefix);
    if (!parsed) continue;
    candidates.push({
      id: note.id,
      key: parsed.key,
      prefix: parsed.prefix,
      number: parsed.number,
      oldTitle: note.title,
      newTitle: parsed.trimmedTitle,
    });
  }

  const effective = effectiveFolderKeyConfig(input.folderId, input.folders);
  const counts = new Map<string, number>();
  for (const c of candidates) counts.set(c.prefix, (counts.get(c.prefix) ?? 0) + 1);
  const inferredPrefix =
    [...counts.entries()].sort((a, b) => b[1] - a[1] || asciiCompare(a[0], b[0]))[0]?.[0] ?? null;
  const chosen = wantedPrefix ?? effective?.config.prefix ?? inferredPrefix;

  const filtered = chosen
    ? candidates
        .filter((c) => c.prefix === chosen)
        .sort((a, b) => a.number - b.number || asciiCompare(a.id, b.id))
    : [];

  let floor = effective && effective.config.prefix === chosen ? effective.config.floor : 0;
  if (chosen) {
    for (const raw of input.existingKeys) {
      const parsed = parseNoteKey(raw);
      if (parsed && parsed.prefix === chosen && parsed.number > floor) floor = parsed.number;
    }
    for (const item of filtered) {
      if (item.number > floor) floor = item.number;
    }
  }

  let counterAction: KeyMigrationCounterAction = null;
  if (chosen && filtered.length > 0) {
    if (effective && effective.config.prefix === chosen) {
      counterAction = { kind: 'raiseFloor', folderId: effective.folderId, floor };
    } else {
      const folder = input.folders.get(input.folderId);
      counterAction = {
        kind: 'setFolderKeys',
        folderId: input.folderId,
        config: { prefix: chosen, floor, inherit: folder?.keyInherit !== false },
      };
    }
  }

  return {
    prefix: chosen,
    floor,
    nextNumber: floor + 1,
    items: filtered.map(({ id, key, oldTitle, newTitle }) => ({ id, key, oldTitle, newTitle })),
    counterAction,
  };
}
