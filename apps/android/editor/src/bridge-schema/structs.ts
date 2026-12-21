/**
 * Shared record/struct definitions referenced by editor, parity, comment, and composer bridge
 * messages (PEN-414 / T12).
 */
import { PROPERTY_LIMITS } from '@penmoss/core/properties';
import { BRIDGE_LIMITS } from './patterns';
import { f, type StructSpec } from './schema';

export const EDITOR_STRUCTS: Readonly<Record<string, StructSpec>> = {
  DirectoryEntry: {
    name: 'DirectoryEntry',
    family: 'core',
    fields: [
      { name: 'id', type: f.str({ pattern: 'NOTE_ID' }) },
      { name: 'title', type: f.str() },
      { name: 'folder', type: f.str(), presence: 'optional', ktDefault: 'null' },
      {
        name: 'key',
        type: f.str({ maxLen: 32 }),
        presence: 'optional',
        ktDefault: 'null',
        tsOmitEmpty: true,
      },
      {
        name: 'aliases',
        type: f.list(f.str(), { maxLen: BRIDGE_LIMITS.MAX_ALIASES }),
        presence: 'optional',
        ktDefault: 'emptyList()',
        tsOmitEmpty: true,
      },
    ],
  },
  BaseDirectoryEntry: {
    name: 'BaseDirectoryEntry',
    family: 'core',
    fields: [
      { name: 'id', type: f.str({ pattern: 'NOTE_ID' }) },
      { name: 'title', type: f.str() },
      { name: 'path', type: f.str(), presence: 'optional', ktDefault: 'null', tsOmitEmpty: true },
    ],
  },
  PageNote: {
    name: 'PageNote',
    family: 'core',
    fields: [
      { name: 'id', type: f.str({ pattern: 'NOTE_ID' }) },
      { name: 'title', type: f.str() },
      { name: 'update', type: f.str({ pattern: 'BASE64' }) },
    ],
  },
  CopyInto: {
    name: 'CopyInto',
    family: 'core',
    fields: [
      { name: 'noteId', type: f.str({ pattern: 'NOTE_ID' }) },
      { name: 'updates', type: f.storedUpdates() },
    ],
  },
  Compacted: {
    name: 'Compacted',
    family: 'core',
    fields: [
      { name: 'replaces', type: f.list(f.longStr()) },
      { name: 'update', type: f.str({ pattern: 'BASE64' }) },
    ],
  },
  InfoField: {
    name: 'InfoField',
    family: 'core',
    fields: [
      { name: 'key', type: f.str() },
      { name: 'value', type: f.str() },
    ],
  },
  InfoFootnote: {
    name: 'InfoFootnote',
    family: 'core',
    fields: [
      { name: 'number', type: f.int({ min: 1 }), presence: 'nullable' },
      {
        name: 'label',
        type: f.str({ minLen: 1, maxLen: BRIDGE_LIMITS.MAX_FOOTNOTE_LABEL }),
        presence: 'nullable',
      },
      {
        name: 'text',
        type: f.str({ maxLen: BRIDGE_LIMITS.MAX_FOOTNOTE_TEXT }),
        presence: 'nullable',
      },
    ],
  },
  InfoProperty: {
    name: 'InfoProperty',
    family: 'core',
    fields: [
      { name: 'name', type: f.str({ propertyName: true }) },
      { name: 'propertyType', ktName: 'type', type: f.str({ propertyType: 'all' }) },
      { name: 'text', type: f.str() },
      { name: 'items', type: f.list(f.str()), ktDefault: 'emptyList()' },
      {
        name: 'lossy',
        type: f.list(f.str(), { filterPropertyTypes: true }),
        ktDefault: 'emptyList()',
      },
    ],
  },
  PluginActionOffer: {
    name: 'PluginActionOffer',
    family: 'core',
    fields: [
      { name: 'plugin', type: f.str({ pattern: 'PLUGIN_ID' }) },
      { name: 'id', type: f.str({ pattern: 'ACTION_ID' }) },
      { name: 'title', type: f.str({ nonBlank: true, maxLen: BRIDGE_LIMITS.MAX_ACTION_TITLE }) },
    ],
  },
  LayoutBox: {
    name: 'LayoutBox',
    family: 'core',
    fields: [
      { name: 'x', type: f.int({ min: -1_000_000, max: 1_000_000 }) },
      { name: 'y', type: f.int({ min: -1_000_000, max: 1_000_000 }) },
      { name: 'width', type: f.int({ min: 0, max: 1_000_000 }) },
      { name: 'height', type: f.int({ min: 0, max: 1_000_000 }) },
    ],
  },
  NavTarget: {
    name: 'NavTarget',
    ktParent: 'FromEditor',
    family: 'core',
    fields: [
      { name: 'date', type: f.str({ pattern: 'DAY_PATTERN' }) },
      { name: 'label', type: f.str({ minLen: 1 }) },
      { name: 'full', type: f.str({ minLen: 1 }) },
      { name: 'period', type: f.str({ pattern: 'PERIOD_PATTERN' }) },
    ],
  },
  PeriodicNavData: {
    name: 'PeriodicNavData',
    ktParent: 'FromEditor',
    family: 'core',
    fields: [
      { name: 'kind', type: f.enum('PeriodKind') },
      { name: 'period', type: f.str({ pattern: 'PERIOD_PATTERN' }) },
      { name: 'label', type: f.str({ minLen: 1 }) },
      { name: 'prev', type: f.ref('NavTarget') },
      { name: 'next', type: f.ref('NavTarget') },
      { name: 'week', type: f.ref('NavTarget'), presence: 'nullableOrAbsent' },
      {
        name: 'days',
        type: f.list(f.ref('NavTarget'), { minLen: 1 }),
        presence: 'nullableOrAbsent',
      },
    ],
  },
  BlockEntry: {
    name: 'BlockEntry',
    family: 'parity',
    fields: [
      { name: 'id', type: f.str({ pattern: 'BLOCK_ID' }) },
      { name: 'label', type: f.str({ minLen: 1 }) },
      { name: 'icon', type: f.str() },
      { name: 'hint', type: f.str(), presence: 'optional', ktDefault: 'null' },
      { name: 'active', type: f.bool(), presence: 'optional', ktDefault: 'null' },
    ],
  },
  TextCounts: {
    name: 'TextCounts',
    family: 'parity',
    fields: [
      { name: 'words', type: f.int({ min: 0 }) },
      { name: 'characters', type: f.int({ min: 0 }) },
    ],
  },
  NoteFieldValue: {
    name: 'NoteFieldValue',
    family: 'parity',
    fields: [
      { name: 'title', type: f.str() },
      { name: 'text', type: f.str() },
    ],
  },
  FileRef: {
    name: 'FileRef',
    family: 'parity',
    fields: [
      { name: 'path', type: f.str({ pattern: 'FILE_PATH' }) },
      { name: 'name', type: f.str({ maxLen: BRIDGE_LIMITS.MAX_FILE_NAME }) },
    ],
  },
  StoredFile: {
    name: 'StoredFile',
    family: 'parity',
    fields: [
      { name: 'size', type: f.long(0) },
      { name: 'type', type: f.str({ pattern: 'MEDIA_TYPE' }) },
    ],
  },
  SessionSeen: {
    name: 'SessionSeen',
    family: 'comment',
    fields: [
      { name: 'key', type: f.str({ pattern: 'SESSION_KEY' }) },
      { name: 'lastSeen', type: f.long(0) },
    ],
  },
  CommentTarget: {
    name: 'CommentTarget',
    ktImport: 'app.penmoss.engine.api.CommentTarget',
    structKind: 'external',
    family: 'comment',
    fields: [
      { name: 'writer', type: f.str({ pattern: 'WRITER_ID' }) },
      { name: 'session', type: f.str({ pattern: 'SESSION_KEY' }) },
      { name: 'label', type: f.str({ nonBlank: true, maxLen: BRIDGE_LIMITS.MAX_TARGET_LABEL }) },
    ],
  },
  CommentAuthor: {
    name: 'CommentAuthor',
    structKind: 'commentAuthor',
    family: 'comment',
    fields: [
      { name: 'kind', type: f.str({ oneOf: ['agent', 'device'] }) },
      { name: 'label', type: f.str() },
    ],
  },
  CommentEntry: {
    name: 'CommentEntry',
    family: 'comment',
    fields: [
      { name: 'id', type: f.str({ pattern: 'COMMENT_ID' }) },
      { name: 'author', type: f.ref('CommentAuthor') },
      { name: 'body', type: f.str() },
      { name: 'at', type: f.long() },
      { name: 'edited', type: f.long(), presence: 'optional', ktDefault: 'null' },
      { name: 'removed', type: f.bool(true), presence: 'optional', ktDefault: 'false' },
    ],
  },
  CommentDelivery: {
    name: 'CommentDelivery',
    family: 'comment',
    invariant: 'commentDeliveryReasonOnlyFailed',
    fields: [
      { name: 'state', type: f.enum('DeliveryState') },
      { name: 'at', type: f.long() },
      { name: 'reason', type: f.enum('DeliveryFailure'), presence: 'optional', ktDefault: 'null' },
    ],
  },
  CommentThread: {
    name: 'CommentThread',
    structKind: 'commentThread',
    family: 'comment',
    fields: [
      { name: 'id', type: f.str({ pattern: 'COMMENT_ID' }) },
      { name: 'status', type: f.enum('ThreadStatus') },
      { name: 'quote', type: f.str() },
      { name: 'orphaned', type: f.bool() },
      { name: 'kind', type: f.str({ oneOf: ['range', 'point', 'note'] }) },
      {
        name: 'place',
        type: f.str({ maxLen: BRIDGE_LIMITS.MAX_PLACE }),
        presence: 'optional',
        ktDefault: 'null',
      },
      { name: 'created', type: f.long() },
      { name: 'author', type: f.ref('CommentAuthor') },
      { name: 'comments', type: f.list(f.ref('CommentEntry')) },
      { name: 'target', type: f.ref('CommentTarget'), presence: 'optional', ktDefault: 'null' },
      { name: 'delivery', type: f.ref('CommentDelivery'), presence: 'optional', ktDefault: 'null' },
      { name: 'resolvedAt', type: f.long(), presence: 'optional', ktDefault: 'null' },
      { name: 'resolvedBy', type: f.ref('CommentAuthor'), presence: 'optional', ktDefault: 'null' },
    ],
  },
  TemplateQuestion: {
    name: 'TemplateQuestion',
    family: 'composer',
    fields: [
      { name: 'name', type: f.str({ minLen: 1, maxLen: BRIDGE_LIMITS.MAX_COMPOSER_TEXT }) },
      { name: 'label', type: f.str({ maxLen: BRIDGE_LIMITS.MAX_COMPOSER_TEXT }) },
      { name: 'value', type: f.str({ maxLen: BRIDGE_LIMITS.MAX_COMPOSER_TEXT * 10 }) },
    ],
  },
  OutgoingLink: {
    name: 'OutgoingLink',
    family: 'composer',
    fields: [
      { name: 'noteId', type: f.str({ pattern: 'NOTE_ID' }), presence: 'nullable' },
      { name: 'title', type: f.str({ maxLen: BRIDGE_LIMITS.MAX_COMPOSER_TITLE }) },
    ],
  },
  OutgoingMention: {
    name: 'OutgoingMention',
    family: 'composer',
    fields: [
      { name: 'id', type: f.str({ pattern: 'NOTE_ID' }) },
      { name: 'title', type: f.str({ maxLen: BRIDGE_LIMITS.MAX_COMPOSER_TITLE }) },
      { name: 'count', type: f.int({ min: 1 }) },
    ],
  },
};

export const PROPERTY_SET_MAX_COUNT = PROPERTY_LIMITS.count;
export const PROPERTY_SET_MAX_VALUE = PROPERTY_LIMITS.value;
