/**
 * Shared regular expressions, limits, and wire-value enumerations for all Android WebView bridge
 * protocols (editor, parity, comments, composer, drawing, graph, plugin) (PEN-414 / T12).
 *
 * Both the TypeScript runtime codec (`codec.ts`) and the Kotlin code generator
 * (`test/bridge-kotlin.test.ts`) read from this single module.
 */
import { MAX_ALIASES } from '@penmoss/core/aliases';
import { MAX_FIND_QUERY } from '@penmoss/core/find';
import { MAX_SYMBOLS } from '@penmoss/core/line-symbols';
import { MAX_COMMENT_CHARS } from '@penmoss/model/comments';
import { GRAPH_COLOURS, MAX_COLOUR_GROUPS } from '@penmoss/ui/graph/model';

export const BRIDGE_VERSION = 1;
export const GRAPH_VERSION = 1;
export const PLUGIN_VERSION = 1;

export const BRIDGE_PATTERNS = {
  BASE64: '^[A-Za-z0-9+/]*={0,2}$',
  NOTE_ID: '^[A-Za-z0-9_-]{1,80}$',
  COMMAND_ID: '^[A-Za-z][A-Za-z0-9-]*(\\.[A-Za-z0-9-]+)*$',
  CLICK_ID: '^[a-z][a-z0-9-]*(\\.[a-z0-9-]+){1,4}$',
  REQUEST_ID: '^[A-Za-z0-9_-]{1,64}$',
  DAY_PATTERN: '^\\d{4}-\\d{2}-\\d{2}$',
  PERIOD_PATTERN: '^(\\d{4}-\\d{2}-\\d{2}|\\d{4}-W\\d{2})$',
  ATTACHMENT_PATH: '^attachments/([0-9a-f]{64})\\.(png|jpg|gif|webp|avif)$',
  FILE_PATH: '^attachments/([0-9a-f]{64})\\.([a-z0-9]{1,10})$',
  SCENE_PATH: '^attachments/[0-9a-f]{64}\\.[a-z0-9]{1,10}$',
  BLOCK_ID: '^[A-Za-z0-9-]{1,40}$',
  PLUGIN_ID: '^[a-z0-9][a-z0-9.-]{0,99}$',
  ACTION_ID: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
  MEDIA_TYPE: '^[a-z]+/[a-z0-9.+-]{1,80}$',
  COMMENT_ID: '^[0-9A-Za-z_-]{1,40}$',
  WRITER_ID: '^[A-Za-z0-9_-]{1,80}$',
  SESSION_KEY: '^[0-9a-f]{24}$',
  FRAME_ID: '^[A-Za-z0-9_-]{16,64}$',
  KIND: '^[a-z0-9][a-z0-9.-]{0,99}/[a-z0-9][a-z0-9-]{0,63}$',
  PANEL_ID: '^[a-z0-9][a-z0-9-]{0,63}$',
  VIEW: '^[a-z][a-z0-9-]{0,19}$',
  LAYOUT: '^[a-z][a-z0-9-]{0,39}$',
  DATA_METHOD: '^(bases\\.query|notes\\.search|notes\\.read|tags\\.list)$',
  HOST: '^(\\*\\.)?([a-z0-9-]+\\.)+[a-z]{2,63}(:\\d{1,5})?$|^localhost(:\\d{1,5})?$',
  SETTING_ID: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
} as const;

export type PatternName = keyof typeof BRIDGE_PATTERNS;

export const REGEX: Readonly<Record<PatternName, RegExp>> = Object.fromEntries(
  Object.entries(BRIDGE_PATTERNS).map(([k, v]) => [k, new RegExp(v)]),
) as Record<PatternName, RegExp>;

