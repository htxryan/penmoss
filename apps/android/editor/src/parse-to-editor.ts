/** Reads the app's messages, refusing any that is malformed (protocol.ts). */

import { MAX_FIND_QUERY } from '@penmoss/core/find';
import { MAX_SYMBOLS, readSymbolList } from '@penmoss/core/line-symbols';
import { MAX_ALIASES } from '@penmoss/core/aliases';
import {
  type FontChoice,
  fontSettingProblem,
  INTERFACE_FONT_SETTING,
  NOTE_FONT_SETTING,
  NOTE_FONT_SIZE_SETTING,
} from '@penmoss/core/fonts';
import { COMMAND_ID_PATTERN } from '@penmoss/editor/keys';
import { isRecord, isString } from './guards';
import { COMMENT_TO_EDITOR_TYPES, parseCommentMessage } from './comments-protocol';
import { COMPOSER_TO_EDITOR_TYPES, parseComposerMessage } from './composer-protocol';
import {
  BLOCK_ACTIONS,
  BLOCK_ID,
  BLOCK_PURPOSES,
  type BlockAction,
  type BlockPurpose,
  BRIDGE_VERSION,
  COPY_FORMATS,
  COPY_SCOPES,
  type CopyFormat,
  type CopyScope,
  DAY_PATTERN,
  type BaseDirectoryEntry,
  type DirectoryEntry,
  FILE_PATH,
  type FileEntry,
  FORMAT_COMMANDS,
  type FormatCommand,
  isPeriodKind,
  MAX_BLOCK_QUERY,
  MAX_FILE_NAME,
  MAX_FOLD_KEY,
  MAX_FOLDS,
  MAX_INSERT_FILES,
  MAX_PLAIN_CHARS,
  MEDIA_TYPE,
  SCENE_PATH,
  type StoredUpdate,
  WEB_PICTURE_MODES,
  type WebPictureMode,
} from './protocol-basics';
import { type PropertySetType, type ToEditor } from './to-editor';
import { PROPERTY_LIMITS, PROPERTY_TYPES } from '@penmoss/core/properties';
import {
  CONTENT_STATES,
  type ContentState,
  MAX_HEADING_CHARS,
  MAX_REPORTED_FOOTNOTES,
} from './from-editor';

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
export const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** What `insertImages` may name: attachments only (A304). */
const ATTACHMENT_PATH = /^attachments\/[0-9a-f]{64}\.(png|jpg|gif|webp|avif)$/;
/**
 * Longer than any tag Ryan types, so one set on the web (which has no limit)
 * can still be removed from the phone (A361); the page normalises what it gets
 * with the shared rules. Checked against apps/android/contract/tags-v1.json.
 */
export const MAX_TAG_CHARS = 1000;

/** What a base embed can be (core's `BaseEmbed`). */
const BASE_EMBED_KINDS: ReadonlySet<string> = new Set(['missing', 'invalid', 'no-view', 'ok']);
/** The longest description the app may send (core's `DESCRIPTION_MAX_CHARS`). */
const MAX_DESCRIPTION_CHARS = 600;

/** A property's name as the app may send one (PEN-208): text no longer than core allows. */
function isPropertyName(name: unknown): name is string {
  return isString(name) && name !== '' && [...name].length <= PROPERTY_LIMITS.name;
}

function isPropertyType(type: unknown): type is PropertySetType {
  return (PROPERTY_TYPES as readonly unknown[]).includes(type);
}

/** A note's remembered toggles, or null when malformed or too many (T40 P8, ED8). */
function foldsOf(value: unknown): Record<string, boolean> | null {
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_FOLDS) return null;
  const out: Record<string, boolean> = {};
  for (const [key, open] of entries) {
    if (!key || key.length > MAX_FOLD_KEY || typeof open !== 'boolean') return null;
    out[key] = open;
  }
  return out;
}

/** Files to insert: 1 to `MAX_INSERT_FILES`, each a file path and a name; null if not. */
function fileEntries(value: unknown): FileEntry[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_INSERT_FILES) return null;
  const out: FileEntry[] = [];
  for (const entry of value as unknown[]) {
    if (!isRecord(entry)) return null;
    const { path, name } = entry;
    if (!isString(path) || !FILE_PATH.test(path)) return null;
    if (!isString(name) || name.length > MAX_FILE_NAME) return null;
    out.push({ path, name });
  }
  return out;
}

