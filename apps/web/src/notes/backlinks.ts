/**
 * The Backlinks panel's data (T16): notes that link to a note (linked
 * mentions, with the text around each link) and notes that mention its title
 * without linking (unlinked mentions).
 *
 * It comes from this device's store (D49, T59: the server's index went with
 * the server): each note's links are kept with its record, and mentions are
 * searched in the stored text.
 */
import { linksTo, outsideLinks, type ContextPart, type NoteLink } from '@penmoss/core/links';
import type { SnippetPart } from '@penmoss/core/search';
import { mentionPattern } from '@penmoss/core/whole-word';
import type { NoteText } from '../store';
import type { LocalLinks } from './service-types';
import type { Notes } from './service';
import type { NoteListEntry } from './list';

export interface Mention {
  readonly context: readonly ContextPart[];
  readonly embed: boolean;
  readonly heading: string | null;
}

export interface LinkedNote {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: number;
  readonly mentions: readonly Mention[];
}

export interface UnlinkedNote {
  readonly id: string;
  readonly title: string;
  readonly snippet: readonly SnippetPart[];
}

export interface Backlinks {
  readonly linked: readonly LinkedNote[];
  readonly unlinked: readonly UnlinkedNote[];
}

const SNIPPET_RADIUS = 60;
const MAX_UNLINKED = 50;

/**
 * Every note's stored text, read once per state of the list (PEN-337): a note opened next, with
 * nothing changed in between, finds its unlinked mentions without reading the store again. Only
 * until search holds the texts (A2053): two copies of a big notebook's are a lot to keep.
 */
let texts: { readonly key: string; readonly read: Promise<NoteText[]> } | null = null;

/** The last lists shown for each note, shown at once when it opens again (PEN-337). */
const shown = new Map<string, Backlinks>();
const MAX_SHOWN = 100;

/** The lists last shown for a note, if any: shown at once while they are looked for again. */
export const cachedBacklinks = (noteId: string): Backlinks | null => shown.get(noteId) ?? null;

/**
 * The note's backlinks: `listKey` names the state of the note list (`listKey`), so the stored
 * texts are read again only once a note changed.
 */
export async function loadBacklinks(
  notes: Notes,
  noteId: string,
  title: string,
  listKey = '',
  /** The note's aliases (PEN-365): mentions of any of them count too. */
  aliases: readonly string[] = [],
): Promise<Backlinks> {
  const local = notes.localLinks();
  const linked = localLinked(local, noteId);
  const held = notes.heldTexts();
  if (held) texts = null;
  else if (!texts || texts.key !== listKey || !listKey) {
    const read = notes.localTexts();
    texts = { key: listKey, read };
    read.catch(() => {
      if (texts?.read === read) texts = null;
    });
  }
  const found = {
    linked,
    unlinked: localUnlinked(
      await (held ?? texts!.read),
      noteId,
      [title, ...aliases],
      linked,
      local,
    ),
  };
  shown.delete(noteId);
  shown.set(noteId, found);
  if (shown.size > MAX_SHOWN) shown.delete(shown.keys().next().value!);
  return found;
}

/** A key for the whole note list: it changes when any note is added, removed or edited. */
export const listKey = (list: readonly NoteListEntry[]): string => othersKey(list, '');

/** Linked mentions from the local link index, most recently edited first. */
export function localLinked(local: readonly LocalLinks[], noteId: string): LinkedNote[] {
  const out: LinkedNote[] = [];
  const isHere = linksTo(noteId, local);
  for (const note of local) {
    if (note.id === noteId) continue;
    const mentions = distinct(
      note.links
        .filter(isHere)
        .map((link) => ({ context: link.context, embed: link.embed, heading: link.heading })),
    );
    if (mentions.length > 0) {
      out.push({ id: note.id, title: note.title, updatedAt: note.updatedAt, mentions });
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * One mention per block: two links in one paragraph share its text, which
 * shows once (with both links marked).
 */
export function distinct(mentions: readonly Mention[]): Mention[] {
  const seen = new Set<string>();
  return mentions.filter((mention) => {
    const key = JSON.stringify(mention.context);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Notes whose text holds the note's title, or one of its aliases (PEN-365), as whole words
 * (ignoring case), apart from those linking, and outside the words `local`'s links show.
 */
export function localUnlinked(
  texts: readonly { noteId: string; title: string; text: string }[],
  noteId: string,
  names: string | readonly string[],
  linked: readonly LinkedNote[],
  local: readonly { readonly id: string; readonly links: readonly NoteLink[] }[] = [],
): UnlinkedNote[] {
  const pattern = mentionPattern(typeof names === 'string' ? [names] : names, 'iu');
  if (!pattern) return [];
  const skip = new Set([noteId, ...linked.map((note) => note.id)]);
  const links = new Map(local.map((note) => [note.id, note.links]));
  const out: UnlinkedNote[] = [];
  for (const note of texts) {
    if (skip.has(note.noteId) || !pattern.test(note.text)) continue;
    const match = pattern.exec(outsideLinks(note.text, links.get(note.noteId) ?? []));
    if (!match) continue;
    const start = match.index;
    const end = start + match[0].length;
    const from = Math.max(0, start - SNIPPET_RADIUS);
    const to = Math.min(note.text.length, end + SNIPPET_RADIUS);
    const flat = (text: string) => text.replace(/\s+/g, ' ');
    out.push({
      id: note.noteId,
      title: note.title,
      snippet: [
        { text: `${from > 0 ? '…' : ''}${flat(note.text.slice(from, start))}`, match: false },
        { text: flat(match[0]), match: true },
        {
          text: `${flat(note.text.slice(end, to))}${to < note.text.length ? '…' : ''}`,
          match: false,
        },
      ],
    });
    if (out.length >= MAX_UNLINKED) break;
  }
  return out;
}

/**
 * A key that changes when any note but `noteId` is added, removed or edited
 * (a rename is an edit), and not when `noteId` is: the Backlinks panel
 * reloads on it. Built per keystroke, so it is a number fold, not a string
 * per note.
 */
export function othersKey(list: readonly NoteListEntry[], noteId: string): string {
  let count = 0;
  let hash = 0;
  for (const entry of list) {
    if (entry.id === noteId) continue;
    count++;
    const last = entry.id.charCodeAt(entry.id.length - 1) || 0;
    hash = (Math.imul(hash, 31) + ((entry.updatedAt + last) % 2_147_483_647)) | 0;
  }
  return `${count}:${hash}`;
}
