/**
 * Plugin items (PEN-296 T1): documents of a kind a plugin defines, such as Pages' page.
 *
 * An item is a Yjs document like a note or a base: the same ids, writers, title, Trash, history
 * and comments. Its identity's `kind` is `<plugin id>/<kind id>` (`app.penmoss.pages/page`), and
 * `meta` holds `item/ext`, the extension its directory is rendered with (`page`), so the engine
 * renders an item from its document alone, whether or not its plugin is here or turned on.
 *
 * A files item keeps its files in the `files` root: each attribute is a path relative to the
 * item (`index.html`, `assets/app.js`), and its value is either a `Y.Node` holding the file's text
 * (two people and an agent can edit one file at once) or `{ attachment: 'attachments/<sha256>.<ext>' }`
 * for a binary file (a picture, a font), stored once as any attachment is. It renders to git as
 * the directory `Title.<ext>/`, a working static site.
 */
import { textEdit } from '@penmoss/core/text-edit';
import * as Y from '@y/y';
import { NOTE_META, readIdentity } from './note';
import { isPluginKind, type PluginKind } from './plugin-kind';
import { ModelError } from './errors';
import { copyPageData, PAGE_DATA_FILE, restorePageData, serializePageData } from './page-data';

export { isPluginKind, KIND_ID, PLUGIN_ID, type PluginKind } from './plugin-kind';

/** The root that holds a files item's files. */
const ITEM_FILES = 'files';
/** `meta`'s attribute naming the extension an item renders with. */
const ITEM_EXT_ATTR = 'item/ext';

/** An item's directory extension: 1 to 16 lower-case letters or digits. */
const ITEM_EXT = /^[a-z0-9]{1,16}$/;
/** Extensions an item never takes: Penmoss's own files and the ones a browser treats specially. */
const RESERVED_EXTS = new Set(['md', 'base', 'git', 'penmoss']);

/** The most files an item holds, and the most text across them (P2's limits). */
export const MAX_ITEM_FILES = 500;
const MAX_ITEM_TEXT = 10 * 1024 * 1024;
/** The longest path inside an item. */
const MAX_PATH = 200;

/** The plugin a kind belongs to. */
export function pluginOfKind(kind: PluginKind): string {
  return kind.slice(0, kind.indexOf('/'));
}

/** Whether `ext` may name an item's directory. */
export function validItemExt(ext: unknown): ext is string {
  return typeof ext === 'string' && ITEM_EXT.test(ext) && !RESERVED_EXTS.has(ext);
}

/** Whether the document is a plugin item. */
export function isItem(doc: Y.Doc): boolean {
  return isPluginKind(readIdentity(doc).kind);
}

/** The extension an item renders with, or null when the document is no item or holds none valid. */
export function itemExt(doc: Y.Doc): string | null {
  if (!isItem(doc)) return null;
  const ext: unknown = doc.get(NOTE_META).getAttr(ITEM_EXT_ATTR);
  return validItemExt(ext) ? ext : null;
}

/** Sets a new item's extension (with its identity, in `initNote`'s transaction or after it). */
export function setItemExt(doc: Y.Doc, ext: string, origin: unknown = null): void {
  if (!validItemExt(ext)) throw new Error(`“${String(ext)}” can't name an item's directory`);
  doc.transact(() => doc.get(NOTE_META).setAttr(ITEM_EXT_ATTR, ext), origin);
}

/**
 * Whether `path` may name a file inside an item: relative, `/`-separated, no empty, `.` or `..`
 * segment, no segment starting with `.` (nothing hidden, nothing git or Penmoss reads), no `\`,
 * no control characters, at most 200 characters.
 */
export function validItemPath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\:*?"<>|]/.test(path)) return false;
  return path.split('/').every((part) => part.length > 0 && !part.startsWith('.'));
}

/** A binary file of an item: an attachment stored once in `attachments/`. */
interface ItemAttachment {
  readonly attachment: string;
}

/** One file of an item as read. */
export type ItemFile =
  | { readonly path: string; readonly kind: 'text'; readonly text: string }
  | { readonly path: string; readonly kind: 'attachment'; readonly attachment: string };

const ATTACHMENT_REF = /^attachments\/[0-9a-f]{64}\.[a-z0-9]{1,10}$/;

function asAttachment(value: unknown): ItemAttachment | null {
  if (!value || typeof value !== 'object' || value instanceof Y.Node) return null;
  const ref = (value as Record<string, unknown>)['attachment'];
  return typeof ref === 'string' && ATTACHMENT_REF.test(ref) ? { attachment: ref } : null;
}

/** The text node of a text file, or null when the path holds none (or an attachment). */
/** A text file's node (its Y text), for anchors in it (PEN-297 T8); null for any other. */
export function itemFileNode(doc: Y.Doc, path: string): Y.Node | null {
  return itemTextNode(doc, path);
}

