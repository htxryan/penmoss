/**
 * Background link/value indexing and local query views (T16, PEN-268): backfills records stored by
 * older builds, derives outgoing links (including bare key mentions), base query rows, and plain
 * note texts for unlinked mentions.
 */
import type { BaseNote } from '@penmoss/core/bases';
import type { NoteLink } from '@penmoss/core/links';
import { isNoteKind } from '@penmoss/model/note';
import type { NoteMeta, NoteRecord } from '@penmoss/model/record';
import { fillRecord, needsLinks, needsValues, toMeta } from '@penmoss/model/records';
import type { NoteText } from '../store';
import type { LiveNote } from './list';
import { isReserved, type LocalLinks, type LocalNotes } from './service-types';

export interface LinksIndexHost {
  readonly local: () => Map<string, NoteMeta>;
  readonly live: () => ReadonlyMap<string, LiveNote>;
  readonly deleted: () => ReadonlySet<string>;
  readonly bareKeys: () => boolean;
  readonly localStore: () => Promise<LocalNotes>;
  readonly changed: () => void;
}

/** What a mention is looked for in: a note's title and text. */
export type MentionText = Pick<NoteText, 'noteId' | 'title' | 'text'>;

export class LinksIndex {
  /** The running pass of `fillLinks`, if any. */
  private filling: Promise<void> | null = null;

  constructor(private readonly host: LinksIndexHost) {}