/** A request's tag (T40 P9): the app's own short id. */
/** A plugin's id and an action's, as their manifest allows them (packages/plugins). */
const PLUGIN_ID = /^[a-z0-9][a-z0-9.-]{0,99}$/;
const ACTION_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** More commands than the registry will ever have: a `keys` message past it is refused. */
const MAX_KEYS_ENTRIES = 1000;

/**
 * The bindings of a `keys` message: lists of strings by command id. Their combinations are
 * checked where they are used (`usableBindings`, A90), as the web checks what sync brings.
 */
function bindingLists(value: unknown): Record<string, readonly string[]> | null {
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_KEYS_ENTRIES) return null;
  const out: Record<string, readonly string[]> = {};
  for (const [id, list] of entries) {
    if (!COMMAND_ID_PATTERN.test(id) || !Array.isArray(list)) return null;
    if (!list.every((combo) => isString(combo) && combo.length <= 64)) return null;
    out[id] = list as string[];
  }
  return out;
}

function storedUpdates(value: unknown): StoredUpdate[] | null {
  if (!Array.isArray(value)) return null;
  const out: StoredUpdate[] = [];
  for (const entry of value as unknown[]) {
    const { id, update } = (entry ?? {}) as Record<string, unknown>;
    if (!isString(id) || !isString(update) || !BASE64.test(update)) return null;
    out.push({ id, update });
  }
  return out;
}

function directory(value: unknown): DirectoryEntry[] | null {
  if (!Array.isArray(value)) return null;
  const out: DirectoryEntry[] = [];
  for (const entry of value as unknown[]) {
    if (!isRecord(entry)) return null;
    const { id, title, key, folder, aliases } = entry;
    if (!isString(id) || !NOTE_ID.test(id) || !isString(title)) return null;
    if (key !== undefined && (!isString(key) || key.length > 32)) return null;
    if (folder !== undefined && !isString(folder)) return null;
    if (
      aliases !== undefined &&
      (!Array.isArray(aliases) || aliases.length > MAX_ALIASES || !aliases.every(isString))
    )
      return null;
    out.push({
      id,
      title,
      ...(key ? { key } : {}),
      ...(folder !== undefined ? { folder } : {}),
      ...(Array.isArray(aliases) && aliases.length > 0 ? { aliases } : {}),
    });
  }
  return out;
}

function baseDirectory(value: unknown): BaseDirectoryEntry[] | null {
  if (!Array.isArray(value)) return null;
  const out: BaseDirectoryEntry[] = [];
  for (const entry of value as unknown[]) {
    if (!isRecord(entry)) return null;
    const { id, title, path } = entry;
    if (!isString(id) || !NOTE_ID.test(id) || !isString(title)) return null;
    if (path !== undefined && !isString(path)) return null;
    out.push({ id, title, ...(path ? { path } : {}) });
  }
  return out;
}

/**
 * Reads a message from the app; null for anything malformed or from another
 * protocol version (the page ignores it and reports an error).
 */
