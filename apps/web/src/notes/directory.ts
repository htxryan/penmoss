/**
 * The note registry as the editor's links see it (T16): current titles,
 * fuzzy completion, creating a note from a link, and opening one. Everything
 * comes from the merged note list (local replica first, A7), so links and
 * completion work offline. A note that is not listed (deleted, or not on this
 * device yet) has no title, and its links show as broken until it returns.
 */
import { aliasesOf, aliasHit } from '@penmoss/core/aliases';
import { FuzzyMatcher } from '@penmoss/core/fuzzy';
import { parseNoteKey } from '@penmoss/core/keys';
import { baseCandidates, headingsOf, type DocJson } from '@penmoss/core/links';
import type { LinkResolver } from '@penmoss/core';
import type {
  BaseCandidate,
  KeyMatch,
  LinkServices,
  NoteCandidate,
  OpenWhere,
} from '@penmoss/editor';
import { displayTitle, type NoteListEntry, sameNames } from './list';
import type { Notes } from './service';

export interface DirectoryOptions {
  readonly notes: Notes;
  /** The folder a note is filed in (null: top level, or unknown). */
  readonly folderOf: (noteId: string) => string | null;
  /** A folder's name, for completion details. */
  readonly folderName: (folderId: string) => string | null;
  /** The note's git path, once the mirror has assigned one (A10, T27). */
  readonly pathOf?: (noteId: string) => string | null;
  /** Files a new note in the registry. */
  readonly register: (noteId: string, folderId: string | null) => void;
  /** Opens a path in the app (History API), in a new tab, or a note in a new window (T45). */
  readonly navigate: (path: string) => void;
  readonly openTab?: (path: string) => void;
  readonly openWindow?: (noteId: string, heading: string | null) => void;
  /** Opens a day's journal note, made from the template if need be (PEN-367). */
  readonly openDay?: (date: string, where: OpenWhere) => void;
  /**
   * Whether a bare key such as PEN-12 links (the Note Keys plugin, PEN-389), and what tells of a
   * change; absent: always. A typed `[[PEN-12]]` resolves by its key either way.
   */
  readonly keysOn?: () => boolean;
  readonly subscribeKeys?: (listener: () => void) => () => void;
}

/** A note `[[` can suggest: the text it is ranked by, and its other names. */
interface Target {
  readonly entry: NoteListEntry;
  readonly text: string;
  readonly aliases: readonly string[];
}

interface Targets {
  readonly entries: readonly NoteListEntry[];
  readonly keys: boolean;
  readonly notes: readonly Target[];
  readonly keyed: readonly Target[];
  readonly aliased: readonly Target[];
}

/** The app path of a note, at a heading when given. */
export function noteHref(noteId: string, heading: string | null = null): string {
  const path = `/notes/${encodeURIComponent(noteId)}`;
  return heading ? `${path}?heading=${encodeURIComponent(heading)}` : path;
}

export class NoteDirectory implements LinkServices {
  private entries: readonly NoteListEntry[] = [];
  private byKey = new Map<string, NoteListEntry[]>();
  /** What titles resolved to in `entries`: a link to no note asks again each time it is drawn. */
  private readonly resolved = new Map<string, string | null>();

  /**
   * @param source the note the editor shows: new notes made from its links
   * are filed beside it.
   */
  constructor(
    private readonly options: DirectoryOptions,
    private readonly source: string | null = null,
    /** Titles folded for `[[` completion, kept across keystrokes (shared by `forNote`). */
    private readonly matcher = new FuzzyMatcher(),
  ) {}

  /** The note this editor shows (embeds of it are cycles, T13). */
  get noteId(): string | null {
    return this.source;
  }

  /** A note's body for embeds (T13): its open replica, else this device's copy. */
  body(noteId: string): Promise<DocJson | null> {
    return this.options.notes.body(noteId);
  }

  /** Follows a note's changes while an embed shows it (T13), live over its socket. */
  watch(noteId: string, listener: () => void): () => void {
    return this.options.notes.watchNote(noteId, listener);
  }

