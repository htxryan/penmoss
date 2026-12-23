/** The messages the app sends this page (protocol.ts). */

import { type LineSymbol } from '@penmoss/core/line-symbols';
import { type FontChoice } from '@penmoss/core/fonts';
import { type CommentToEditor } from './comments-protocol';
import { type ComposerToEditor } from './composer-protocol';
import {
  type BlockAction,
  type BlockPurpose,
  type CopyFormat,
  type CopyScope,
  type BaseDirectoryEntry,
  type DirectoryEntry,
  type FileEntry,
  type FormatCommand,
  type PeriodKind,
  type StoredUpdate,
  type WebPictureMode,
} from './protocol-basics';
import { type ContentState, type CopyInto } from './from-editor';
import { type PROPERTY_TYPES } from '@penmoss/core/properties';

/** A type the Metadata sheet sets (PEN-208): core's, Other never. */
type PropertySetType = (typeof PROPERTY_TYPES)[number];

/** Messages from the app to the editor. */
export type ToEditor =
  | {
      readonly v: 1;
      readonly type: 'open';
      readonly noteId: string;
      /** Updates the server already has, oldest first. */
      readonly synced: readonly StoredUpdate[];
      /** Edits this device made that the server has not confirmed yet, oldest first. */
      readonly pending: readonly StoredUpdate[];
      readonly editable: boolean;
    }
  | { readonly v: 1; readonly type: 'remote'; readonly noteId: string; readonly update: string }
  /** Send the edits waiting for the batch timer now (the app is going to the background). */
  | { readonly v: 1; readonly type: 'flush'; readonly noteId: string }
  /** Close the note; the page sends its last edits, then `closed`. */
  | { readonly v: 1; readonly type: 'close'; readonly noteId: string }
  /** Merge these stored edits into one (A289); the page answers `compacted`. */
  | {
      readonly v: 1;
      readonly type: 'compact';
      readonly noteId: string;
      readonly updates: readonly StoredUpdate[];
    }
  /** A button of the formatting bar (A301); `href` with `link` only. */
  | {
      readonly v: 1;
      readonly type: 'format';
      readonly noteId: string;
      readonly command: FormatCommand;
      readonly href?: string;
    }
  /** Back was pressed while a menu of the editor's was open: close it (A302). */
  | { readonly v: 1; readonly type: 'dismiss'; readonly noteId: string }
  /** Give the note the focus again, where its selection was (after a native dialog). */
  | { readonly v: 1; readonly type: 'focus'; readonly noteId: string }
  /** Put the caret in the note's title, to rename it from a list (T40 P4, NT10). */
  | { readonly v: 1; readonly type: 'focusTitle'; readonly noteId: string }
  /** Pictures the app stored from the photo picker (A304): insert them at the selection. */
  | {
      readonly v: 1;
      readonly type: 'insertImages';
      readonly noteId: string;
      readonly paths: readonly string[];
    }
  /**
   * Edits kept apart from a note (A1735, A291) and everything they may build on:
   * the page builds a conflict copy of them (A306), or merges them into
   * `into`, the copy already made of earlier edits of the same copy (A309),
   * and answers `conflictCopy`, or `copyFailed` when no copy can be made.
   */
  | {
      readonly v: 1;
      readonly type: 'copyConflicts';
      readonly noteId: string;
      readonly base: readonly StoredUpdate[];
      readonly edits: readonly StoredUpdate[];
      readonly into?: CopyInto;
    }
  /** The answer to `attachment` and its bytes: the app stored them, or not (A311). */
  | {
      readonly v: 1;
      readonly type: 'attachmentStored';
      readonly noteId: string;
      readonly path: string;
      readonly ok: boolean;
    }
  /** The theme to show (A305): a resolved theme from `/sync/tree`, and the variant. */
  | {
      readonly v: 1;
      readonly type: 'theme';
      readonly theme: Readonly<Record<string, unknown>>;
      readonly variant: 'light' | 'dark';
    }
  /**
   * The note column's width (T40 P1, A413): the theme's (`full: false`), or the whole
   * screen, from the synced `note.fullWidth`, as the web shows it (A501).
   */
  | { readonly v: 1; readonly type: 'width'; readonly full: boolean }
  /**
   * What shows under the title (PEN-161): the note's description, when Settings → Note says so
   * (`metadata.underTitle` holds `description`), as the Mac shows it under the title.
   */
  | { readonly v: 1; readonly type: 'underTitle'; readonly description: boolean }
  /**
   * The person's fonts (T51, A944): the synced `font.interface`, `font.note` and `font.noteSize`,
   * each by core `fonts.ts`'s rules, laid over the theme's own (`fontVariables`).
   */
  | {
      readonly v: 1;
      readonly type: 'fonts';
      readonly interface: FontChoice;
      readonly note: FontChoice;
      readonly noteSize: number;
    }
  /**
   * The person's line symbols (T44, A747): the synced `symbols.list`, or the defaults, as the
   * web reads it. Every open note redraws its margin; no note changes (A741).
   */
  | { readonly v: 1; readonly type: 'symbols'; readonly symbols: readonly LineSymbol[] }
  /**
   * Whether the keyboard is up (T40 P6 review S8): a tap on an inline `#tag` opens it while
   * the keyboard is down, even with the note still focused, as hiding it leaves it.
   */
  | { readonly v: 1; readonly type: 'ime'; readonly visible: boolean }
  /**
   * The theme editor's preview (T40 P1b, A418): a fixed sample note, read-only, with no Yjs
   * from the app and nothing sent back; `theme` re-themes it as each colour changes.
   */
  | { readonly v: 1; readonly type: 'preview' }
  /** Closes the image lightbox (T51, A948): the phone's back gesture while it is open. */
  | { readonly v: 1; readonly type: 'closeLightbox' }
  /**
   * The note screen's drawing bar (PEN-189): Done keeps the drawing open now and Cancel drops it;
   * the back gesture is Done, as the Mac's Back keeps the drawing.
   */
  | { readonly v: 1; readonly type: 'drawing'; readonly action: 'done' | 'cancel' }
  /** Every note the phone knows, for wikilinks (A303). Replaces the last one sent. */
  | {
      readonly v: 1;
      readonly type: 'directory';
      readonly notes: readonly DirectoryEntry[];
      /** The phone's bases, for `![[` (PEN-375 B7); absent from an app that sends none. */
      readonly bases?: readonly BaseDirectoryEntry[];
    }
  /**
   * Make a new, empty note with this id, as the web's New note does (T38): the
   * page builds it and answers `created`, so a note made offline needs no server.
   */
  | { readonly v: 1; readonly type: 'create'; readonly noteId: string }
  /**
   * Make the daily or weekly note for `day` (or today in `timeZone` when null)
   * from `template`, exactly as the web does (T40 P5): the page resolves the
   * period with core's functions (never the phone's zone), builds it with the
   * deterministic `periodicNote` and answers `createdPeriodic`, so a note
   * made offline needs no server. `at` is when the note is made (epoch ms);
   * the day is read in `timeZone`, the synced setting, not the phone's zone.
   */
  | {
      readonly v: 1;
      readonly type: 'createPeriodic';
      readonly kind: PeriodKind;
      readonly day: string | null;
      readonly at: number;
      readonly timeZone: string;
      readonly template: string;
      /**
       * The app's tag for this request (T40 P9, P5 review N7): an error from making it names
       * it, so a waiting screen fails on its own request's error only, never another's.
       */
      readonly request?: string;
      /**
       * The salt of the notebook's derived ids (A820, A1021), so the note made here is the one the
       * Mac and the browser make for the period: the notebook's id, or `notebook.json`'s own.
       */
      readonly salt?: string;
      /** Daily and weekly notes deleted for good (A828): the period's note takes the next salt. */
      readonly purged?: readonly string[];
    }
  /**
   * The user's key bindings and the app's own commands (T40 P9, PL9, A493): `bindings` is the
   * synced `keys.<id>` lists by command id, as stored (the page applies A90's rules itself);
   * `app` is the commands the app runs on the note's screen now. The page's dispatcher runs
   * editor commands and sends `command` for those.
   */
  | {
      readonly v: 1;
      readonly type: 'keys';
      readonly bindings: Readonly<Record<string, readonly string[]>>;
      readonly app: readonly string[];
    }
  /** What period the open note is, and what surrounds it (T40 P5, JR4). */
  | { readonly v: 1; readonly type: 'periodicNav'; readonly noteId: string }
  /** Add (`on`) or remove a frontmatter tag on the open note, as the web's tag chips do (T38). */
  | {
      readonly v: 1;
      readonly type: 'setTag';
      readonly noteId: string;
      readonly tag: string;
      readonly on: boolean;
    }
  /**
   * The open note's description, written by hand in the Info sheet (PEN-161): an empty one
   * clears it. While AI Descriptions is on for the note, the page asks to keep it.
   */
  | {
      readonly v: 1;
      readonly type: 'setDescription';
      readonly noteId: string;
      readonly text: string;
    }
  /** The open note's own AI Description setting (PEN-161): Inherit, On or Off. */
  | {
      readonly v: 1;
      readonly type: 'setAiDescription';
      readonly noteId: string;
      readonly value: 'inherit' | 'on' | 'off';
    }
  /** Keep Your Description?'s answer (PEN-161): Keep Mine (Off for the note) or Let Claude Update It. */
  | {
      readonly v: 1;
      readonly type: 'answerDescription';
      readonly noteId: string;
      readonly answer: 'keep' | 'update';
    }
  /**
   * The Metadata sheet's Properties (PEN-208 T3), on the open note: set one from what was typed
   * in its field (`input`, or a list's `items`, read by core's `propertyFromInput`; an empty
   * field of `propertyType` adds an empty one), rename it, change its type, or remove it.
   */
  | {
      readonly v: 1;
      readonly type: 'setProperty';
      readonly noteId: string;
      readonly name: string;
      readonly propertyType: PropertySetType;
      readonly input: string;
      readonly items: readonly string[];
    }
  | {
      readonly v: 1;
      readonly type: 'renameProperty';
      readonly noteId: string;
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly v: 1;
      readonly type: 'retypeProperty';
      readonly noteId: string;
      readonly name: string;
      readonly propertyType: PropertySetType;
    }
  | {
      readonly v: 1;
      readonly type: 'removeProperty';
      readonly noteId: string;
      readonly name: string;
    }
  /**
   * Copy as Markdown or as rich text (T40 P8, ED9): the whole note, or the
   * selection captured when the menu showed (never the whole note instead:
   * with nothing selected the page says so). The page answers `clipboard`
   * with what to put on the clipboard.
   */
  | {
      readonly v: 1;
      readonly type: 'copy';
      readonly noteId: string;
      readonly format: CopyFormat;
      readonly scope: CopyScope;
    }
  /** Paste and match style (T40 P8, ED11): text the app read from the clipboard, as ⌘⇧V pastes it. */
  | { readonly v: 1; readonly type: 'insertPlain'; readonly noteId: string; readonly text: string }
  /** Show the note's stored markdown, read-only (`on`), or the note again (T40 P8, ED17). */
  | { readonly v: 1; readonly type: 'source'; readonly noteId: string; readonly on: boolean }
  /**
   * The selection menu has opened (T40 P8 review B2): keep what is selected
   * now, and in which field (the title, a callout's title, the body or the
   * source), for the menu's Copy as and Paste as plain text. The WebView
   * clears the selection as the menu closes, before those messages arrive.
   */
  | { readonly v: 1; readonly type: 'captureSelection'; readonly noteId: string }
  /**
   * The Undo of the snackbar after Delete block (T40 P8 re-review): undoes
   * that delete only while it is still the newest edit, never typing since.
   */
  | { readonly v: 1; readonly type: 'undoDelete'; readonly noteId: string }
  /** The + sheet's or Turn into's entries for a search (T40 P8, ED4); answered by `blocks`. */
  | {
      readonly v: 1;
      readonly type: 'blocks';
      readonly noteId: string;
      readonly purpose: BlockPurpose;
      readonly query: string;
    }
  /**
   * Find in the note (PEN-360, ED18): the find bar's query and options, over the editor or the
   * Markdown source while it shows; an empty query clears the matches. Answered by `found`.
   */
  | {
      readonly v: 1;
      readonly type: 'find';
      readonly noteId: string;
      readonly query: string;
      readonly matchCase: boolean;
      readonly wholeWord: boolean;
      readonly regex: boolean;
    }
  /** Find's next match (`forward`) or previous one, wrapping. */
  | { readonly v: 1; readonly type: 'findStep'; readonly noteId: string; readonly forward: boolean }
  /** Replace the current match, or every one (`all`, one undo step), with `replacement`. */
  | {
      readonly v: 1;
      readonly type: 'findReplace';
      readonly noteId: string;
      readonly replacement: string;
      readonly all: boolean;
    }
  /** The find bar closed: the matches clear. */
  | { readonly v: 1; readonly type: 'findClose'; readonly noteId: string }
  /** Insert a block of the catalogue at the caret, as its slash-menu item does (T40 P8, ED4). */
  | { readonly v: 1; readonly type: 'insert'; readonly noteId: string; readonly item: string }
  /** Turn the selected blocks into a kind of the catalogue (T40 P8, ED5). */
  | { readonly v: 1; readonly type: 'turnInto'; readonly noteId: string; readonly item: string }
  /** One of the Block menu's actions on the block holding the caret (T40 P8, ED5). */
  | {
      readonly v: 1;
      readonly type: 'block';
      readonly noteId: string;
      readonly action: BlockAction;
    }
  /** A plugin's editor action from the Block menu (PEN-367): its plugin's id and its own id. */
  | {
      readonly v: 1;
      readonly type: 'pluginAction';
      readonly noteId: string;
      readonly plugin: string;
      readonly action: string;
    }
  /**
   * The note's toggles as this phone last left them (T40 P8, ED8), by
   * `calloutKey`: sent before `open`, so toggles open as they were left.
   */
  | {
      readonly v: 1;
      readonly type: 'folds';
      readonly noteId: string;
      readonly folds: Readonly<Record<string, boolean>>;
    }
  /** The answer to `file` and its bytes: the app stored them, or not (T40 P8, ED12; A311). */
  | {
      readonly v: 1;
      readonly type: 'fileStored';
      readonly noteId: string;
      readonly path: string;
      readonly ok: boolean;
    }
  /**
   * Files the app stored from the document picker (ED12): inserted at the
   * selection, a picture as a picture and anything else as a chip.
   */
  | {
      readonly v: 1;
      readonly type: 'insertFiles';
      readonly noteId: string;
      readonly files: readonly FileEntry[];
    }
  /**
   * The answer to `drawingScene` (PEN-189; PEN-296 T10): a block's source file, its bytes as
   * base64, or null when the phone does not have it.
   */
  | {
      readonly v: 1;
      readonly type: 'drawingScene';
      readonly noteId: string;
      readonly path: string;
      readonly data: string | null;
    }
  /** The answer to `fileInfo`: the stored file's size and type, or null when unknown (ED12). */
  | {
      readonly v: 1;
      readonly type: 'fileInfo';
      readonly noteId: string;
      readonly path: string;
      readonly info: { readonly size: number; readonly type: string } | null;
    }
  /** How pictures from web addresses show in this note (ED13), sent before `open`. */
  | {
      readonly v: 1;
      readonly type: 'webPictures';
      readonly noteId: string;
      readonly mode: WebPictureMode;
    }
  /**
   * The answer to the page's `noteContent` (T40 P7, LK2, LK4, A470): another note's stored
   * updates, opaque to the app, for `[[Title#` headings and embeds. `missing` when the phone
   * does not hold it and could not fetch it; `tooLarge` past what the page reads in one go.
   * `updates` is empty unless `ok`.
   */
  | {
      readonly v: 1;
      readonly type: 'noteContent';
      readonly noteId: string;
      readonly state: ContentState;
      readonly updates: readonly StoredUpdate[];
    }
  /** A note the page watches (`watchNote`) changed on the phone: read it again (T40 P7, LK4, A471). */
  | { readonly v: 1; readonly type: 'noteChanged'; readonly noteId: string }
  /**
   * The answer to the page's `baseEmbed` (PEN-375): what the embed with that `request` shows,
   * as core's `BaseEmbed` (opaque to the app, which passes on the engine's answer).
   */
  | {
      readonly v: 1;
      readonly type: 'baseEmbed';
      readonly noteId: string;
      readonly request: number;
      readonly embed: Readonly<Record<string, unknown>>;
    }
  /** The phone's notes or bases changed (PEN-375): the open note's base embeds ask again. */
  | { readonly v: 1; readonly type: 'basesChanged'; readonly noteId: string }
  /** The app couldn't show layout `id` over its embed (PEN-375 B6): the embed says why instead. */
  | {
      readonly v: 1;
      readonly type: 'baseLayoutFailed';
      readonly noteId: string;
      readonly id: number;
      readonly why: string;
    }
  /** Scroll the open note to a heading, as a link to `[[Note#Heading]]` does on the web (T40 P7, LK3). */
  | {
      readonly v: 1;
      readonly type: 'showHeading';
      readonly noteId: string;
      readonly heading: string;
    }
  /**
   * Go to a footnote from the Footnotes tab (PEN-362): `index` is its place in `noteInfo`'s
   * footnotes; the caret goes to its definition, or its reference when it has none.
   */
  | {
      readonly v: 1;
      readonly type: 'showFootnote';
      readonly noteId: string;
      readonly index: number;
    }
  /**
   * The bar's symbol sheet (T44, A747): toggle symbol `index` (its slot, 0–8) on every line in
   * the selection, as `editor.symbol1`–`9` do on the web (A740), as one undo step.
   */
  | { readonly v: 1; readonly type: 'symbol'; readonly noteId: string; readonly index: number }
  /** Comment threads (T48): `comments-protocol.ts`. */
  | CommentToEditor
  /** Templates and Note Composer (PEN-363, PEN-373): `composer-protocol.ts`. */
  | ComposerToEditor;