export function parseToEditor(raw: string): ToEditor | null {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!isRecord(value) || value['v'] !== BRIDGE_VERSION) return null;
  // Messages about no note in particular.
  switch (value['type']) {
    case 'theme': {
      const { theme, variant } = value;
      if (!isRecord(theme) || (variant !== 'light' && variant !== 'dark')) return null;
      return { v: 1, type: 'theme', theme, variant };
    }
    case 'underTitle': {
      const description = value['description'];
      return typeof description === 'boolean' ? { v: 1, type: 'underTitle', description } : null;
    }
    case 'width': {
      const { full } = value;
      return typeof full === 'boolean' ? { v: 1, type: 'width', full } : null;
    }
    case 'fonts': {
      // The server's rules (A944): a font it would not store is refused, as Kotlin refuses it.
      const { interface: ui, note, noteSize } = value;
      if (ui === undefined || note === undefined || noteSize === undefined) return null;
      if (ui === null || note === null || noteSize === null) return null;
      if (fontSettingProblem(INTERFACE_FONT_SETTING, ui) !== null) return null;
      if (fontSettingProblem(NOTE_FONT_SETTING, note) !== null) return null;
      if (fontSettingProblem(NOTE_FONT_SIZE_SETTING, noteSize) !== null) return null;
      return {
        v: 1,
        type: 'fonts',
        interface: ui as FontChoice,
        note: note as FontChoice,
        noteSize: noteSize as number,
      };
    }
    case 'symbols': {
      // The server's rules (A743): a list it would not store is refused, as on the web.
      const symbols = readSymbolList(value['symbols']);
      return symbols ? { v: 1, type: 'symbols', symbols } : null;
    }
    case 'ime': {
      const { visible } = value;
      return typeof visible === 'boolean' ? { v: 1, type: 'ime', visible } : null;
    }
    case 'preview':
      return { v: 1, type: 'preview' };
    case 'closeLightbox':
      return { v: 1, type: 'closeLightbox' };
    case 'drawing': {
      const { action } = value;
      return action === 'done' || action === 'cancel' ? { v: 1, type: 'drawing', action } : null;
    }
    case 'directory': {
      const notes = directory(value['notes']);
      if (!notes) return null;
      if (value['bases'] === undefined) return { v: 1, type: 'directory', notes };
      const bases = baseDirectory(value['bases']);
      return bases ? { v: 1, type: 'directory', notes, bases } : null;
    }
    case 'createPeriodic': {
      const { kind, day, at, timeZone, template } = value;
      if (!isPeriodKind(kind)) return null;
      if (day !== null && (!isString(day) || !DAY_PATTERN.test(day))) return null;
      if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) return null;
      if (!isString(timeZone) || !timeZone || timeZone.length > 256) return null;
      if (!isString(template)) return null;
      const request = value['request'];
      if (request === undefined)
        return { v: 1, type: 'createPeriodic', kind, day, at, timeZone, template };
      if (!isString(request) || !REQUEST_ID.test(request)) return null;
      return { v: 1, type: 'createPeriodic', kind, day, at, timeZone, template, request };
    }
    case 'keys': {
      const bindings = bindingLists(value['bindings']);
      const app = value['app'];
      if (!bindings || !Array.isArray(app) || app.length > MAX_KEYS_ENTRIES) return null;
      if (!app.every((id) => isString(id) && COMMAND_ID_PATTERN.test(id))) return null;
      return { v: 1, type: 'keys', bindings, app: app as string[] };
    }
  }
  const noteId = value['noteId'];
  if (!isString(noteId) || !NOTE_ID.test(noteId)) return null;
  switch (value['type']) {
    case 'open': {
      const synced = storedUpdates(value['synced']);
      const pending = storedUpdates(value['pending']);
      if (!synced || !pending || typeof value['editable'] !== 'boolean') return null;
      return {
        v: 1,
        type: 'open',
        noteId,
        synced,
        pending,
        editable: value['editable'],
      };
    }
    case 'remote': {
      const update = value['update'];
      if (!isString(update) || !BASE64.test(update)) return null;
      return { v: 1, type: 'remote', noteId, update };
    }
    case 'flush':
      return { v: 1, type: 'flush', noteId };
    case 'close':
      return { v: 1, type: 'close', noteId };
    case 'dismiss':
      return { v: 1, type: 'dismiss', noteId };
    case 'focus':
      return { v: 1, type: 'focus', noteId };
    case 'focusTitle':
      return { v: 1, type: 'focusTitle', noteId };
    case 'compact': {
      const updates = storedUpdates(value['updates']);
      return updates ? { v: 1, type: 'compact', noteId, updates } : null;
    }
    case 'format': {
      const command = value['command'];
      const href = value['href'];
      if (!FORMAT_COMMANDS.includes(command as FormatCommand)) return null;
      if (command === 'link') {
        return isString(href) ? { v: 1, type: 'format', noteId, command, href } : null;
      }
      return href === undefined
        ? { v: 1, type: 'format', noteId, command: command as FormatCommand }
        : null;
    }
    case 'insertImages': {
      const paths = value['paths'];
      if (!Array.isArray(paths) || paths.length === 0) return null;
      if (!paths.every((path) => isString(path) && ATTACHMENT_PATH.test(path))) return null;
      return { v: 1, type: 'insertImages', noteId, paths: paths as string[] };
    }
    case 'copyConflicts': {
      const base = storedUpdates(value['base']);
      const edits = storedUpdates(value['edits']);
      if (!base || !edits || edits.length === 0) return null;
      const raw = value['into'];
      if (raw === undefined) return { v: 1, type: 'copyConflicts', noteId, base, edits };
      if (!isRecord(raw)) return null;
      const target = raw['noteId'];
      const updates = storedUpdates(raw['updates']);
      if (!isString(target) || !NOTE_ID.test(target) || !updates) return null;
      return {
        v: 1,
        type: 'copyConflicts',
        noteId,
        base,
        edits,
        into: { noteId: target, updates },
      };
    }
    case 'attachmentStored': {
      const { path, ok } = value;
      if (!isString(path) || !ATTACHMENT_PATH.test(path) || typeof ok !== 'boolean') return null;
      return { v: 1, type: 'attachmentStored', noteId, path, ok };
    }
    case 'create':
      return { v: 1, type: 'create', noteId };
    case 'periodicNav':
      return { v: 1, type: 'periodicNav', noteId };
    case 'setTag': {
      const { tag, on } = value;
      if (!isString(tag) || !tag.trim() || tag.length > MAX_TAG_CHARS) return null;
      if (typeof on !== 'boolean') return null;
      return { v: 1, type: 'setTag', noteId, tag, on };
    }
    case 'setDescription': {
      const { text } = value;
      if (!isString(text) || text.length > MAX_DESCRIPTION_CHARS) return null;
      return { v: 1, type: 'setDescription', noteId, text };
    }
    case 'setAiDescription': {
      const { value: setting } = value;
      if (setting !== 'inherit' && setting !== 'on' && setting !== 'off') return null;
      return { v: 1, type: 'setAiDescription', noteId, value: setting };
    }
    case 'answerDescription': {
      const { answer } = value;
      if (answer !== 'keep' && answer !== 'update') return null;
      return { v: 1, type: 'answerDescription', noteId, answer };
    }
    case 'setProperty': {
      const { name, propertyType, input, items } = value;
      if (!isPropertyName(name) || !isPropertyType(propertyType)) return null;
      if (!isString(input) || input.length > PROPERTY_LIMITS.value) return null;
      if (!Array.isArray(items) || items.length > PROPERTY_LIMITS.count) return null;
      if (!items.every((item) => isString(item) && item.length <= PROPERTY_LIMITS.value)) {
        return null;
      }
      return {
        v: 1,
        type: 'setProperty',
        noteId,
        name,
        propertyType,
        input,
        items: items as string[],
      };
    }
    case 'renameProperty': {
      const { from, to } = value;
      if (!isPropertyName(from) || !isPropertyName(to)) return null;
      return { v: 1, type: 'renameProperty', noteId, from, to };
    }
    case 'retypeProperty': {
      const { name, propertyType } = value;
      if (!isPropertyName(name) || !isPropertyType(propertyType)) return null;
      return { v: 1, type: 'retypeProperty', noteId, name, propertyType };
    }
    case 'removeProperty': {
      const { name } = value;
      if (!isPropertyName(name)) return null;
      return { v: 1, type: 'removeProperty', noteId, name };
    }
    case 'copy': {
      const { format, scope } = value;
      if (!COPY_FORMATS.includes(format as CopyFormat)) return null;
      if (!COPY_SCOPES.includes(scope as CopyScope)) return null;
      return {
        v: 1,
        type: 'copy',
        noteId,
        format: format as CopyFormat,
        scope: scope as CopyScope,
      };
    }
    case 'insertPlain': {
      const { text } = value;
      if (!isString(text) || !text || text.length > MAX_PLAIN_CHARS) return null;
      return { v: 1, type: 'insertPlain', noteId, text };
    }
    case 'source': {
      const { on } = value;
      return typeof on === 'boolean' ? { v: 1, type: 'source', noteId, on } : null;
    }
    case 'captureSelection':
      return { v: 1, type: 'captureSelection', noteId };
    case 'undoDelete':
      return { v: 1, type: 'undoDelete', noteId };
    case 'find': {
      const { query, matchCase, wholeWord, regex } = value;
      if (!isString(query) || query.length > MAX_FIND_QUERY) return null;
      if (typeof matchCase !== 'boolean' || typeof wholeWord !== 'boolean') return null;
      if (typeof regex !== 'boolean') return null;
      return { v: 1, type: 'find', noteId, query, matchCase, wholeWord, regex };
    }
    case 'findStep': {
      const { forward } = value;
      return typeof forward === 'boolean' ? { v: 1, type: 'findStep', noteId, forward } : null;
    }
    case 'findReplace': {
      const { replacement, all } = value;
      // A replacement has the query's limit.
      if (!isString(replacement) || replacement.length > MAX_FIND_QUERY) return null;
      if (typeof all !== 'boolean') return null;
      return { v: 1, type: 'findReplace', noteId, replacement, all };
    }
    case 'findClose':
      return { v: 1, type: 'findClose', noteId };
    case 'blocks': {
      const { purpose, query } = value;
      if (!BLOCK_PURPOSES.includes(purpose as BlockPurpose)) return null;
      if (!isString(query) || query.length > MAX_BLOCK_QUERY) return null;
      return { v: 1, type: 'blocks', noteId, purpose: purpose as BlockPurpose, query };
    }
    case 'insert':
    case 'turnInto': {
      const { item } = value;
      if (!isString(item) || !BLOCK_ID.test(item)) return null;
      return value['type'] === 'insert'
        ? { v: 1, type: 'insert', noteId, item }
        : { v: 1, type: 'turnInto', noteId, item };
    }
    case 'block': {
      const { action } = value;
      if (!BLOCK_ACTIONS.includes(action as BlockAction)) return null;
      return { v: 1, type: 'block', noteId, action: action as BlockAction };
    }
    case 'pluginAction': {
      const { plugin, action } = value;
      if (!isString(plugin) || !PLUGIN_ID.test(plugin)) return null;
      if (!isString(action) || !ACTION_ID.test(action)) return null;
      return { v: 1, type: 'pluginAction', noteId, plugin, action };
    }
    case 'folds': {
      const folds = foldsOf(value['folds']);
      return folds ? { v: 1, type: 'folds', noteId, folds } : null;
    }
    case 'fileStored': {
      const { path, ok } = value;
      if (!isString(path) || !FILE_PATH.test(path) || typeof ok !== 'boolean') return null;
      return { v: 1, type: 'fileStored', noteId, path, ok };
    }
    case 'insertFiles': {
      const files = fileEntries(value['files']);
      return files ? { v: 1, type: 'insertFiles', noteId, files } : null;
    }
    case 'drawingScene': {
      const { path, data } = value;
      if (!isString(path) || !SCENE_PATH.test(path)) return null;
      if (data !== null && !isString(data)) return null;
      return { v: 1, type: 'drawingScene', noteId, path, data };
    }
    case 'fileInfo': {
      const { path, info } = value;
      if (!isString(path) || !FILE_PATH.test(path)) return null;
      if (info === null) return { v: 1, type: 'fileInfo', noteId, path, info: null };
      if (!isRecord(info)) return null;
      const { size, type } = info;
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) return null;
      if (!isString(type) || !MEDIA_TYPE.test(type)) return null;
      return { v: 1, type: 'fileInfo', noteId, path, info: { size, type } };
    }
    case 'webPictures': {
      const { mode } = value;
      if (!WEB_PICTURE_MODES.includes(mode as WebPictureMode)) return null;
      return { v: 1, type: 'webPictures', noteId, mode: mode as WebPictureMode };
    }
    case 'noteContent': {
      const state = value['state'];
      const updates = storedUpdates(value['updates']);
      if (!CONTENT_STATES.includes(state as ContentState) || !updates) return null;
      if (state !== 'ok' && updates.length > 0) return null;
      return { v: 1, type: 'noteContent', noteId, state: state as ContentState, updates };
    }
    case 'noteChanged':
      return { v: 1, type: 'noteChanged', noteId };
    case 'baseEmbed': {
      const { request, embed } = value;
      if (typeof request !== 'number' || !Number.isSafeInteger(request) || request < 0) return null;
      if (!isRecord(embed) || !BASE_EMBED_KINDS.has(String(embed['kind']))) return null;
      return { v: 1, type: 'baseEmbed', noteId, request, embed };
    }
    case 'basesChanged':
      return { v: 1, type: 'basesChanged', noteId };
    case 'baseLayoutFailed': {
      const { id, why } = value;
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) return null;
      if (!isString(why) || why.length > MAX_HEADING_CHARS) return null;
      return { v: 1, type: 'baseLayoutFailed', noteId, id, why };
    }
    case 'showHeading': {
      const heading = value['heading'];
      if (!isString(heading) || !heading.trim() || heading.length > MAX_HEADING_CHARS) return null;
      return { v: 1, type: 'showHeading', noteId, heading };
    }
    case 'showFootnote': {
      const index = value['index'];
      if (typeof index !== 'number' || !Number.isInteger(index)) return null;
      if (index < 0 || index >= MAX_REPORTED_FOOTNOTES) return null;
      return { v: 1, type: 'showFootnote', noteId, index };
    }
    case 'symbol': {
      const index = value['index'];
      if (typeof index !== 'number' || !Number.isInteger(index)) return null;
      if (index < 0 || index >= MAX_SYMBOLS) return null;
      return { v: 1, type: 'symbol', noteId, index };
    }
    default:
      // Comment threads (T48): read by their own module.
      if (COMMENT_TO_EDITOR_TYPES.has(String(value['type']))) {
        return parseCommentMessage(value, noteId);
      }
      // Templates and Note Composer (PEN-363, PEN-373).
      return COMPOSER_TO_EDITOR_TYPES.has(String(value['type']))
        ? parseComposerMessage(value, noteId)
        : null;
  }
}
