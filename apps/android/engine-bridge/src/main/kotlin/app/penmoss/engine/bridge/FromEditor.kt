package app.penmoss.engine.bridge

import app.penmoss.engine.sync.StoredUpdate
import kotlinx.serialization.json.JsonObject

// The messages the editor page sends the app (the bridge, BridgeProtocol.kt).
/** A conflict copy already made, with every update the phone holds of it (A309). */
data class CopyInto(val noteId: String, val updates: List<StoredUpdate>)

/** Updates merged by the page, and the stored ids they replace. */
data class Compacted(val replaces: List<Long>, val update: String)

/** Messages from the editor page to the app. */
sealed interface FromEditor {
    data object Ready : FromEditor

    /**
     * The page's image lightbox opened or closed (T51, A948): while it is open the system back
     * gesture closes it ([ToEditor.CloseLightbox]) and the note's bars step aside for it.
     */
    data class Lightbox(val open: Boolean) : FromEditor

    data class Opened(
        val noteId: String,
        val title: String,
        val compacted: Compacted?,
        val compactedPending: Compacted?,
    ) : FromEditor

    /** A local edit, merged over a short window; the app stores it as pending and uploads it. */
    data class Update(val noteId: String, val update: String) : FromEditor

    data class Title(val noteId: String, val title: String) : FromEditor

    data class Unsupported(val noteId: String, val nodeTypes: List<String>) : FromEditor

    /** A wikilink was followed. */
    data class OpenNote(val noteId: String, val heading: String? = null) : FromEditor

    /** The answer to [ToEditor.Close]: every edit has been sent. */
    data class Closed(val noteId: String) : FromEditor

    /** The answer to [ToEditor.Compact] (`compacted`): the merged edits. */
    data class Merged(val noteId: String, val compacted: Compacted) : FromEditor

    /** What the formatting bar shows (A301): formatting at the selection and what can be done. */
    data class State(
        val noteId: String,
        val active: List<FormatCommand>,
        val canUndo: Boolean,
        val canRedo: Boolean,
        val canIndent: Boolean,
        val canOutdent: Boolean,
        val href: String?,
        /** A menu of the editor's is open: Back closes it first (A302). */
        val menu: Boolean,
        /** The caret is in a table: the bar shows the cell, row and column buttons (T40 P8, ED6). */
        val inTable: Boolean = false,
        /** The caret is in a code block: Indent and Outdent indent its lines (ED7). */
        val inCode: Boolean = false,
        /** The Block menu's Move up and Move down can move the block holding the caret (ED5). */
        val canMoveUp: Boolean = false,
        val canMoveDown: Boolean = false,
        /** Turn into can act on the selection (not in a table). */
        val canTurnInto: Boolean = false,
        /** The caret is in the note's title, where the bar's buttons do nothing (T40 P9, T39 pass 3, A554). */
        val inTitle: Boolean = false,
        /** The symbol slots every line in the selection has, ticked in the symbol sheet (T44, A747). */
        val symbols: List<Int> = emptyList(),
        /** A line in the selection may carry a symbol (not code, a table or a callout). */
        val canSymbol: Boolean = false,
        /** The plugins' editor actions that apply at the caret, which the Block menu lists (PEN-367). */
        val actions: List<PluginActionOffer> = emptyList(),
    ) : FromEditor

    /**
     * A pasted or dropped picture (A304): the path the note holds and its size. Its bytes
     * come as the very next message, an array buffer, so Kotlin never decodes base64 (A11).
     */
    data class Attachment(val noteId: String, val path: String, val size: Long) : FromEditor

    /** A note a wikilink created (A303), to file beside [noteId]. */
    data class NewNote(val noteId: String, val note: PageNote) : FromEditor

    /**
     * The answer to [ToEditor.CopyConflicts] (A306): the copy, and the edits it now holds. With
     * [merged], [note] is an edit of the copy [ToEditor.CopyConflicts.into] named (A309).
     */
    data class ConflictCopy(
        val noteId: String,
        val note: PageNote,
        val replaces: List<Long>,
        val merged: Boolean = false,
    ) : FromEditor

    /** The other answer to [ToEditor.CopyConflicts]: no copy was made of these edits, and why (A309). */
    data class CopyFailed(val noteId: String, val reason: CopyFailure, val replaces: List<Long>) : FromEditor

    /** Something to tell the person (a picture that could not be added). */
    data class Notice(val noteId: String, val message: String) : FromEditor

    /** The answer to [ToEditor.Create]: the new note, to store and upload (T38). */
    data class Created(val noteId: String, val note: PageNote) : FromEditor

    /**
     * The answer to [ToEditor.CreatePeriodic]: the whole new note, to store, file through the
     * daily intent and open (T40 P5). [period] is the resolved period (`2026-10-21` or
     * `2026-W43`), opaque to the app; [date] is the calendar day it was made for (a week's
     * Monday), which the daily intent sends so a midnight between making and filing files
     * the same note.
     */
    data class CreatedPeriodic(val note: PageNote, val kind: PeriodKind, val period: String, val date: String) : FromEditor

    /** One neighbour of a periodic note: an explicit day, what the row shows, and its full name. */
    data class NavTarget(
        val date: String,
        val label: String,
        val full: String,
        /** The period of this target's note (`2026-10-20`, `2026-W43`), opaque: marks a held one (T40 P9, N4). */
        val period: String,
    )

