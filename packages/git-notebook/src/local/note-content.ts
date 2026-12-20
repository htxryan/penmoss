/**
 * A note's content as the notes API reads it (T19 of PEN-219): `GET /api/notes/:id/content`
 * (A121) and read_note's view (A150), with the notes it links to (A1656).
 */
import { findSection } from '@penmoss/core/diff-apply';
import { noteExcerpt } from '@penmoss/core/note-text';
import { bodyText, headingRefs, unsupportedNotice } from '@penmoss/model/edit-engine';
import { readNoteState, renderNote } from '@penmoss/model/markdown';
import { changedAtOf } from '../render';
import { propertiesObject, type Property, type PropertyValue } from '@penmoss/core/properties';
import { LocalError, type NoteCatalog, type NoteInfo } from './catalog';

/** A note as `GET /api/notes/:id/content` gives it (A121). */
export interface LocalNoteContent {
  readonly id: string;
  readonly key?: string;
  readonly title: string;
  readonly tags: string[];
  /** The note's description, or null (A1656). */
  readonly description: string | null;
  /** The note's custom properties, each name to its value, when it has any (PEN-208). */
  readonly properties?: Record<string, PropertyValue>;
  readonly markdown: string;
  readonly body: string;
  readonly headings: string[];
  readonly baseVersion: number;
  readonly deleted: boolean;
  /**
   * Set when the note holds content from a newer Penmoss (A1493): `markdown` and `body` are
   * then only its text, and edits to its body are refused.
   */
  readonly notice?: string;
}

/** `properties` for a reply, only when the note has some (PEN-208). */
function propertiesField(properties: readonly Property[]): {
  properties?: Record<string, PropertyValue>;
} {
  return properties.length > 0 ? { properties: propertiesObject(properties) } : {};
}

/** What one read gives an agent at once (A150). */
const READ_PART_BYTES = 60_000;
/** At most this many linked notes in read_note's `links` (A1656). */
const MAX_LINKED = 50;

const encoder = new TextEncoder();

/** Exact title match, ignoring the case of A–Z only (SQLite NOCASE, A175). */
const nocase = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** At most `maxBytes` of `text` from `offset`, ending at a line break when one is near (A150). */
function readPart(
  text: string,
  offset: number,
  maxBytes = READ_PART_BYTES,
): { text: string; nextOffset: number | null } {
  const window = text.slice(offset, offset + maxBytes);
  const { read } = encoder.encodeInto(window, new Uint8Array(maxBytes));
  if (offset + read >= text.length) return { text: window.slice(0, read), nextOffset: null };
  const lineEnd = window.lastIndexOf('\n', read - 1);
  const end = lineEnd >= read / 2 ? lineEnd + 1 : read;
  return { text: window.slice(0, end), nextOffset: offset + end };
}

/** Reads notes for `LocalNotebook`. */
export class LocalNoteReader {
  constructor(
    private readonly notes: NoteCatalog,
    /** When this writer last changed a note and has not synced it yet, or 0. */
    private readonly dirtyAt: (id: string) => number,
  ) {}

  /** `GET /api/notes/:id/content` (A121). */
  content(id: string): LocalNoteContent {
    const { doc, info } = this.notes.requireNote(id);
    const state = readNoteState(doc);
    const links = this.notes.resolver(doc);
    return {
      id,
      ...(info.key ? { key: info.key } : {}),
      title: state.title,
      tags: info.tags,
      description: info.description,
      ...propertiesField(state.properties),
      // `updated` as the note's file has it (A1024): its last change, not the
      // list's time, which is never before `created` (a day's note made ahead of its day).
      markdown: renderNote(state, id, Math.max(changedAtOf(doc), this.dirtyAt(id)), { links })
        .markdown,
      body: bodyText(state.body, links),
      headings: headingRefs(state.body),
      baseVersion: this.notes.remember(id, doc),
      deleted: info.deleted,
      // Only the text of a body this build cannot read, and said so (A1493).
      ...(state.unsupported ? { notice: unsupportedNotice(state.unsupported) } : {}),
    };
  }

