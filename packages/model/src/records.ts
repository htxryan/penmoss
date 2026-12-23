/**
 * Building and merging stored note records (A7) for Yjs 14 notes, without an
 * editor: used by the replica keeper when another writer changed a record
 * (multi-window safety), by the git engine (A860) and for conflict copies (A1735).
 */
import { walkDoc } from '@penmoss/core/doc-json';
import { ulid } from '@penmoss/core/ids';
import { extractKeyRefs, extractLinks, firstPicture } from '@penmoss/core/links';
import { parseAttachmentPath } from '@penmoss/core/attachments';
import { noteHeadings } from '@penmoss/core/search';
import * as Y from '@y/y';
import {
  AI_DESCRIPTION_ATTR,
  META_DESCRIPTION,
  META_DESCRIPTION_ASK,
  META_DESCRIPTION_OF,
  initNote,
  isDeleted,
  isoWithOffset,
  readIdentity,
  readKey,
  readTitle,
  readTrashInfo,
  setDeleted,
  type TrashInfo,
} from './note';
import {
  linksField,
  needsLinks,
  needsValues,
  valuesField,
  withoutLinks,
  type NoteMeta,
  type NoteRecord,
  type PropertyTypes,
  type PropertyValues,
} from './record-types';
import type { NoteKind } from './note';
import { copyItemFiles, isItem, itemSearchText, readItemFiles } from './item';
import { isPluginKind } from './plugin-kind';

export { LINKS_VERSION, linksField, needsLinks, needsValues, withoutLinks } from './record-types';
import { isBaseAttr } from './base';
import { copyThreads } from './comments/copy';
import { NOTE_META } from './note';
import { NOTE_ROOT } from './replica';
import { META_TAG_PREFIX, noteTags } from './tags';
import { isPropertyAttr, propertyTypesOf, propertyValuesOf } from './properties';
import { bodyExtras, bodyJson, createYjs14Replica } from './yjs14';
import { noteExcerpt, noteText } from '@penmoss/core/note-text';
import { displayTitle } from '@penmoss/core/titles';

/** Appended to a conflict copy's title (A1735). */
export const CONFLICT_SUFFIX = ' (conflict copy)';

/** The record with its links computed from its document (nothing else changes but `rev`). */
export function withLinks(record: NoteRecord): NoteRecord {
  const replica = createYjs14Replica();
  try {
    replica.applyUpdate(record.update);
    return {
      ...withoutLinks(record),
      ...linksField(replica.links(), replica.picture(), replica.keyRefs(), replica.extras()),
      rev: newRev(),
    };
  } finally {
    replica.destroy();
  }
}

/** What a document is (`meta.kind`); a document with none is a note. */
export function kindOf(doc: Y.Doc): NoteKind {
  return readIdentity(doc).kind ?? 'note';
}

/** When a note was made (`meta.created`), in epoch ms; undefined when it doesn't say. */
export function createdOf(doc: Y.Doc): number | undefined {
  const created = readIdentity(doc).created;
  const at = created ? Date.parse(created) : Number.NaN;
  return Number.isFinite(at) ? at : undefined;
}

/**
 * The record with whatever an older build left out filled in from its document: its links
 * (`needsLinks`) and its property values and kind (`needsValues`). Nothing else changes but `rev`.
 */
export function fillRecord(record: NoteRecord): NoteRecord {
  const doc = docOf([record.update]);
  try {
    const body = needsLinks(record) ? bodyJson(doc) : null;
    const links = body
      ? linksField(extractLinks(body), firstPicture(body), extractKeyRefs(body), bodyExtras(body))
      : {};
    const values = needsValues(record)
      ? valuesField(propertyValuesOf(doc), kindOf(doc), createdOf(doc), readKey(doc))
      : {};
    // Read again with the links: an older build left out the words links show (LINKS_VERSION 5),
    // and stored an item as a note (VALUES_VERSION 3).
    const item = isItem(doc);
    const text = item ? { text: itemSearchText(doc) } : body ? { text: noteText(body) } : {};
    const base = needsLinks(record) ? withoutLinks(record) : record;
    return { ...base, ...links, ...values, ...text, rev: newRev() };
  } finally {
    doc.destroy();
  }
}