function itemTextNode(doc: Y.Doc, path: string): Y.Node | null {
  const value: unknown = doc.get(ITEM_FILES).getAttr(path);
  return value instanceof Y.Node ? value : null;
}

/** Every valid file of an item, sorted by path; anything else in `files` is left out. */
export function readItemFiles(doc: Y.Doc): ItemFile[] {
  const out: ItemFile[] = [];
  for (const [key, value] of doc.get(ITEM_FILES).attrEntries()) {
    const path = String(key);
    if (!validItemPath(path)) continue;
    if (value instanceof Y.Node) {
      out.push({ path, kind: 'text', text: value.toString() });
      continue;
    }
    const ref = asAttachment(value);
    if (ref) out.push({ path, kind: 'attachment', attachment: ref.attachment });
  }
  // A path that is also a directory of another (`a` and `a/b`) can't both be files on disk.
  const sorted = out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const dirs = new Set<string>();
  for (const file of sorted) {
    const parts = file.path.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  return sorted.filter((file) => !dirs.has(file.path));
}

/** One file's text, or null when the item has no text file there. */
export function readItemText(doc: Y.Doc, path: string): string | null {
  return itemTextNode(doc, path)?.toString() ?? null;
}

export type ItemFileErrorCode =
  'bad_path' | 'too_many_files' | 'too_much_text' | 'not_found' | 'exists';

/** Why a change to an item's files is refused. */
export class ItemFileError extends ModelError<ItemFileErrorCode> {
  constructor(message: string, code: ItemFileErrorCode) {
    super(code, message, 'ItemFileError');
  }
}

function textTotal(doc: Y.Doc, except?: string): number {
  let total = 0;
  for (const [key, value] of doc.get(ITEM_FILES).attrEntries()) {
    if (String(key) !== except && value instanceof Y.Node) total += value.length;
  }
  return total;
}

/** Refuses a file at `path` holding `added` characters where the item has no room for it. */
export function checkItemRoom(doc: Y.Doc, path: string, added: number): void {
  if (!validItemPath(path)) {
    throw new ItemFileError(
      `“${String(path)}” can't name a file here: use a relative path such as assets/app.js, with no part starting with a dot.`,
      'bad_path',
    );
  }
  const files = doc.get(ITEM_FILES);
  if (!files.hasAttr(path) && files.attrSize >= MAX_ITEM_FILES) {
    throw new ItemFileError(`An item holds at most ${MAX_ITEM_FILES} files.`, 'too_many_files');
  }
  if (textTotal(doc, path) + added > MAX_ITEM_TEXT) {
    throw new ItemFileError('An item holds at most 10 MB of text.', 'too_much_text');
  }
}

/**
 * Refuses a new file where a directory is, or under a path that is a file: only one of the two
 * can be on disk, so the other would be hidden. `moving` is the file being moved there.
 */
export function checkItemPlace(doc: Y.Doc, path: string, moving?: string): void {
  if (doc.get(ITEM_FILES).hasAttr(path)) return;
  for (const { path: other } of readItemFiles(doc)) {
    if (other === moving) continue;
    if (other.startsWith(`${path}/`)) {
      throw new ItemFileError(`“${path}” is a folder here already.`, 'exists');
    }
    if (path.startsWith(`${other}/`)) {
      throw new ItemFileError(`“${other}” is a file, so it can't hold “${path}”.`, 'exists');
    }
  }
}

/**
 * Makes a text file hold `text` with the smallest edit (common prefix and suffix kept), so an
 * edit elsewhere in the file by someone else at the same time survives. Creates the file when it
 * isn't there (replacing an attachment at that path).
 */
export function writeItemText(
  doc: Y.Doc,
  path: string,
  text: string,
  origin: unknown = null,
): void {
  checkItemRoom(doc, path, text.length);
  doc.transact(() => {
    const files = doc.get(ITEM_FILES);
    let node = itemTextNode(doc, path);
    if (!node) {
      node = new Y.Node();
      files.setAttr(path, node);
      if (text) node.insert(0, text);
      return;
    }
    const edit = textEdit(node.toString(), text);
    if (!edit) return;
    if (edit.to > edit.from) node.delete(edit.from, edit.to - edit.from);
    if (edit.insert) node.insert(edit.from, edit.insert);
  }, origin);
}

/** Puts a binary file at `path`: a reference to an attachment the caller has stored. */
export function writeItemAttachment(
  doc: Y.Doc,
  path: string,
  attachment: string,
  origin: unknown = null,
): void {
  checkItemRoom(doc, path, 0);
  if (!ATTACHMENT_REF.test(attachment)) {
    throw new ItemFileError(`“${attachment}” is no attachment.`, 'bad_path');
  }
  doc.transact(() => doc.get(ITEM_FILES).setAttr(path, { attachment }), origin);
}

/** Removes a file. False when there was none. */
export function deleteItemFile(doc: Y.Doc, path: string, origin: unknown = null): boolean {
  const files = doc.get(ITEM_FILES);
  if (!files.hasAttr(path)) return false;
  doc.transact(() => files.deleteAttr(path), origin);
  return true;
}

/** Moves a file to another path (its text is copied: history stays with the item). */
export function renameItemFile(doc: Y.Doc, from: string, to: string, origin: unknown = null): void {
  const files = doc.get(ITEM_FILES);
  const value: unknown = files.getAttr(from);
  if (value === undefined) throw new ItemFileError(`There is no file “${from}”.`, 'not_found');
  if (from === to) return;
  if (files.hasAttr(to)) throw new ItemFileError(`There is a file “${to}” already.`, 'exists');
  checkItemRoom(doc, to, 0);
  doc.transact(() => {
    if (value instanceof Y.Node) {
      const node = new Y.Node();
      files.setAttr(to, node);
      const text = value.toString();
      if (text) node.insert(0, text);
    } else {
      files.setAttr(to, value);
    }
    files.deleteAttr(from);
  }, origin);
}

/** A text file's text for search: tags, scripts and styles dropped from HTML, the rest as is. */
export function itemSearchText(doc: Y.Doc): string {
  const parts: string[] = [];
  for (const file of readItemFiles(doc)) {
    if (file.kind !== 'text') continue;
    if (/\.html?$/i.test(file.path)) {
      parts.push(
        file.text
          .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
          .replace(/<[^>]*>/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim(),
      );
    } else if (/\.(md|txt)$/i.test(file.path)) {
      parts.push(file.text);
    }
  }
  return parts.filter(Boolean).join('\n');
}

/** Copies an item's files into another document (a copy, a move to another notebook). */
export function copyItemFiles(from: Y.Doc, to: Y.Doc, origin: unknown = null): void {
  const ext = itemExt(from);
  to.transact(() => {
    if (ext) to.get(NOTE_META).setAttr(ITEM_EXT_ATTR, ext);
    const files = to.get(ITEM_FILES);
    for (const file of readItemFiles(from)) {
      if (file.kind === 'text') {
        const node = new Y.Node();
        files.setAttr(file.path, node);
        if (file.text) node.insert(0, file.text);
      } else {
        files.setAttr(file.path, { attachment: file.attachment });
      }
    }
  }, origin);
  copyPageData(from, to, origin);
}

/**
 * An item as History shows a version of it (PEN-297 T6): its title, then each file under its
 * path as a heading, a text file in a code block (fenced longer than any run of backticks in
 * it), a picture or font by its attachment; so a version's diff is each file's changes.
 */
export function itemVersionMarkdown(doc: Y.Doc, title: string): string {
  const parts = [`---\ntitle: ${JSON.stringify(title)}\n---\n`];
  const serializedData = serializePageData(doc);
  const files: ItemFile[] = readItemFiles(doc).filter(
    (file) => !(serializedData !== null && file.path === PAGE_DATA_FILE),
  );
  if (serializedData !== null) {
    files.push({ path: PAGE_DATA_FILE, kind: 'text', text: serializedData });
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
  for (const file of files) {
    if (file.kind === 'attachment') {
      parts.push(`## ${file.path}\n\nA file: ${file.attachment}\n`);
      continue;
    }
    const longest = Math.max(2, ...[...file.text.matchAll(/`+/g)].map((run) => run[0].length));
    const fence = '`'.repeat(longest + 1);
    const lang = /\.([a-z0-9]+)$/i.exec(file.path)?.[1]?.toLowerCase() ?? '';
    const text = file.text.endsWith('\n') || file.text === '' ? file.text : `${file.text}\n`;
    parts.push(`## ${file.path}\n\n${fence}${lang}\n${text}${fence}\n`);
  }
  return parts.join('\n');
}

/** Makes `doc`'s files those of `version` (History's Restore), each text file by its smallest edit. */
export function restoreItemFiles(doc: Y.Doc, version: Y.Doc, origin: unknown = null): void {
  const then = new Map(readItemFiles(version).map((file) => [file.path, file]));
  doc.transact(() => {
    for (const file of readItemFiles(doc)) {
      if (!then.has(file.path)) deleteItemFile(doc, file.path, origin);
    }
    for (const file of then.values()) {
      if (file.kind === 'text') writeItemText(doc, file.path, file.text, origin);
      else writeItemAttachment(doc, file.path, file.attachment, origin);
    }
  }, origin);
  restorePageData(doc, version, origin);
}