  /**
   * The notes this one links to, each with its description when it has one (A1656): what an
   * agent reads to choose which link to follow. In the order they first appear, at most 50.
   */
  private linkedNotes(info: NoteInfo) {
    const wanted = [...new Set(info.links.map((link) => link.noteId))].filter(
      (each): each is string => typeof each === 'string' && each !== info.id,
    );
    if (wanted.length === 0) return [];
    const live = new Map(this.notes.live().map((note) => [note.id, note]));
    const linked: Array<{ id: string; title: string; description?: string }> = [];
    for (const noteId of wanted) {
      const note = live.get(noteId);
      if (!note) continue;
      linked.push({
        id: note.id,
        title: note.title,
        ...(note.agentDescription ? { description: note.agentDescription } : {}),
      });
      if (linked.length === MAX_LINKED) break;
    }
    return linked;
  }

  /** read_note's view (A150): the body or one section, at most `maxBytes` from `offset`. */
  view(
    id: string,
    options: { readonly heading?: string; readonly offset?: number; readonly maxBytes?: number },
  ) {
    const { doc, info } = this.notes.requireNote(id);
    const state = readNoteState(doc);
    const links = this.notes.resolver(doc);
    let text = bodyText(state.body, links);
    let heading: string | undefined;
    if (options.heading !== undefined && state.unsupported) {
      // Its text has no sections to find; only its whole text can be read (A1493).
      throw new LocalError(
        409,
        'unsupported_content',
        'This note holds content from a newer Penmoss; update Penmoss to read it by section. Read it without a heading for its text.',
        { nodeTypes: state.unsupported },
      );
    }
    if (options.heading !== undefined) {
      const lookup = findSection(state.body, options.heading);
      if (!lookup.ok) {
        const headings =
          lookup.reason === 'ambiguous'
            ? lookup.matches.map((m) => `${'#'.repeat(m.level)} ${m.text}`)
            : headingRefs(state.body);
        throw new LocalError(
          422,
          lookup.reason === 'ambiguous' ? 'heading_ambiguous' : 'heading_not_found',
          lookup.reason === 'ambiguous'
            ? `More than one heading reads “${options.heading}”; add its level`
            : `No heading reads “${options.heading}”`,
          { headings },
        );
      }
      const { section } = lookup;
      const blocks = [];
      for (let i = section.heading; i < section.end; i++) blocks.push(state.body.child(i));
      text = bodyText(state.body.type.create(state.body.attrs, blocks), links);
      heading = `${'#'.repeat(section.level)} ${section.text}`;
    }
    const offset = options.offset ?? 0;
    if (offset > text.length) {
      throw new LocalError(
        422,
        'offset_past_end',
        `offset ${offset} is past the end of the text (${text.length} characters)`,
        { length: text.length },
      );
    }
    const part = readPart(text, offset, options.maxBytes ?? READ_PART_BYTES);
    return {
      id,
      ...(info.key ? { key: info.key } : {}),
      title: state.title,
      tags: info.tags,
      // Not one AI Descriptions wrote of text the note no longer has (PEN-281).
      description: info.agentDescription,
      ...propertiesField(state.properties),
      links: this.linkedNotes(info),
      headings: headingRefs(state.body),
      baseVersion: this.notes.remember(id, doc),
      // When it last changed, by any writer (A823): what a reference's asOf is checked against.
      updatedAt: info.updatedAt,
      deleted: info.deleted,
      ...(heading === undefined ? {} : { heading }),
      text: part.text,
      offset,
      length: text.length,
      nextOffset: part.nextOffset,
      ...(state.unsupported ? { notice: unsupportedNotice(state.unsupported) } : {}),
    };
  }

  /** `GET /api/notes`: the most recently edited, or the notes with exactly a title. */
  listNotes(input: { readonly title?: string; readonly limit?: number; readonly items?: boolean }) {
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 5_000);
    let notes = this.notes.live({ items: input.items === true });
    if (input.title !== undefined) {
      const wanted = nocase(input.title.trim());
      notes = notes.filter((note) => nocase(note.title) === wanted);
    }
    notes.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1));
    return {
      notes: notes.slice(0, limit).map((note) => ({
        id: note.id,
        ...(note.key ? { key: note.key } : {}),
        title: note.title,
        kind: note.kind,
        period: note.period,
        excerpt: noteExcerpt(note.text),
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        seq: note.rev,
        tags: note.tags,
        description: note.agentDescription,
      })),
    };
  }
}
