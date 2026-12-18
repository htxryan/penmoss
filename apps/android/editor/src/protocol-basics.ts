/** The bridge's shared shapes and limits: periods, stored updates, format commands, files and blocks (protocol.ts). */

export const BRIDGE_VERSION = 1;

/** Daily and weekly notes (T40 P5): the period kinds, as `@penmoss/core` names them. */
export const PERIOD_KINDS = ['daily', 'weekly'] as const;

export type PeriodKind = (typeof PERIOD_KINDS)[number];

export const isPeriodKind = (value: unknown): value is PeriodKind =>
  PERIOD_KINDS.includes(value as PeriodKind);

/** A calendar date (`2026-10-21`), as the page's day cells and labels use it. */
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** One stored update for a note, by the app's own id for it (a Room row). */
export interface StoredUpdate {
  readonly id: string;
  readonly update: string;
}

/**
 * What the native formatting bar can ask for (T33, A301): the editor
 * commands of `@penmoss/editor/commands` and indenting list items. `link`
 * carries the address (empty: remove the link).
 */
export const FORMAT_COMMANDS = [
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
  // T40 P8 (ED4, ED6): the rest of the text styles, and the table buttons.
  'heading4',
  'heading5',
  'heading6',
  'nextCell',
  'previousCell',
  'addRow',
  'addColumn',
  // PEN-361: the note's ⋮ menu's Fold All and Unfold All.
  'foldAll',
  'unfoldAll',
  // PEN-366: the selection menu's Hidden Comment.
  'hiddenComment',
] as const;

export type FormatCommand = (typeof FORMAT_COMMANDS)[number];

/** A note the page made for the app to store and upload (a wikilink's new note, a conflict copy). */
export interface NewNote {
  readonly id: string;
  readonly title: string;
  /** The whole note as one Yjs update. */
  readonly update: string;
}

/** One entry of the note registry, for wikilink titles and `[[` completion (T33, A303). */
export interface DirectoryEntry {
  readonly id: string;
  readonly title: string;
  /** Sequential key (e.g. `PEN-342`), when the note has one. */
  readonly key?: string;
  /** The name of the folder it is filed in, shown beside it in completion. */
  readonly folder?: string;
  /** Its other names, its `aliases` property, offered by `[[` completion (PEN-365). */
  readonly aliases?: readonly string[];
}

/** A base for `![[` (PEN-375 B7): its title and the folders it is filed in, top first. */
export interface BaseDirectoryEntry {
  readonly id: string;
  readonly title: string;
  /** Its folders' names joined with `/`, as a base's embed target names them; absent at the top. */
  readonly path?: string;
}

/** Copy as Markdown or as rich text (T15; T40 P8, ED9). */
export const COPY_FORMATS = ['markdown', 'rich'] as const;
export type CopyFormat = (typeof COPY_FORMATS)[number];

/** What a copy takes: the whole note (the ⋮ menu) or the selection (the selection's menu). */
export const COPY_SCOPES = ['note', 'selection'] as const;
export type CopyScope = (typeof COPY_SCOPES)[number];

/** The Block menu's actions (T40 P8, ED5): the shared editor commands of the same names. */
export const BLOCK_ACTIONS = ['moveUp', 'moveDown', 'duplicate', 'delete'] as const;
export type BlockAction = (typeof BLOCK_ACTIONS)[number];

/** What the app asks the block catalogue for: the + sheet's inserts, or Turn into's kinds. */
export const BLOCK_PURPOSES = ['insert', 'turnInto'] as const;
export type BlockPurpose = (typeof BLOCK_PURPOSES)[number];

/** A block catalogue id (the slash menu's, `@penmoss/editor`'s BLOCK_ITEMS). */
export const BLOCK_ID = /^[A-Za-z0-9-]{1,40}$/;

/** The longest search the + sheet sends. */
export const MAX_BLOCK_QUERY = 100;

/** The most text a paste as plain text carries (a clipboard can hold more; the rest is not pasted). */
export const MAX_PLAIN_CHARS = 1_000_000;

/** Toggles remembered per note (T40 P8, ED8), as the web keeps them (`MAX_FOLDS_PER_NOTE`). */
export const MAX_FOLDS = 200;

/** The longest toggle key kept (`type|title|index`, `calloutKey`). */
export const MAX_FOLD_KEY = 2000;

/**
 * A file the note names (T40 P8, ED12): `attachments/<sha256>.<ext>`, any
 * extension core's `filePath` writes, pictures and PDFs included.
 */
export const FILE_PATH = /^attachments\/[0-9a-f]{64}\.[a-z0-9]{1,10}$/;
/** A drawing's scene file (PEN-28): `attachments/<sha256>.excalidraw`. */
export const SCENE_PATH = /^attachments\/[0-9a-f]{64}\.[a-z0-9]{1,10}$/;

/** The longest file name carried (a chip's name; most file systems stop at 255). */
export const MAX_FILE_NAME = 255;

/** Files the document picker inserts at once (as the photo picker's 10, with room). */
export const MAX_INSERT_FILES = 20;

/** What a chip's buttons ask of the app: open the file, or save a copy (ED12). */
export type FileAction = 'open' | 'save';

/**
 * How pictures from web addresses show (T40 P8, ED13): through the app, held
 * for a tap (Wi-Fi only, on mobile data), or not at all.
 */
export const WEB_PICTURE_MODES = ['on', 'wait', 'off'] as const;
export type WebPictureMode = (typeof WEB_PICTURE_MODES)[number];

/** A stored file's type, as the app reports it: `application/pdf`, `image/png`. */
export const MEDIA_TYPE = /^[a-z]+\/[a-z0-9.+-]{1,80}$/;

/** A file the app stored, to insert: its path and the name its chip shows. */
export interface FileEntry {
  readonly path: string;
  readonly name: string;
}

/** One entry of the + sheet or Turn into (T40 P8, ED4): as the slash menu shows it. */
export interface BlockEntry {
  readonly id: string;
  readonly label: string;
  /** The slash menu's glyph (`H1`, `•`, `{}`). */
  readonly icon: string;
  /** The markdown shortcut for the same block, when there is one. */
  readonly hint?: string;
  /** For Turn into: the selection's block is already this kind. */
  readonly active?: boolean;
}

/** Counts of some text (T41, A505): as the web's status bar counts them. */
export interface TextCounts {
  readonly words: number;
  readonly characters: number;
}
