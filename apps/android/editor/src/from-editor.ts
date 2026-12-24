/** The messages this page sends the app (protocol.ts). */

import { type Props } from '@penmoss/analytics';
import { type CommentFromEditor } from './comments-protocol';
import { type ComposerFromEditor } from './composer-protocol';
import {
  type BlockEntry,
  type BlockPurpose,
  type CopyFormat,
  type FileAction,
  type FormatCommand,
  type NewNote,
  type PeriodKind,
  type StoredUpdate,
  type TextCounts,
} from './protocol-basics';

/** Where an embed's layout sits in the page (PEN-375 B6), in CSS pixels from its top left. */
export interface LayoutBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What the app has of another note the page asked for (T40 P7, A470). */
export const CONTENT_STATES = ['ok', 'missing', 'tooLarge'] as const;

export type ContentState = (typeof CONTENT_STATES)[number];

/** Longer than any heading a link names (the server keeps titles to 300 characters too). */
export const MAX_HEADING_CHARS = 300;

/** A note fact a plugin worked out (PEN-389): its label and one short line. */
export interface NoteFieldValue {
  readonly title: string;
  readonly text: string;
}

/** A note's outgoing links the page reports (`noteInfo`), at most this many (T40 P7, A473). */
export const MAX_REPORTED_LINKS = 1000;

/** The footnotes a page reports in `noteInfo` (PEN-362), at most this many. */
export const MAX_REPORTED_FOOTNOTES = 1000;

/** The most of a footnote's text `noteInfo` carries: the tab shows a line or two of it. */
export const MAX_FOOTNOTE_TEXT = 500;

/**
 * One of the note's footnotes as the Footnotes tab lists it (PEN-362): its number (null for a
 * definition nothing references), its label (null for an inline footnote) and its text (null
 * with no definition). `showFootnote` names one by its place in the list.
 */
interface InfoFootnote {
  readonly number: number | null;
  readonly label: string | null;
  readonly text: string | null;
}

/** One frontmatter field as the web's Info panel shows it (T40 P7, NT23): its key and value. */
interface InfoField {
  readonly key: string;
  readonly value: string;
}

/**
 * One of the note's properties as the Metadata sheet shows it (PEN-208 T3): its name, its type
 * (core's, `other` read-only), its value as one line of text (a checkbox's `true` or `false`,
 * Other's JSON), a list's items, and the types a change to would lose its value, so the app asks
 * first.
 */
export interface InfoProperty {
  readonly name: string;
  readonly propertyType: string;
  readonly text: string;
  readonly items: readonly string[];
  readonly lossy: readonly string[];
}

/** A conflict copy already made, with every update the phone holds of it (A309). */
export interface CopyInto {
  readonly noteId: string;
  readonly updates: readonly StoredUpdate[];
}

/**
 * Why no copy was made of edits kept apart (A309): they build on something not sent, their bytes
 * can't be read, or they change nothing a copy would show.
 */
export const COPY_FAILURES = ['incomplete', 'unreadable', 'empty'] as const;

export type CopyFailure = (typeof COPY_FAILURES)[number];

/** One neighbour of a periodic note: an explicit day, what the row shows, and its full name. */
export interface NavTarget {
  /** A calendar day (`2026-10-21`): the `createPeriodic` day that opens it. */
  readonly date: string;
  /** What the row shows (`2026-10-20`, `Week 2026-W43`, `Wed 21`). */
  readonly label: string;
  /** The full name for screen readers (`Tuesday 20 October 2026`). */
  readonly full: string;
  /**
   * The period this target's note has (`2026-10-20`, `2026-W43`), opaque to the app, which
   * marks a target whose note it holds (T40 P9, P5 review N4), as the web marks it.
   */
  readonly period: string;
}

/** The open periodic note's period and neighbours, for the row under its top bar (T40 P5). */
export interface PeriodicNav {
  readonly kind: PeriodKind;
  /** The resolved period (`2026-10-21` or `2026-W43`), opaque to the app. */
  readonly period: string;
  /** The period's name (`Wednesday 21 October 2026`, `Week 2026-W43`), as the web names it. */
  readonly label: string;
  readonly prev: NavTarget;
  readonly next: NavTarget;
  /** The daily note's week (its Monday), or null on a weekly note. */
  readonly week: NavTarget | null;
  /** The weekly note's seven days, or null on a daily note. */
  readonly days: readonly NavTarget[] | null;
}

