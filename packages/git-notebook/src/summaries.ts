/**
 * What a sync reads of every note, kept beside its stored doc (A1792): its title, whether it is in
 * Trash or a base, its kind and period (a daily or weekly note's, which Android's tree lists),
 * what it links to and the titles its links name no note for, whether Yjs holds content of it back, and the client ids that wrote it. With these, a device opens and syncs a notebook without decoding every note: a
 * notebook of 10,000 notes took two seconds to decode on every start, and the window was frozen
 * for all of it. A doc is decoded only when something reads or changes it.
 *
 * A stored summary names the bytes it was made from (their length and hash): one that does not
 * match the doc's stored bytes (an older Penmoss wrote the doc and not the summary, a crash between
 * the two, a summary of another version) is never used, and the doc is decoded instead.
 */
import { parseNoteKey } from '@penmoss/core/keys';
import { isBase } from '@penmoss/model/base';
import { itemExt, validItemExt } from '@penmoss/model/item';
import { isPluginKind } from '@penmoss/model/plugin-kind';
import { isDeleted, readIdentity, readKey, readTitle, type NoteKind } from '@penmoss/model/note';
import { NOTE_ROOT } from '@penmoss/model/replica';
import * as Y from '@y/y';
import { hasPendingStructs } from './yjs';

/** Raised whenever what a summary holds, or how it is read, changes: older ones are not used. */
export const SUMMARY_VERSION = 5;

/** The most unresolved links a summary names, and the longest title it keeps for one. */
const MAX_UNRESOLVED = 200;
const MAX_UNRESOLVED_LENGTH = 300;

/** What a sync reads of a note without its doc. */
const KINDS: readonly unknown[] = ['note', 'daily', 'weekly', 'base'] satisfies NoteKind[];
const isKind = (kind: unknown): kind is NoteKind => KINDS.includes(kind) || isPluginKind(kind);

export interface NoteSummary {
  readonly title: string;
  /** Sequential note key (e.g. `PEN-342`), or null when none. */
  readonly key: string | null;
  /** In Trash. */
  readonly deleted: boolean;
  /** A base (B3): its file is `.base` YAML. */
  readonly base: boolean;
  /** Its kind (`note`, `daily`, `weekly`, `base` or a plugin's), as its identity says. */
  readonly kind: NoteKind;
  /** A plugin item's directory extension (PEN-296): it renders as `Name.<ext>/`; null otherwise. */
  readonly ext: string | null;
  /** A daily or weekly note's period; null for any other. */
  readonly period: string | null;
  /** The notes its body links to or embeds, by id. */
  readonly links: readonly string[];
  /**
   * The titles its links and embeds with no note name, as written (no heading, no alias), each
   * once whatever its case, in order: `[[Trip]]` until a note is called Trip. Kept even when one
   * is, as the link itself still holds no id. At most `MAX_UNRESOLVED`.
   */
  readonly unresolved: readonly string[];
  /** Yjs held content of it back (A1148). Stored: decode it to know whether it still does. */
  readonly pending: boolean;
}

/** A summary as stored: with the client ids, the version and the stored doc it was made from. */
export interface StoredSummary extends NoteSummary {
  /** The Yjs client ids whose content the stored doc holds. */
  readonly clients: readonly number[];
  readonly v: number;
  /** The stored doc's length in bytes. */
  readonly size: number;
  /** The stored doc's hash (`bytesHash`). */
  readonly hash: number;
}

/** What a body links to or embeds: notes by id, and the titles that name no note. */
function readLinkTargets(doc: Y.Doc): { links: string[]; unresolved: string[] } {
  const ids = new Set<string>();
  const titles = new Map<string, string>();
  const walk = (node: Y.Node) => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.Node)) continue;
      if (child.name === 'wikilink' || child.name === 'embed') {
        const id: unknown = child.getAttr('noteId');
        if (typeof id === 'string' && id) {
          ids.add(id);
          continue;
        }
        const target: unknown = child.getAttr('target');
        const title = typeof target === 'string' ? target.trim() : '';
        const key = title.toLowerCase();
        if (
          title &&
          title.length <= MAX_UNRESOLVED_LENGTH &&
          titles.size < MAX_UNRESOLVED &&
          !titles.has(key)
        ) {
          titles.set(key, title);
        }
      } else {
        walk(child);
      }
    }
  };
  walk(doc.get(NOTE_ROOT));
  return { links: [...ids].sort(), unresolved: [...titles.values()] };
}

/** The client ids an update (a stored doc) holds content of, pending content included. */
export function clientsOf(update: Uint8Array): number[] {
  return [...Y.decodeStateVector(Y.encodeStateVectorFromUpdate(update)).keys()].sort(
    (a, b) => a - b,
  );
}

/** A note's summary, read from its doc. */
export function summarise(doc: Y.Doc): NoteSummary {
  const identity = readIdentity(doc);
  return {
    title: readTitle(doc),
    key: readKey(doc),
    deleted: isDeleted(doc),
    base: isBase(doc),
    kind: identity.kind ?? 'note',
    ext: itemExt(doc),
    period: identity.period ?? null,
    ...readLinkTargets(doc),
    pending: hasPendingStructs(doc),
  };
}

/** A 32-bit FNV-1a hash of `bytes`: about 3 ms a megabyte. */
function bytesHash(bytes: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** `summary` of the doc stored as `stored`, as it is stored beside it. */
export function storedSummary(summary: NoteSummary, stored: Uint8Array): StoredSummary {
  return {
    title: summary.title,
    key: summary.key,
    deleted: summary.deleted,
    base: summary.base,
    kind: summary.kind,
    ext: summary.ext,
    period: summary.period,
    links: summary.links,
    unresolved: summary.unresolved,
    pending: summary.pending,
    clients: clientsOf(stored),
    v: SUMMARY_VERSION,
    size: stored.length,
    hash: bytesHash(stored),
  };
}

const isNumbers = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every((each) => Number.isSafeInteger(each) && each >= 0);
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((each) => typeof each === 'string');

/**
 * `value` as a stored summary of `stored`, or null when it is not one of this version, or not of
 * these bytes. What storage gives back is read as untrusted: a field missing or of another type is
 * no summary.
 */
export function matchingSummary(value: unknown, stored: Uint8Array): StoredSummary | null {
  if (!value || typeof value !== 'object') return null;
  const s = value as Record<string, unknown>;
  if (
    s['v'] !== SUMMARY_VERSION ||
    s['size'] !== stored.length ||
    typeof s['hash'] !== 'number' ||
    typeof s['title'] !== 'string' ||
    (s['key'] !== null &&
      (typeof s['key'] !== 'string' || parseNoteKey(s['key'])?.key !== s['key'])) ||
    typeof s['deleted'] !== 'boolean' ||
    typeof s['base'] !== 'boolean' ||
    !isKind(s['kind']) ||
    (s['ext'] !== null && !validItemExt(s['ext'])) ||
    (s['period'] !== null && typeof s['period'] !== 'string') ||
    typeof s['pending'] !== 'boolean' ||
    !isStrings(s['links']) ||
    !isStrings(s['unresolved']) ||
    !isNumbers(s['clients']) ||
    s['hash'] !== bytesHash(stored)
  ) {
    return null;
  }
  return {
    title: s['title'],
    key: s['key'],
    deleted: s['deleted'],
    base: s['base'],
    kind: s['kind'],
    ext: s['ext'],
    period: s['period'],
    links: s['links'],
    unresolved: s['unresolved'],
    pending: s['pending'],
    clients: s['clients'],
    v: SUMMARY_VERSION,
    size: stored.length,
    hash: s['hash'],
  };
}