/** A new `rev` for a record write. */
export function newRev(): string {
  return crypto.randomUUID();
}

export interface RecordFields {
  readonly unsynced: boolean;
  readonly updatedAt?: number;
}

/** The record for a document (title, text and deleted flag read from it). */
/** `propertyTypes` when there are any, as records and metas carry it. */
function propertyTypesField(types: PropertyTypes): { propertyTypes?: PropertyTypes } {
  return Object.keys(types).length > 0 ? { propertyTypes: types } : {};
}

function propertiesField(values: PropertyValues): { properties?: PropertyValues } {
  return Object.keys(values).length > 0 ? { properties: values } : {};
}

export function recordFromDoc(noteId: string, doc: Y.Doc, fields: RecordFields): NoteRecord {
  const replica = createYjs14Replica(doc);
  const deleted = isDeleted(doc);
  const trash = deleted ? readTrashInfo(doc) : {};
  const body = bodyJson(doc);
  return {
    noteId,
    engine: replica.engine,
    update: replica.encodeStateAsUpdate(),
    stateVector: replica.encodeStateVector(),
    text: isItem(doc) ? itemSearchText(doc) : noteText(body),
    title: readTitle(doc),
    ...linksField(extractLinks(body), firstPicture(body), extractKeyRefs(body), bodyExtras(body)),
    tags: noteTags(doc),
    headings: noteHeadings(body),
    ...propertyTypesField(propertyTypesOf(doc)),
    ...valuesField(propertyValuesOf(doc), kindOf(doc), createdOf(doc), readKey(doc)),
    ...(deleted ? { deleted: true } : {}),
    ...(trash.at !== undefined ? { deletedAt: trash.at } : {}),
    ...(trash.folderId !== undefined ? { deletedFrom: trash.folderId } : {}),
    updatedAt: fields.updatedAt ?? Date.now(),
    unsynced: fields.unsynced,
    rev: newRev(),
  };
}

function docOf(updates: readonly Uint8Array[]): Y.Doc {
  const doc = new Y.Doc();
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
}

/** The record holding every update in `updates`, merged. */
export function recordFromUpdates(
  noteId: string,
  updates: readonly Uint8Array[],
  fields: RecordFields,
): NoteRecord {
  const doc = docOf(updates);
  try {
    return recordFromDoc(noteId, doc, fields);
  } finally {
    doc.destroy();
  }
}

/**
 * Merges a record another writer stored into the one this writer is about to
 * store. Nothing is lost: Yjs merges both, and the result is unsynced if
 * either side was.
 */
export function mergeRecords(stored: NoteRecord, mine: NoteRecord): NoteRecord {
  return recordFromUpdates(mine.noteId, [stored.update, mine.update], {
    unsynced: mine.unsynced || stored.unsynced,
    updatedAt: Math.max(mine.updatedAt, stored.updatedAt),
  });
}

/** Applies a local change to a stored note (one that is not open), e.g. deleting it. */
export function changeRecord(record: NoteRecord, change: (doc: Y.Doc) => void): NoteRecord {
  const doc = docOf([record.update]);
  try {
    change(doc);
    return recordFromDoc(record.noteId, doc, { unsynced: true });
  } finally {
    doc.destroy();
  }
}

/** Soft-deletes (or restores) a stored note, recording when and from where (T21). */
export function deleteRecord(record: NoteRecord, deleted = true, info?: TrashInfo): NoteRecord {
  return changeRecord(record, (doc) => setDeleted(doc, deleted, null, info));
}

/**
 * A copy of a note's local state as a new note (A640), made when a change kept as a page went
 * cannot join the record, so its edits are kept without merging them into another document.
 * The body is copied into fresh Yjs items (this device's client id), so the copy shares no
 * history with the original.
 */
export function conflictCopy(
  state: Uint8Array,
  options: { readonly id?: string; readonly now?: Date } = {},
): NoteRecord {
  const source = docOf([state]);
  let title: string;
  try {
    title = displayTitle(readTitle(source)) + CONFLICT_SUFFIX;
  } finally {
    source.destroy();
  }
  return copyNote(state, { ...options, title, tags: false });
}