  /**
   * Fills in, in the background, what records stored by an older build lack: the links of notes
   * stored before T16 (or with an older `LINKS_VERSION`), and the property values and kind of
   * notes stored before B5 (an older `VALUES_VERSION`). Once each, stored in the record, one note
   * at a time so the page stays responsive. Their links show in the graph and Backlinks, and
   * their values in bases, as they come; a note with none is never revisited.
   */
  fillLinks(): void {
    if (this.filling) return;
    const stale = (record: NoteMeta | NoteRecord) =>
      (!record.deleted && needsLinks(record)) || needsValues(record);
    const pending = [...this.host.local().values()].filter(stale);
    if (pending.length === 0) return;
    this.filling = (async () => {
      const store = await this.host.localStore();
      let found = false;
      for (const { noteId } of pending) {
        const stored = await store.update(noteId, (current) =>
          current && stale(current) ? fillRecord(current) : null,
        );
        if (stored) {
          const local = this.host.local();
          const before = local.get(noteId);
          const meta = toMeta(stored);
          local.set(noteId, meta);
          // Links to draw, an excerpt to show, or values and kinds the list now carries for bases.
          found ||=
            Boolean(stored.links?.length) ||
            meta.properties !== undefined ||
            meta.excerpt !== before?.excerpt ||
            (meta.kind ?? 'note') !== (before?.kind ?? 'note');
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (found) this.host.changed();
    })()
      .catch((error: unknown) => console.warn('[notes] could not index older notes’ links', error))
      .finally(() => {
        this.filling = null;
      });
  }

  /**
   * Each listed note's outgoing links, from this device's replica (T16): the Backlinks panel and
   * the graph. Deleted notes link nowhere. Bare key mentions (`PEN-342`) resolve dynamically to
   * live notes holding that key.
   */
  localLinks(): LocalLinks[] {
    const local = this.host.local();
    const liveMap = this.host.live();
    const deleted = this.host.deleted();
    const keyOwners = new Map<string, string[]>();
    for (const meta of local.values()) {
      if (meta.deleted || meta.kind === 'base') continue;
      if (deleted.has(meta.noteId) || isReserved(meta.noteId)) continue;
      const live = liveMap.get(meta.noteId);
      const noteKey = live?.key !== undefined ? live.key : (meta.key ?? null);
      if (noteKey) {
        const list = keyOwners.get(noteKey);
        if (list) list.push(meta.noteId);
        else keyOwners.set(noteKey, [meta.noteId]);
      }
    }
    const out: LocalLinks[] = [];
    for (const meta of local.values()) {
      // A base links nowhere and is linked from nowhere: it is no note (PEN-27).
      if (meta.deleted || meta.kind === 'base') continue;
      if (deleted.has(meta.noteId) || isReserved(meta.noteId)) continue;
      const live = liveMap.get(meta.noteId);
      const explicit = live?.links ?? meta.links ?? [];
      const keyRefs = live?.keyRefs ?? meta.keyRefs ?? [];
      const dynamic: NoteLink[] = [];
      if (keyOwners.size > 0 && keyRefs.length > 0 && this.host.bareKeys()) {
        for (const ref of keyRefs) {
          const targets = keyOwners.get(ref.key);
          if (!targets) continue;
          for (const targetId of targets) {
            if (targetId === meta.noteId) continue;
            dynamic.push({
              noteId: targetId,
              target: ref.key,
              heading: null,
              alias: null,
              embed: false,
              context: ref.context,
            });
          }
        }
      }
      out.push({
        id: meta.noteId,
        title: live?.title ?? meta.title,
        updatedAt: meta.updatedAt,
        unsynced: meta.unsynced,
        // An open note's own, read as it changes, before its stored record catches up.
        links: dynamic.length > 0 ? [...explicit, ...dynamic] : explicit,
        tags: live?.tags ?? meta.tags ?? [],
        attachments: meta.attachments ?? [],
      });
    }
    return out;
  }

  /**
   * Every listed note as a base sees it (PEN-268): its record's values, kind, tags and links (an
   * open note's own, as it changes), bases and Trash left out. `place` gives each its folder path
   * and rendered path, which the workspace knows.
   */
  baseNotes(place: (id: string) => Pick<BaseNote, 'folderPath' | 'path'>): BaseNote[] {
    const local = this.host.local();
    const liveMap = this.host.live();
    const deleted = this.host.deleted();
    const out: BaseNote[] = [];
    for (const meta of local.values()) {
      // Bases see notes: no base, no plugin item (PEN-296).
      if (meta.deleted || !isNoteKind(meta.kind)) continue;
      if (deleted.has(meta.noteId) || isReserved(meta.noteId)) continue;
      const live = liveMap.get(meta.noteId);
      const noteKey = live?.key !== undefined ? live.key : (meta.key ?? null);
      out.push({
        id: meta.noteId,
        ...(noteKey ? { key: noteKey } : {}),
        title: live?.title ?? meta.title,
        ...(meta.kind !== undefined ? { kind: meta.kind } : {}),
        ...place(meta.noteId),
        // A record from before its created time was kept reads as made when last changed.
        createdAt: meta.createdAt ?? meta.updatedAt,
        updatedAt: Math.max(meta.updatedAt, live?.updatedAt ?? 0),
        size: meta.bytes,
        tags: live?.tags ?? meta.tags,
        links: live?.links ?? meta.links ?? [],
        properties: meta.properties,
        propertyTypes: meta.propertyTypes,
        ...(meta.picture !== undefined ? { picture: meta.picture } : {}),
      });
    }
    return out;
  }

  /** Where every note's text is held already (`lendTexts`), if anywhere. */
  private lent: (() => Promise<MentionText[]> | null) | null = null;

  /** Search holds every note's text, and keeps it up to date: it is read from there (A2053). */
  lendTexts(texts: () => Promise<MentionText[]> | null): void {
    this.lent = texts;
  }

  /** `localTexts` from where they are held already; null when they are not yet. */
  heldTexts(): Promise<MentionText[]> | null {
    const held = this.lent?.();
    if (!held) return null;
    return held.then((texts) => {
      const local = this.host.local();
      const deleted = this.host.deleted();
      return texts.filter(({ noteId }) => {
        const meta = local.get(noteId);
        return meta && !meta.deleted && isNoteKind(meta.kind) && !deleted.has(noteId);
      });
    });
  }

  /** Every local note's title and text, read from the store (unlinked mentions, T16). */
  async localTexts(): Promise<NoteText[]> {
    const store = await this.host.localStore();
    const texts = (await store.listTexts?.()) ?? [];
    const deleted = this.host.deleted();
    return texts.filter(
      (note) =>
        !note.deleted &&
        // An item's words are its pages' text, where no mention can become a link.
        isNoteKind(note.kind) &&
        !deleted.has(note.noteId) &&
        !isReserved(note.noteId),
    );
  }
}