  /** The same registry for another note's editor. */
  forNote(noteId: string): NoteDirectory {
    return new NoteDirectory(this.options, noteId, this.matcher);
  }

  title(noteId: string): string | null {
    const entry = this.options.notes.entry(noteId);
    return entry ? displayTitle(entry.title) : null;
  }

  /**
   * What `[[` ranks, worked out once per state of the list: on every keystroke, over a big
   * notebook, that took longer than the matching.
   */
  private targets(keys: boolean): Targets {
    if (this.known?.entries === this.entries && this.known.keys === keys) return this.known;
    const notes: Target[] = [];
    for (const entry of this.entries) {
      // A base is no link target (PEN-27): `[[` suggests notes.
      if (entry.kind === 'base') continue;
      const title = displayTitle(entry.title);
      notes.push({
        entry,
        text: keys && entry.key ? `${entry.key} ${title}` : title,
        aliases: aliasesOf(entry.properties),
      });
    }
    this.known = {
      entries: this.entries,
      keys,
      notes,
      keyed: notes.filter((note) => note.entry.key),
      aliased: notes.filter((note) => note.aliases.length > 0),
    };
    return this.known;
  }

  private known: Targets | null = null;

  search(query: string, limit: number): readonly NoteCandidate[] {
    this.list();
    const trimmed = query.trim().toUpperCase();
    // Keys find and label notes only while the Note Keys plugin is on (PEN-389).
    const keys = this.options.keysOn?.() ?? true;
    const targets = this.targets(keys);
    const toCandidate = (entry: NoteListEntry, alias?: string): NoteCandidate => {
      const folder = this.options.folderOf(entry.id);
      const name = folder ? this.options.folderName(folder) : null;
      return {
        id: entry.id,
        title: displayTitle(entry.title),
        ...(keys && entry.key ? { key: entry.key } : {}),
        ...(name ? { detail: name } : {}),
        ...(alias ? { alias } : {}),
      };
    };
    // Not the note itself, nor one found already.
    const seen = new Set(this.source === null ? [] : [this.source]);
    const found: NoteCandidate[] = [];
    const take = (entry: NoteListEntry, alias?: string) => {
      seen.add(entry.id);
      found.push(toCandidate(entry, alias));
    };
    if (trimmed && keys) {
      for (const { entry } of targets.keyed) {
        if (found.length >= limit) break;
        if (!seen.has(entry.id) && entry.key!.startsWith(trimmed)) take(entry);
      }
    }
    // A note's other names (PEN-365): a typed alias offers its note, showing the alias.
    if (trimmed) {
      for (const { entry, aliases } of targets.aliased) {
        if (found.length >= limit) break;
        if (seen.has(entry.id)) continue;
        const alias = aliasHit(aliases, query);
        if (alias) take(entry, alias);
      }
    }
    const wanted = limit - found.length;
    if (wanted > 0) {
      // As many more as were found already: those are ranked too, and left out here.
      const titles = this.matcher.filter(
        targets.notes,
        query,
        (note) => note.text,
        wanted + seen.size,
      );
      for (const { entry } of titles) {
        if (found.length >= limit) break;
        if (!seen.has(entry.id)) take(entry);
      }
    }
    return found;
  }

  /** Bases for `![[` (PEN-375): by name, or by path where two share one. */
  searchBases(query: string, limit: number): readonly BaseCandidate[] {
    this.list();
    const bases = this.entries
      .filter((entry) => entry.kind === 'base')
      .map((entry) => {
        const folder = this.options.folderOf(entry.id);
        return {
          title: displayTitle(entry.title),
          folder: folder ? this.options.folderName(folder) : null,
          path: this.options.pathOf?.(entry.id) ?? null,
        };
      });
    return baseCandidates(
      bases,
      this.matcher.filter(bases, query, (base) => base.title, limit),
    );
  }

  hasKeys(): boolean {
    if (this.options.keysOn && !this.options.keysOn()) return false;
    this.list();
    return this.byKey.size > 0;
  }