export interface NoteCopyOptions {
  /** The copy's title, as given (Duplicate's "(copy)" name, or the original's for another notebook). */
  readonly title: string;
  readonly id?: string;
  readonly now?: Date;
  /** Links to notes copied with it: each original id to its copy's (T68, #230). */
  readonly links?: ReadonlyMap<string, string>;
  /**
   * Whether the frontmatter tags go with it (default true; A1353: Copy to Notebook's
   * Copy Tags). Inline `#tags` are the body's text and always go.
   */
  readonly tags?: boolean;
  /**
   * The note itself moved to another notebook: it keeps when it was made, its comments, and its
   * sequential key when `keepKey` allows it (a note there may have the same one).
   */
  readonly moved?: { readonly keepKey: (key: string) => boolean };
}

const COPY = / \(copy(?: (\d+))?\)$/;

/**
 * Duplicate's title (#227): `<title> (copy)`, then `(copy 2)`, `(copy 3)` for later copies of
 * the same note. A copy of a copy counts from the same base, so copying "Plan (copy)" makes the
 * next free number of "Plan".
 */
export function copyTitle(title: string, titles: Iterable<string>): string {
  const base = displayTitle(title).replace(COPY, '');
  let highest = 0;
  for (const other of titles) {
    if (!other.startsWith(`${base} (copy`)) continue;
    const match = COPY.exec(other);
    if (!match || other.slice(0, match.index) !== base) continue;
    highest = Math.max(highest, match[1] ? Number(match[1]) : 1);
  }
  return highest === 0 ? `${base} (copy)` : `${base} (copy ${highest + 1})`;
}

/** What `meta` holds of a note's description (`./description`), which a copy keeps. */
const DESCRIPTION_ATTRS: ReadonlySet<string> = new Set([
  META_DESCRIPTION,
  META_DESCRIPTION_OF,
  META_DESCRIPTION_ASK,
  AI_DESCRIPTION_ATTR,
]);

/** The node types that point at another note by `noteId` (wikilinks and embeds). */
const LINK_NODES = new Set(['wikilink', 'embed']);

/** Points each link and embed at the copy of the note it named, where there is one. */
function remapLinks(root: Y.Node, links: ReadonlyMap<string, string>): void {
  const visit = (node: Y.Node) => {
    const ops = (node.toDelta().toJSON() as { children?: { insert?: unknown }[] }).children ?? [];
    let index = 0;
    for (const op of ops) {
      if (typeof op.insert === 'string') {
        index += op.insert.length;
        continue;
      }
      const count = Array.isArray(op.insert) ? op.insert.length : 1;
      for (let i = 0; i < count; i++) {
        const child: unknown = node.get(index + i);
        if (!(child instanceof Y.Node)) continue;
        const name: unknown = (child as { name?: unknown }).name;
        if (typeof name === 'string' && LINK_NODES.has(name)) {
          const target: unknown = child.getAttr('noteId');
          const mapped = typeof target === 'string' ? links.get(target) : undefined;
          if (mapped) child.setAttr('noteId', mapped);
        }
        visit(child);
      }
      index += count;
    }
  };
  visit(root);
}

/**
 * A copy of a note as a new note (T68: Duplicate, #227, and a copy to another notebook, #230):
 * a new id and creation time, the title given, the body in fresh Yjs items (no shared history),
 * the frontmatter tags unless `tags` is false, its properties (PEN-208) and its description; one
 * that `moved` keeps its creation time and may keep its key; a base's copy is a
 * base with its definition (PEN-27). Comments stay with the original, as they were about that
 * note, unless it `moved`: then the original is in Trash, and they go with it.
 */
