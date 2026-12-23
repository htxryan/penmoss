/**
 * The shape of a note's Yjs document (A16), shared by the apps, the editor and the engine:
 *
 * - `prosemirror` (NOTE_ROOT): the body, bound to the editor.
 * - `title`: the title as plain text, so concurrent title edits merge by character.
 * - `meta`: attributes `id`, `created` (ISO 8601), `kind`, for periodic
 *   notes `period`, `deleted` (soft delete, restorable), `tags`, the
 *   description fields (`description`, `aiDescription`, `descriptionOf`,
 *   `descriptionAsk`) and each writer's `changedAt/<writer>` (A823). A note
 *   made before A1449 may also hold `notebook`
 *   (T43, A766), which nothing reads and a copy leaves behind.
 *
 * `updated` is not stored in the document (it would change on every
 * keystroke); a record keeps it beside the document.
 */
import { HAND_WRITTEN, parseAiSetting, type AiSetting } from '@penmoss/core/ai-description';
import { parseNoteKey } from '@penmoss/core/keys';
import { textEdit } from '@penmoss/core/text-edit';
import * as Y from '@y/y';
import { isPluginKind, type PluginKind } from './plugin-kind';

const NOTE_TITLE = 'title';
export const NOTE_META = 'meta';
/** Sequential note key (e.g. `PEN-342`) stored in `meta`, kept out of `title`. */
const META_KEY = 'key';
/** A note's description in `meta` (PEN-161; see `./description`). */
export const META_DESCRIPTION = 'description';
/** What the description describes, or who wrote it (see `./description`). */
export const META_DESCRIPTION_OF = 'descriptionOf';
/** A hand edit of it waits for an answer (see `./description`). */
export const META_DESCRIPTION_ASK = 'descriptionAsk';
/** A note's or a folder's own AI Descriptions value, `on` or `off` (absent is Inherit). */
export const AI_DESCRIPTION_ATTR = 'aiDescription';

/**
 * What a document is: a note, a daily or weekly note, a base (PEN-27, B3), a saved query over
 * notes whose definition `./base` keeps and which renders as `Name.base`, never as a note, or a
 * plugin's item (PEN-296, `./item`), `<plugin id>/<kind id>`, rendered as a directory.
 */
export type NoteKind = 'note' | 'daily' | 'weekly' | 'base' | PluginKind;

/** Whether a document of this kind is a note with a body (a note, daily or weekly), not a base or item. */
export function isNoteKind(kind: NoteKind | undefined): boolean {
  return kind === undefined || kind === 'note' || kind === 'daily' || kind === 'weekly';
}

export interface NoteIdentity {
  readonly id: string;
  /** Sequential note key (e.g. `PEN-342`), when assigned. */
  readonly key?: string | undefined;
  /** ISO 8601 with offset. */
  readonly created: string;
  readonly kind: NoteKind;
  readonly period?: string | undefined;
}

/** The note's sequential key (e.g. `PEN-342`), or null when none. */
export function readKey(doc: Y.Doc): string | null {
  const value: unknown = doc.get(NOTE_META).getAttr(META_KEY);
  return typeof value === 'string' ? (parseNoteKey(value)?.key ?? null) : null;
}

/** Sets or clears the note's sequential key in one transaction. */
export function setKey(doc: Y.Doc, key: string | null, origin: unknown = null): void {
  const meta = doc.get(NOTE_META);
  const current = readKey(doc);
  if (key === null || key.trim() === '') {
    if (current === null && meta.getAttr(META_KEY) === undefined) return;
    doc.transact(() => meta.deleteAttr(META_KEY), origin);
    return;
  }
  const parsed = parseNoteKey(key);
  if (!parsed) throw new RangeError(`Invalid note key: ${key}`);
  if (current === parsed.key) return;
  doc.transact(() => meta.setAttr(META_KEY, parsed.key), origin);
}