export const BRIDGE_LIMITS = {
  MAX_TAG_CHARS: 1000,
  MAX_HEADING_CHARS: 300,
  MAX_REPORTED_LINKS: 1000,
  MAX_TITLE_LINKS: 200,
  MAX_TITLE_LINK_CHARS: 300,
  MAX_REPORTED_FOOTNOTES: 1000,
  MAX_FOOTNOTE_TEXT: 500,
  MAX_FOOTNOTE_LABEL: 999,
  MAX_CONTENT_CHARS: 4 * 1024 * 1024,
  MAX_DESCRIPTION_CHARS: 600,
  MAX_BASE_TARGET_CHARS: 1000,
  MAX_BASE_YAML_CHARS: 100_000,
  MAX_ACTION_TITLE: 200,
  MAX_KEYS_ENTRIES: 1000,
  MAX_KEY_COMBO: 64,
  MAX_ALIASES,
  MAX_SYMBOLS,
  MAX_BLOCK_QUERY: 100,
  MAX_PLAIN_CHARS: 1_000_000,
  MAX_FIND_QUERY,
  MAX_FIND_MATCHES: 1000,
  MAX_FOLDS: 200,
  MAX_FOLD_KEY: 2000,
  MAX_FILE_NAME: 255,
  MAX_INSERT_FILES: 20,
  MAX_BLOCK_LABEL: 40,
  MAX_DRAWING_TITLE: 100,
  MAX_COMMENT_CHARS,
  MAX_TARGET_LABEL: 300,
  MAX_SESSIONS: 500,
  MAX_PLACE: 300,
  MAX_TEMPLATE_CHARS: 200_000,
  MAX_QUESTIONS: 20,
  MAX_COMPOSER_TEXT: 2_000,
  MAX_COMPOSER_TITLE: 500,
  MAX_COMPOSER_LISTED: 500,
  MAX_GRAPH_NOTES: 20_000,
  MAX_GRAPH_NOTE_LINKS: 1000,
  MAX_GRAPH_TEXT: 1000,
  MAX_GRAPH_NOTE_EXTRAS: 1000,
  GRAPH_COLOURS,
  MAX_COLOUR_GROUPS,
  MAX_GRANT_CHARS: 8000,
  MAX_FILES: 2000,
  MAX_BUNDLE_CHARS: 28 * 1024 * 1024,
} as const;

export const USAGE_NAMES = ['open', 'typing', 'blocks', 'cursor', 'select'] as const;
export const AI_SETTINGS = ['inherit', 'on', 'off'] as const;
export const BASE_EMBED_KINDS = ['missing', 'invalid', 'no-view', 'ok'] as const;
export const THEME_VARIANTS = ['light', 'dark'] as const;
export const DESCRIPTION_ANSWERS = ['keep', 'update'] as const;
export const DESCRIPTION_AUTHORS = ['ai', 'hand'] as const;
export const CLICK_STATES = ['on', 'off'] as const;

export const WIRE_ENUMS = {
  FormatCommand: [
    'bold',
    'italic',
    'strike',
    'code',
    'highlight',
    'paragraph',
    'heading1',
    'heading2',
    'heading3',
    'bulletList',
    'orderedList',
    'taskList',
    'blockquote',
    'codeBlock',
    'indent',
    'outdent',
    'undo',
    'redo',
    'link',
    'heading4',
    'heading5',
    'heading6',
    'nextCell',
    'previousCell',
    'addRow',
    'addColumn',
    'foldAll',
    'unfoldAll',
    'hiddenComment',
  ],
  PeriodKind: ['daily', 'weekly'],
  ContentState: ['ok', 'missing', 'tooLarge'],
  CopyFailure: ['incomplete', 'unreadable', 'empty'],
  CopyFormat: ['markdown', 'rich'],
  CopyScope: ['note', 'selection'],
  ClipFormat: ['markdown', 'rich', 'text'],
  FindPattern: ['empty', 'invalid', 'pattern'],
  BlockAction: ['moveUp', 'moveDown', 'duplicate', 'delete'],
  BlockPurpose: ['insert', 'turnInto'],
  FileAction: ['open', 'save'],
  WebPictureMode: ['on', 'wait', 'off'],
  DraftSource: ['selection', 'caret', 'note'],
  ThreadStatus: ['open', 'resolved'],
  DeliveryState: ['waiting', 'sent', 'seen', 'replied', 'failed'],
  DeliveryFailure: ['gone', 'scope', 'revoked'],
  DrawingAction: ['done', 'cancel'],
  LeaveBehind: ['link', 'embed', 'nothing'],
} as const;

export type WireEnumName = keyof typeof WIRE_ENUMS;