export function copyNote(state: Uint8Array, options: NoteCopyOptions): NoteRecord {
  const now = options.now ?? new Date();
  const id = options.id ?? ulid(now.getTime());
  const source = docOf([state]);
  const copy = new Y.Doc();
  try {
    copy.transact(() => {
      // A base's copy is a base, with its definition (PEN-27), and a plugin item's an item with
      // its files (PEN-296); every other copy is a note.
      const sourceKind = readIdentity(source).kind;
      const kind = sourceKind === 'base' || isPluginKind(sourceKind) ? sourceKind : 'note';
      const { created, key } = readIdentity(source);
      initNote(
        copy,
        {
          id,
          created: (options.moved && created) || isoWithOffset(now),
          kind,
          ...(key && options.moved?.keepKey(key) ? { key } : {}),
        },
        options.title,
      );
      const meta = copy.get(NOTE_META);
      if (options.tags !== false) {
        for (const [key, value] of source.get(NOTE_META).attrEntries()) {
          if (String(key).startsWith(META_TAG_PREFIX)) meta.setAttr(String(key), value);
        }
      }
      // Properties always travel with the note (PEN-208), and its description and its own
      // AI Descriptions value (PEN-161): they are part of what it says.
      for (const [key, value] of source.get(NOTE_META).attrEntries()) {
        if (
          isPropertyAttr(String(key)) ||
          isBaseAttr(String(key)) ||
          DESCRIPTION_ATTRS.has(String(key))
        ) {
          meta.setAttr(String(key), value);
        }
      }
      copy.get(NOTE_ROOT).applyDelta(source.get(NOTE_ROOT).toDeltaDeep());
      if (isPluginKind(kind)) copyItemFiles(source, copy);
      if (options.moved) copyThreads(source, copy);
      if (options.links && options.links.size > 0) remapLinks(copy.get(NOTE_ROOT), options.links);
    });
    return recordFromDoc(id, copy, { unsynced: true, updatedAt: now.getTime() });
  } finally {
    source.destroy();
    copy.destroy();
  }
}

/**
 * The attachments a note's body shows or links (`attachments/<sha256>.<ext>`), each once, and an
 * item's binary files (PEN-296).
 */
export function noteAttachmentPaths(state: Uint8Array): string[] {
  const doc = docOf([state]);
  try {
    const found = new Set<string>();
    for (const file of readItemFiles(doc))
      if (file.kind === 'attachment') found.add(file.attachment);
    walkDoc(bodyJson(doc), (node) => {
      // A mark's too: a drawing's picture is linked to its source, `[![…](x.svg)](x.excalidraw)`.
      for (const { attrs } of [node, ...(node.marks ?? [])]) {
        for (const value of Object.values(attrs ?? {})) {
          if (typeof value === 'string' && parseAttachmentPath(value)) found.add(value);
        }
      }
    });
    return [...found];
  } finally {
    doc.destroy();
  }
}

const TITLE_LENGTH = 120;

export function toMeta(record: NoteRecord): NoteMeta {
  let { title } = record;
  let body = record.text;
  if (title === undefined) {
    // Records from before T6 have no title: use the first line, as the spike did.
    const newline = body.indexOf('\n');
    title = newline === -1 ? body : body.slice(0, newline);
    body = newline === -1 ? '' : body.slice(newline + 1);
  }
  return {
    noteId: record.noteId,
    engine: record.engine,
    title: title.slice(0, TITLE_LENGTH),
    // An item has no body: its excerpt is its files' words.
    excerpt: record.excerpt || noteExcerpt(body),
    tags: record.tags ?? [],
    ...propertyTypesField(record.propertyTypes ?? {}),
    ...propertiesField(record.properties ?? {}),
    ...(record.kind !== undefined ? { kind: record.kind } : {}),
    ...(record.key !== undefined ? { key: record.key } : {}),
    ...(record.createdAt !== undefined ? { createdAt: record.createdAt } : {}),
    ...(record.valuesVersion !== undefined ? { valuesVersion: record.valuesVersion } : {}),
    ...(record.picture !== undefined ? { picture: record.picture } : {}),
    updatedAt: record.updatedAt,
    unsynced: record.unsynced,
    deleted: record.deleted ?? false,
    ...(record.deletedAt !== undefined ? { deletedAt: record.deletedAt } : {}),
    ...(record.deletedFrom !== undefined ? { deletedFrom: record.deletedFrom } : {}),
    bytes: record.update.byteLength,
    ...(record.links?.length ? { links: record.links } : {}),
    ...(record.keyRefs?.length ? { keyRefs: record.keyRefs } : {}),
    ...(record.tasks?.length ? { tasks: record.tasks } : {}),
    ...(record.linksVersion !== undefined ? { linksVersion: record.linksVersion } : {}),
    ...(record.attachments?.length ? { attachments: record.attachments } : {}),
  };
}