/** The description, or null when the note has none. */
export function readDescription(doc: Y.Doc): string | null {
  const value: unknown = doc.get(NOTE_META).getAttr(META_DESCRIPTION);
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** The description a person or an agent wrote; null for none, or one AI Descriptions keeps. */
export function handDescription(doc: Y.Doc): string | null {
  const by: unknown = doc.get(NOTE_META).getAttr(META_DESCRIPTION_OF);
  return by === HAND_WRITTEN ? readDescription(doc) : null;
}

/** Gives `doc` the description `from` has, and who wrote it (none: takes `doc`'s away). */
export function takeDescription(doc: Y.Doc, from: Y.Doc): void {
  const [meta, had] = [doc.get(NOTE_META), from.get(NOTE_META)];
  for (const attr of [META_DESCRIPTION, META_DESCRIPTION_OF, META_DESCRIPTION_ASK]) {
    const value: unknown = had.getAttr(attr);
    if (value === undefined || value === null) {
      if (meta.hasAttr(attr)) meta.deleteAttr(attr);
    } else if (meta.getAttr(attr) !== value) meta.setAttr(attr, value);
  }
}

/** The note's own AI Descriptions value (Inherit when unset). */
export function readAiSetting(doc: Y.Doc): AiSetting {
  return parseAiSetting(doc.get(NOTE_META).getAttr(AI_DESCRIPTION_ATTR));
}

/** The title as plain text (no line breaks). */
export function readTitle(doc: Y.Doc): string {
  return doc.get(NOTE_TITLE).toString();
}

/**
 * Makes the title equal `next` with the smallest edit (common prefix and
 * suffix kept), so a concurrent edit elsewhere in the title survives.
 */
export function setTitle(doc: Y.Doc, next: string, origin: unknown = null): void {
  const clean = next.replace(/[\r\n]+/g, ' ');
  const type = doc.get(NOTE_TITLE);
  const current = type.toString();
  const edit = textEdit(current, clean);
  if (!edit) return;
  doc.transact(() => {
    if (edit.to > edit.from) type.delete(edit.from, edit.to - edit.from);
    if (edit.insert) type.insert(edit.from, edit.insert);
  }, origin);
}

export function readIdentity(doc: Y.Doc): Partial<NoteIdentity> {
  const meta = doc.get(NOTE_META);
  const id: unknown = meta.getAttr('id');
  const key = readKey(doc);
  const created: unknown = meta.getAttr('created');
  const kind: unknown = meta.getAttr('kind');
  const period: unknown = meta.getAttr('period');
  return {
    ...(typeof id === 'string' ? { id } : {}),
    ...(key !== null ? { key } : {}),
    ...(typeof created === 'string' ? { created } : {}),
    ...(kind === 'note' || kind === 'daily' || kind === 'weekly' || kind === 'base'
      ? { kind }
      : isPluginKind(kind)
        ? { kind }
        : {}),
    ...(typeof period === 'string' ? { period } : {}),
  };
}

/** Sets up a new note's identity (and title) in one transaction. */
export function initNote(
  doc: Y.Doc,
  identity: NoteIdentity,
  title = '',
  origin: unknown = null,
): void {
  doc.transact(() => {
    const meta = doc.get(NOTE_META);
    meta.setAttr('id', identity.id);
    const parsedKey = identity.key ? parseNoteKey(identity.key)?.key : null;
    if (parsedKey) meta.setAttr(META_KEY, parsedKey);
    meta.setAttr('created', identity.created);
    meta.setAttr('kind', identity.kind);
    if (identity.period) meta.setAttr('period', identity.period);
    if (title) setTitle(doc, title);
  }, origin);
}

/** ISO 8601 with the local UTC offset, e.g. `2026-10-22T09:15:00-05:00` (frontmatter `created`). */
export function isoWithOffset(date: Date): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
  );
}

/** Where a note was when it went to Trash (T21), so restoring puts it back. */
export interface TrashInfo {
  /** When it was deleted (epoch ms, the deleting device's clock). */
  readonly at: number;
  /** Its folder then; null at the top level. */
  readonly folderId: string | null;
}

/**
 * Soft-deletes (or restores) a note; the change syncs like any edit, and the
 * indexer hides it. A deletion can record when and from which folder (T21's
 * Trash); restoring clears both.
 */
export function setDeleted(
  doc: Y.Doc,
  deleted: boolean,
  origin: unknown = null,
  info?: TrashInfo,
): void {
  doc.transact(() => {
    const meta = doc.get(NOTE_META);
    if (deleted) {
      meta.setAttr('deleted', true);
      if (info) {
        meta.setAttr('deletedAt', info.at);
        meta.setAttr('deletedFrom', info.folderId ?? '');
      }
    } else {
      meta.deleteAttr('deleted');
      if (meta.hasAttr('deletedAt')) meta.deleteAttr('deletedAt');
      if (meta.hasAttr('deletedFrom')) meta.deleteAttr('deletedFrom');
    }
  }, origin);
}

/** When and from where the note was deleted, if recorded (T21). */
export function readTrashInfo(doc: Y.Doc): Partial<TrashInfo> {
  const meta = doc.get(NOTE_META);
  const at: unknown = meta.getAttr('deletedAt');
  const from: unknown = meta.getAttr('deletedFrom');
  return {
    ...(typeof at === 'number' && Number.isFinite(at) ? { at } : {}),
    ...(typeof from === 'string' ? { folderId: from === '' ? null : from } : {}),
  };
}

export function isDeleted(doc: Y.Doc): boolean {
  return doc.get(NOTE_META).getAttr('deleted') === true;
}