    /**
     * The open periodic note's period and neighbours, for the row under its top bar (T40 P5):
     * every target names an explicit day, so the app opens it through `createPeriodic` again
     * and Kotlin never computes a period.
     */
    data class PeriodicNavData(
        val kind: PeriodKind,
        val period: String,
        val label: String,
        val prev: NavTarget,
        val next: NavTarget,
        /** The daily note's week (its Monday), or null on a weekly note. */
        val week: NavTarget?,
        /** The weekly note's seven days, or null on a daily note. */
        val days: List<NavTarget>?,
    )

    /** The answer to [ToEditor.PeriodicNav]: the open note's period and neighbours, or null (T40 P5). */
    data class PeriodicNav(val noteId: String, val nav: PeriodicNavData?) : FromEditor

    /** The open note's frontmatter tags, sorted: sent when it opens and whenever they change (T38). */
    data class Tags(val noteId: String, val tags: List<String>) : FromEditor

    /** Another note's content for headings and embeds (T40 P7, A470): [noteId] is the note wanted. */
    data class NoteContent(val noteId: String) : FromEditor

    /** Follow ([on]) or stop following a note an embed shows (T40 P7, A471). */
    data class WatchNote(val noteId: String, val on: Boolean) : FromEditor

    /**
     * A base in the open note [noteId] (PEN-375): `![[Name.base#View]]` ([target], [view]) or a
     * ```base block ([yaml]). The app asks the engine and answers [ToEditor.BaseEmbed] with [request].
     */
    data class BaseEmbed(
        val noteId: String,
        val request: Long,
        val target: String? = null,
        val yaml: String? = null,
        val view: String? = null,
    ) : FromEditor

    /**
     * A plugin's layout of a base the open note shows, such as a Map (PEN-375 B6): the app lays the
     * plugin's own page over [box] (CSS pixels from the page's top left) and gives it [state]
     * (core's `LayoutState`). Sent again with whichever changed.
     */
    data class BaseLayout(
        val noteId: String,
        val id: Long,
        val viewType: String,
        val baseId: String? = null,
        val state: JsonObject? = null,
        val box: LayoutBox? = null,
    ) : FromEditor

    /** Layout [id]'s embed went (PEN-375 B6): its page goes too. */
    data class BaseLayoutGone(val noteId: String, val id: Long) : FromEditor

    /**
     * The open note's details for the Info sheet (T40 P7, NT23, A475), read by the page from its
     * own document, and the notes it links to or embeds ([links], distinct, sorted, A473).
     */
    data class NoteInfo(
        val noteId: String,
        val created: String?,
        val kind: String,
        val period: String?,
        val fields: List<InfoField>,
        val links: List<String>,
        /** Its description (PEN-161), who wrote it (`ai`, `hand`), its own setting, and whether the sheet asks to keep it. */
        val description: String? = null,
        val descriptionBy: String? = null,
        val ai: String = "inherit",
        val descriptionAsks: Boolean = false,
        /** Its properties (PEN-208 T3), in order. */
        val properties: List<InfoProperty> = emptyList(),
        /** Its footnotes (PEN-362), in number order, then definitions nothing references. */
        val footnotes: List<InfoFootnote> = emptyList(),
    ) : FromEditor

    /**
     * The open note's plain text, capped as the server caps it, for the offline index (T40 P6,
     * FD4): sent once typing here pauses for long, and as the note closes.
     */
    data class Text(
        val noteId: String,
        val text: String,
        /** Its headings, one per line (the index's headings column). */
        val headings: String = "",
        /** Its tags as this phone has them, frontmatter and inline (the tag browser's overlay, S5). */
        val tags: List<String> = emptyList(),
    ) : FromEditor

    /**
     * A highlighted `#tag` in the note was tapped while reading, or Ctrl-tapped (T40 P6, TG5): the
     * app opens its notes. [tag] is canonical, as the page's `data-tag`.
     */
    /** A link to a calendar day no note has yet was followed (PEN-367): open that day's daily note. */
    data class OpenDay(val noteId: String, val day: String) : FromEditor

    data class OpenTag(val noteId: String, val tag: String) : FromEditor

    /** A key the page's dispatcher took for one of the app's commands (T40 P9, PL9, A493). */
    data class Command(val noteId: String?, val id: String) : FromEditor

    /**
     * How far down the open note is (PEN-175), for usage data's `scroll note`: 0 to 1 in
     * hundredths, sent once its scrolling settles (core's ScrollGate runs in the page).
     */
    data class Scroll(val noteId: String, val position: Double) : FromEditor

    /**
     * A tracked control in the note was used (PEN-175): its `data-event` id, as the Mac's page
     * records it, and on or off for a check box. The app records it only when its catalogue
     * lists the id; the bridge checks only its shape.
     */
    data class Click(val id: String, val state: String? = null) : FromEditor

    /**
     * Session detail (PEN-177): one `note` event of the open note from core's NoteUsage (`open`,
     * `typing`, `blocks`, `cursor` or `select`), its props by block position and length only.
     * The app adds the note's and folder's refs and its catalogue checks each prop; the bridge
     * checks the shape, and refuses a page that sends refs of its own.
     */
    data class Usage(val noteId: String, val name: String, val props: JsonObject) : FromEditor

    /** [request] is the [ToEditor.CreatePeriodic] this error answers, when it answers one (T40 P9, N7). */
    data class Error(val noteId: String?, val message: String, val request: String? = null) : FromEditor
}

/** A plugin's editor action the Block menu offers (PEN-367): its plugin's id, its own id and its title. */
data class PluginActionOffer(val plugin: String, val id: String, val title: String)

/** Where an embed's layout sits in the note's page (PEN-375 B6), in CSS pixels from its top left. */
data class LayoutBox(val x: Int, val y: Int, val width: Int, val height: Int)
