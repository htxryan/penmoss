/**
 * What a sync reads of every note, kept beside its stored doc (A1792): its title, whether it is in
 * Trash or a base, what it links to, whether Yjs holds content of it back, and the client ids that
 * wrote it. With these, a device opens and syncs a notebook without decoding every note: a
 * notebook of 10,000 notes took two seconds to decode on every start, and the window was frozen
 * for all of it. A doc is decoded only when something reads or changes it.
 *
 * A stored summary names the bytes it was made from (their length and hash): one that does not
 * match the doc's stored bytes (an older Penmoss wrote the doc and not the summary, a crash between
 * the two, a summary of another version) is never used, and the doc is decoded instead.
 */
import { isBase } from '@penmoss/model/base';
import { isDeleted, readTitle } from '@penmoss/model/note';
import { NOTE_ROOT } from '@penmoss/model/replica';
import * as Y from '@y/y';
import { hasPendingStructs } from './yjs';

/** Raised whenever what a summary holds, or how it is read, changes: older ones are not used. */
export const SUMMARY_VERSION = 1;

/** What a sync reads of a note without its doc. */
export interface NoteSummary {
  readonly title: string;
  /** In Trash. */
  readonly deleted: boolean;
  /** A base (B3): its file is `.base` YAML. */
  readonly base: boolean;
  /** The notes its body links to or embeds, by id. */
  readonly links: readonly string[];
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

/** The notes a body links to or embeds, by id. */
function readLinkTargets(doc: Y.Doc): Set<string> {
  const out = new Set<string>();
  const walk = (node: Y.Node) => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.Node)) continue;
      if (child.name === 'wikilink' || child.name === 'embed') {
        const id: unknown = child.getAttr('noteId');
        if (typeof id === 'string' && id) out.add(id);
      } else {
        walk(child);
      }
    }
  };
  walk(doc.get(NOTE_ROOT));
  return out;
}

/** The client ids an update (a stored doc) holds content of, pending content included. */
export function clientsOf(update: Uint8Array): number[] {
  return [...Y.decodeStateVector(Y.encodeStateVectorFromUpdate(update)).keys()].sort(
    (a, b) => a - b,
  );
}

/** A note's summary, read from its doc. */
export function summarise(doc: Y.Doc): NoteSummary {
  return {
    title: readTitle(doc),
    deleted: isDeleted(doc),
    base: isBase(doc),
    links: [...readLinkTargets(doc)].sort(),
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
    deleted: summary.deleted,
    base: summary.base,
    links: summary.links,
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
    typeof s['deleted'] !== 'boolean' ||
    typeof s['base'] !== 'boolean' ||
    typeof s['pending'] !== 'boolean' ||
    !isStrings(s['links']) ||
    !isNumbers(s['clients']) ||
    s['hash'] !== bytesHash(stored)
  ) {
    return null;
  }
  return {
    title: s['title'],
    deleted: s['deleted'],
    base: s['base'],
    links: s['links'],
    pending: s['pending'],
    clients: s['clients'],
    v: SUMMARY_VERSION,
    size: stored.length,
    hash: s['hash'],
  };
}