/** Stored updates merged into one, and the ids of those it replaces. */
export interface Compacted {
  readonly replaces: readonly string[];
  readonly update: string;
}

/** What the formatting bar shows (A301): sent whenever it changes. */
export interface EditorState {
  /** Formatting in effect at the selection: commands of FORMAT_COMMANDS. */
  readonly active: readonly FormatCommand[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canIndent: boolean;
  readonly canOutdent: boolean;
  /** The address of the link at the selection, or null. */
  readonly href: string | null;
  /** A menu of the editor's is open (slash, `[[`), which Back closes first (A302). */
  readonly menu: boolean;
  /** The caret is in a table: the bar shows its cell, row and column buttons (T40 P8, ED6). */
  readonly inTable: boolean;
  /** The caret is in a code block: Indent and Outdent indent its lines (T40 P8, ED7). */
  readonly inCode: boolean;
  /** The Block menu's Move up and Move down can move the block holding the caret (T40 P8, ED5). */
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  /** Turn into can act on the selection (not in a table). */
  readonly canTurnInto: boolean;
  /** The caret is in the note's title: the app hides the bar (T40 P9, T39 pass 3, A554). */
  readonly inTitle: boolean;
  /** The symbol slots every line in the selection has, which the symbol sheet ticks (T44, A747). */
  readonly symbols: readonly number[];
  /** A line in the selection may carry a symbol (not code, a table or a callout). */
  readonly canSymbol: boolean;
  /** The plugins' editor actions that apply at the caret, which the Block menu lists (PEN-367). */
  readonly actions: readonly PluginActionOffer[];
}

/** A plugin's editor action the Block menu offers: its plugin's id, its own id and its title. */
export interface PluginActionOffer {
  readonly plugin: string;
  readonly id: string;
  readonly title: string;
}

/** Messages from the editor to the app. */
/**
 * What the drawing bar shows: a block's editor open with its title, and whether Done is being
 * saved (its buttons wait meanwhile); or the editor closed, and whether it kept the block (Done,
 * as the Mac's dialog records it).
 */
export type DrawingShown =
  | { readonly title: string; readonly saving: boolean }
  | { readonly title: null; readonly kept: boolean };

export type FromEditor =
  | { readonly v: 1; readonly type: 'ready' }
  /**
   * The image lightbox opened or closed (T51, A948): while it is open the app's back gesture
   * closes it (`closeLightbox`) and the note's bars step aside for it.
   */
  | { readonly v: 1; readonly type: 'lightbox'; readonly open: boolean }
  /**
   * The drawing editor opened over the note, named `title`, or closed (null) (PEN-189): while it
   * is open the note screen's drawing bar replaces its bars, and sends `drawing` for Done or
   * Cancel. `saving` holds the bar's buttons while Done is saved; `kept` says Done kept a drawing.
   */
  | ({ readonly v: 1; readonly type: 'drawing' } & DrawingShown)
  /** A block's source file, to open it (PEN-189; PEN-296 T10): the app answers `drawingScene`. */
  | { readonly v: 1; readonly type: 'drawingScene'; readonly noteId: string; readonly path: string }
  | {
      readonly v: 1;
      readonly type: 'opened';
      readonly noteId: string;
      readonly title: string;
      /**
       * The synced updates merged into one, and the ids it replaces, when there
       * was more than one: the app swaps them in one transaction, so its store
       * stays small without Kotlin reading Yjs.
       */
      readonly compacted: Compacted | null;
      /** The same for this device's pending edits (kept apart: they still need uploading). */
      readonly compactedPending: Compacted | null;
    }
  | { readonly v: 1; readonly type: 'update'; readonly noteId: string; readonly update: string }
  | { readonly v: 1; readonly type: 'title'; readonly noteId: string; readonly title: string }
  | {
      readonly v: 1;
      readonly type: 'unsupported';
      readonly noteId: string;
      readonly nodeTypes: readonly string[];
    }
  /** A link was followed (A303); `heading` when it names one (`[[Note#Heading]]`, T40 P7, LK3). */
  | {
      readonly v: 1;
      readonly type: 'openNote';
      readonly noteId: string;
      readonly heading?: string;
    }
  /** After `close`: every edit has been sent, so the app may destroy the WebView. */
  | { readonly v: 1; readonly type: 'closed'; readonly noteId: string }
  /** The answer to `compact`. */
  | {
      readonly v: 1;
      readonly type: 'compacted';
      readonly noteId: string;
      readonly compacted: Compacted;
    }
  | ({ readonly v: 1; readonly type: 'state'; readonly noteId: string } & EditorState)
  /**
   * A picture pasted or dropped into the note (A304): the path the note now
   * holds (`attachments/<sha256>.<ext>`) and its size. Its bytes follow at once
   * as the next message, an ArrayBuffer (no base64 for Kotlin to decode, A11);
   * the app stores and uploads them, after checking them against the path.
   */
  | {
      readonly v: 1;
      readonly type: 'attachment';
      readonly noteId: string;
      readonly path: string;
      readonly size: number;
    }
  /** A note a wikilink created (A303), to be filed beside `noteId`. */
  | { readonly v: 1; readonly type: 'newNote'; readonly noteId: string; readonly note: NewNote }
  /**
   * The answer to `copyConflicts` (A306): the copy, and the edits it now holds.
   * With `merged`, `note` is an edit of the copy `into` named (A309).
   */
  | {
      readonly v: 1;
      readonly type: 'conflictCopy';
      readonly noteId: string;
      readonly note: NewNote;
      readonly replaces: readonly string[];
      readonly merged?: true;
    }
  /** The other answer to `copyConflicts`: no copy was made of these edits (A309). */
  | {
      readonly v: 1;
      readonly type: 'copyFailed';
      readonly noteId: string;
      readonly reason: CopyFailure;
      readonly replaces: readonly string[];
    }
  /** Something to tell the person, such as a picture that could not be added. */
  | { readonly v: 1; readonly type: 'notice'; readonly noteId: string; readonly message: string }
  /** The answer to `create`: the whole new note, for the app to store and upload (T38). */
  | { readonly v: 1; readonly type: 'created'; readonly noteId: string; readonly note: NewNote }
  /**
   * The answer to `createPeriodic`: the whole new note, for the app to store,
   * file through the daily intent and open (T40 P5). `period` is the resolved
   * period (`2026-10-21` or `2026-W43`), an opaque string to the app; `date`
   * is the calendar day it was made for (a week's Monday), which the daily
   * intent sends so a midnight between making and filing files the same note.
   */
  | {
      readonly v: 1;
      readonly type: 'createdPeriodic';
      readonly note: NewNote;
      readonly kind: PeriodKind;
      readonly period: string;
      readonly date: string;
    }
  /**
   * The answer to `periodicNav`: the open note's period and neighbours for
   * the row under its top bar, or null when it is no periodic note (T40 P5,
   * JR4). Every target names an explicit day: the app opens it through
   * `createPeriodic` again, so Kotlin never computes a period.
   */
  | {
      readonly v: 1;
      readonly type: 'periodicNav';
      readonly noteId: string;
      readonly nav: PeriodicNav | null;
    }
  /**
   * The open note's frontmatter tags, sorted (T38): sent when it opens and
   * whenever they change, here or on another device. Inline `#tags` stay in the
   * text, as on the web (A188).
   */
  | {
      readonly v: 1;
      readonly type: 'tags';
      readonly noteId: string;
      readonly tags: readonly string[];
    }
  /**
   * The answer to `copy`, and a code block's Copy button (T40 P8, ED9, ED7):
   * what to put on the clipboard. `html` with rich text only; `text` is the
   * markdown for Copy as Markdown, the readable text for rich text, and the
   * code for `format: 'text'`.
   */
  | {
      readonly v: 1;
      readonly type: 'clipboard';
      readonly noteId: string;
      readonly format: CopyFormat | 'text';
      readonly text: string;
      readonly html?: string;
    }
  /** The answer to `blocks`: the entries for that search, best first (T40 P8, ED4). */
  | {
      readonly v: 1;
      readonly type: 'blocks';
      readonly noteId: string;
      readonly purpose: BlockPurpose;
      readonly query: string;
      readonly items: readonly BlockEntry[];
    }
  /**
   * What find has now (PEN-360, ED18), after each change: whether the query is empty, not a valid
   * pattern or a pattern; how many matches (at most 1,000), and of those how many Replace can change (not one
   * in a link or a file's name, A2044); the current one, from 0, or -1; and
   * whether Replace can change what is searched (not the read-only source, nor a locked note).
   */
  | {
      readonly v: 1;
      readonly type: 'found';
      readonly noteId: string;
      readonly pattern: 'empty' | 'invalid' | 'pattern';
      readonly count: number;
      readonly replaceable: number;
      readonly current: number;
      readonly editable: boolean;
    }
  /** A toggle was opened or closed: every toggle the note remembers, to keep (T40 P8, ED8). */
  | {
      readonly v: 1;
      readonly type: 'folds';
      readonly noteId: string;
      readonly folds: Readonly<Record<string, boolean>>;
    }
  /** What shows now: the Markdown source (`on`) or the note (T40 P8, ED17), after each change. */
  | { readonly v: 1; readonly type: 'source'; readonly noteId: string; readonly on: boolean }
  /** The Block menu's Delete block removed a block (ED5): what it was, for an Undo snackbar. */
  | {
      readonly v: 1;
      readonly type: 'blockDeleted';
      readonly noteId: string;
      readonly label: string;
    }
  /**
   * The note's counts once typing pauses (T41, A505; T40 P8, NT24), and the
   * selection's when text is selected: as the web's status bar counts them.
   */
  | {
      readonly v: 1;
      readonly type: 'counts';
      readonly noteId: string;
      readonly words: number;
      readonly characters: number;
      /** Whole minutes to read; 0 for no words. */
      readonly minutes: number;
      readonly selection: TextCounts | null;
      /**
       * The note facts the plugins on work out (Token Count's, PEN-389), each with its label,
       * once they answer; left out while none is on.
       */
      readonly fields?: readonly NoteFieldValue[];
    }
  /**
   * A file dropped or pasted into the note (T40 P8, ED12): the path the note
   * will hold, the file's name and size. Its bytes follow at once as an array
   * buffer, as a picture's do (A304); the app checks them against the path
   * and answers `fileStored`.
   */
  | {
      readonly v: 1;
      readonly type: 'file';
      readonly noteId: string;
      readonly path: string;
      readonly name: string;
      readonly size: number;
    }
  /** A chip asks for its file's size and type; the app answers `fileInfo` (ED12). */
  | {
      readonly v: 1;
      readonly type: 'fileInfo';
      readonly noteId: string;
      readonly path: string;
    }
  /** A chip's Open or Save a copy (ED12): the app reads the file and hands it on. */
  | {
      readonly v: 1;
      readonly type: 'openFile';
      readonly noteId: string;
      readonly path: string;
      readonly name: string;
      readonly action: FileAction;
    }
  /**
   * Another note's content, for `[[Title#` headings and embeds (T40 P7, LK2, LK4, A470): the
   * app answers `noteContent` with its stored updates, fetching the note first when the phone
   * does not hold it. `noteId` is the note wanted, not the open one.
   */
  | { readonly v: 1; readonly type: 'noteContent'; readonly noteId: string }
  /**
   * Follow (`on`) or stop following a note an embed shows (T40 P7, LK4, A471): while followed,
   * the app says `noteChanged` whenever the phone stores a change to it.
   */
  | { readonly v: 1; readonly type: 'watchNote'; readonly noteId: string; readonly on: boolean }
  /**
   * A base in the open note (PEN-375): `![[Name.base#View]]` (`target`, `view`) or a ```base
   * block (`yaml`). The app asks the engine, which works it out as the Mac's page does with `this`
   * the open note, and answers `baseEmbed` with the same `request`.
   */
  | {
      readonly v: 1;
      readonly type: 'baseEmbed';
      readonly noteId: string;
      readonly request: number;
      readonly target?: string;
      readonly yaml?: string;
      readonly view?: string;
    }
  /**
   * A plugin's layout of a base the open note shows, such as a Map (PEN-375 B6): the app lays the
   * plugin's own page over `box`, the embed's place in CSS pixels from the page's top left, and
   * gives it `state` (core's `LayoutState`). Sent again with whichever of the two changed.
   */
  | {
      readonly v: 1;
      readonly type: 'baseLayout';
      readonly noteId: string;
      readonly id: number;
      readonly viewType: string;
      readonly baseId?: string;
      readonly state?: Readonly<Record<string, unknown>>;
      readonly box?: LayoutBox;
    }
  /** That layout's embed went (PEN-375 B6): the app takes its page away. */
  | { readonly v: 1; readonly type: 'baseLayoutGone'; readonly noteId: string; readonly id: number }
  /**
   * The open note's details for the Info sheet (T40 P7, NT23, A475), read from its own
   * document when it opens and at most every 300 ms while it changes, never per keystroke:
   * when it was made, its kind and period, its frontmatter as the web's Info panel shows it,
   * and the notes it links to or embeds (`links`, distinct, sorted), so the phone's backlinks
   * follow its own edits before the server has indexed them (A473).
   */
  | {
      readonly v: 1;
      readonly type: 'noteInfo';
      readonly noteId: string;
      readonly created: string | null;
      readonly kind: string;
      readonly period: string | null;
      readonly fields: readonly InfoField[];
      readonly links: readonly string[];
      /** The titles of its links that hold no note, as written (`titleLinks`, A2007). */
      readonly unresolved: readonly string[];
      /** Its description (PEN-161), who wrote it, its own AI Description setting, and whether Keep Your Description? asks. */
      readonly description: string | null;
      readonly descriptionBy: 'ai' | 'hand' | null;
      readonly ai: 'inherit' | 'on' | 'off';
      readonly descriptionAsks: boolean;
      /** Its properties (PEN-208 T3), in order. */
      readonly properties: readonly InfoProperty[];
      /** Its footnotes (PEN-362), in number order, then definitions nothing references. */
      readonly footnotes: readonly InfoFootnote[];
    }
  /**
   * The open note's plain text, capped as the server caps it (`capNoteText`), for the
   * phone's offline index (T40 P6, FD4): sent when typing here pauses for long, and as the
   * note closes or the app goes to the background, only after edits made here.
   */
  | {
      readonly v: 1;
      readonly type: 'text';
      readonly noteId: string;
      readonly text: string;
      /** Its headings, one per line, capped (`MAX_NOTE_HEADINGS_BYTES`). */
      readonly headings: string;
      /** Its tags, frontmatter and inline, canonical and sorted (`noteTags`). */
      readonly tags: readonly string[];
    }
  /**
   * A highlighted `#tag` was tapped while reading, or Ctrl-tapped (T40 P6, TG5): the app opens
   * its notes. `tag` is canonical, the decoration's `data-tag`.
   */
  | { readonly v: 1; readonly type: 'openTag'; readonly noteId: string; readonly tag: string }
  /** A link to a day no note has yet was followed (PEN-367): the app opens that day's note. */
  | { readonly v: 1; readonly type: 'openDay'; readonly noteId: string; readonly day: string }
  /**
   * A key the page's dispatcher took for one of the app's commands (T40 P9, PL9, A493): one of
   * `keys.app`, the note open or null.
   */
  | { readonly v: 1; readonly type: 'command'; readonly noteId: string | null; readonly id: string }
  /**
   * How far down the open note is (PEN-175), for usage data's `scroll note`: 0 (the top) to 1
   * (the bottom) in hundredths, once its scrolling settles, by core's ScrollGate. Nothing else
   * about the note goes with it; the app checks it and records it only for the note it shows.
   */
  | { readonly v: 1; readonly type: 'scroll'; readonly noteId: string; readonly position: number }
  /**
   * A tracked control in the note was used (PEN-175): its `data-event` id, the same the Mac's
   * page records (`editor.callout.fold`), and on or off for a check box. The app records
   * `click <id>` only when its catalogue lists the id.
   */
  | { readonly v: 1; readonly type: 'click'; readonly id: string; readonly state?: 'on' | 'off' }
  /**
   * Session detail (PEN-177): one `note <name>` event from core's NoteUsage, its props by block
   * position and length only (never a word, never the note's id). The app adds the note's and
   * its folder's refs, and its catalogue checks every prop.
   */
  | {
      readonly v: 1;
      readonly type: 'usage';
      readonly noteId: string;
      readonly name: 'open' | 'typing' | 'blocks' | 'cursor' | 'select';
      readonly props: Props;
    }
  | {
      readonly v: 1;
      readonly type: 'error';
      readonly noteId: string | null;
      readonly message: string;
      /** The `createPeriodic` request this error answers, when it answers one (T40 P9, N7). */
      readonly request?: string;
    }
  /** Comment threads (T48): `comments-protocol.ts`. */
  | CommentFromEditor
  /** Templates and Note Composer (PEN-363, PEN-373): `composer-protocol.ts`. */
  | ComposerFromEditor;