  resolveKey(key: string): KeyMatch | null {
    const parsed = parseNoteKey(key);
    if (!parsed) return null;
    if (this.options.keysOn && !this.options.keysOn()) return null;
    this.list();
    const matches = this.byKey.get(parsed.key);
    if (!matches || matches.length === 0) return null;
    const first = matches[0]!;
    return {
      id: first.id,
      title: displayTitle(first.title),
      ...(matches.length > 1 ? { conflict: true } : {}),
    };
  }

  resolve(title: string): string | null {
    const wanted = title.trim().toLowerCase();
    if (!wanted) return null;
    this.list();
    const parsedKey = parseNoteKey(title);
    if (parsedKey) {
      const byKey = this.byKey.get(parsedKey.key);
      if (byKey && byKey.length > 0) return byKey[0]!.id;
    }
    const known = this.resolved.get(wanted);
    if (known !== undefined) return known;
    // Newest first, as the list is: an ambiguous title links the most recently edited note.
    const found =
      this.entries.find(
        (entry) => entry.kind !== 'base' && entry.title.trim().toLowerCase() === wanted,
      )?.id ?? null;
    this.resolved.set(wanted, found);
    return found;
  }

  create(title: string): string | null {
    const clean = title.trim();
    if (!clean) return null;
    const folderId = this.source ? this.options.folderOf(this.source) : null;
    const id = this.options.notes.create(new Date(), { title: clean, focus: false, folderId });
    this.options.register(id, folderId);
    return id;
  }

  openDay(date: string, where: OpenWhere): boolean {
    if (!this.options.openDay) return false;
    this.options.openDay(date, where);
    return true;
  }

  open(noteId: string, heading: string | null, where: OpenWhere = 'here'): void {
    if (where === 'window' && this.options.openWindow) {
      this.options.openWindow(noteId, heading);
      return;
    }
    const path = noteHref(noteId, heading);
    if (where === 'tab' && this.options.openTab) this.options.openTab(path);
    else this.options.navigate(path);
  }

  async headings(noteId: string): Promise<readonly string[]> {
    const body = await this.options.notes.body(noteId);
    if (!body) return [];
    return [
      ...new Set(
        headingsOf(body)
          .map((heading) => heading.text.trim())
          .filter(Boolean),
      ),
    ];
  }

  /**
   * How the markdown codec writes links (T16, A10): the current title, or the
   * note's path (`[[path|Title]]`) when another note has the same title and a
   * path is known; a note that is not listed keeps the text it was linked with.
   */
  linkResolver(): LinkResolver {
    this.list();
    const counts = new Map<string, number>();
    for (const entry of this.entries) {
      const key = entry.title.trim().toLowerCase();
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const title = (noteId: string) => this.options.notes.entry(noteId)?.title.trim() || null;
    return {
      resolve: (target) => this.resolve(target),
      linkText: (noteId) => {
        const current = title(noteId);
        if (!current) return null;
        const path = this.options.pathOf?.(noteId) ?? null;
        return (counts.get(current.toLowerCase()) ?? 0) > 1 && path
          ? path.replace(/\.md$/i, '')
          : current;
      },
      title,
    };
  }

  subscribe(listener: () => void): () => void {
    const offNotes = this.options.notes.subscribe(listener);
    const offKeys = this.options.subscribeKeys?.(listener);
    if (!offKeys) return offNotes;
    return () => {
      offNotes();
      offKeys();
    };
  }

  /** Takes in the note list when it changed. A note by its id is the list's own to give (`entry`). */
  private list(): void {
    const current = this.options.notes.list();
    if (current !== this.entries) {
      const same = sameNames(this.entries, current);
      this.entries = current;
      if (same) return;
      this.resolved.clear();
      const keys = new Map<string, NoteListEntry[]>();
      for (const entry of current) {
        if (!entry.key || entry.kind === 'base') continue;
        const list = keys.get(entry.key);
        if (list) list.push(entry);
        else keys.set(entry.key, [entry]);
      }
      this.byKey = keys;
    }
  }
}
