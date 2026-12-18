package app.penmoss.engine.bridge

import app.penmoss.engine.settings.FontSettings
import app.penmoss.engine.settings.LineSymbol
import app.penmoss.engine.sync.StoredUpdate
import kotlinx.serialization.json.JsonObject

// The messages the app sends the editor page (the bridge, BridgeProtocol.kt).
/** One note of the phone's list, for wikilink titles, bare-key auto-links, and `[[` completion (A303). */
data class DirectoryEntry(
    val id: String,
    val title: String,
    val folder: String? = null,
    val key: String? = null,
    /** Its other names, offered by `[[` completion (PEN-365). */
    val aliases: List<String> = emptyList(),
)

/** One base of the phone's list, for `![[` (PEN-375 B7): its folders' names from the top, by `/`; null at the top. */
data class BaseDirectoryEntry(val id: String, val title: String, val path: String? = null)

/** A whole note the page made: a wikilink's new note, or a conflict copy (A303, A306). */
data class PageNote(val id: String, val title: String, val update: String)

/** Messages from the app to the editor page. */
sealed interface ToEditor {
    data class Open(
        val noteId: String,
        val synced: List<StoredUpdate>,
        val pending: List<StoredUpdate>,
        val editable: Boolean,
    ) : ToEditor

    data class Remote(val noteId: String, val update: String) : ToEditor

    /** Send the edits waiting for the page's batch timer now (the app is pausing). */
    data class Flush(val noteId: String) : ToEditor

    /** Close the note; the page sends its last edits, then [FromEditor.Closed]. */
    data class Close(val noteId: String) : ToEditor

    /**
     * Merge these stored edits into one (A289): the open note's pending edits pile up
     * while the phone is offline. The page answers with [FromEditor.Merged].
     */
    data class Compact(val noteId: String, val updates: List<StoredUpdate>) : ToEditor

    /** A button of the formatting bar (A301); [href] goes with [FormatCommand.LINK] only. */
    data class Format(val noteId: String, val command: FormatCommand, val href: String? = null) : ToEditor

    /** Back closes the editor's open menu first (A302). */
    data class Dismiss(val noteId: String) : ToEditor

    /** Gives the note the focus back where its selection was (after a native dialog). */
    data class Focus(val noteId: String) : ToEditor

    /** Puts the caret in the note's title, to rename it from a list (T40 P4, NT10). */
    data class FocusTitle(val noteId: String) : ToEditor

    /** Pictures stored from the photo picker (A304), by their `attachments/…` paths. */
    data class InsertImages(val noteId: String, val paths: List<String>) : ToEditor

    /**
     * Edits kept apart ([edits]) and all they may build on ([base]): the page makes a conflict
     * copy of them (A306), or merges them into [into], the copy already made of earlier edits of
     * the same copy, when that copy still shows exactly those (A309).
     */
    data class CopyConflicts(
        val noteId: String,
        val base: List<StoredUpdate>,
        val edits: List<StoredUpdate>,
        val into: CopyInto? = null,
    ) : ToEditor

    /** The answer to [FromEditor.Attachment] and its bytes: stored on the phone, or not (A311). */
    data class AttachmentStored(val noteId: String, val path: String, val ok: Boolean) : ToEditor

    /** The resolved theme from `/sync/tree` (passed through as it came) and the variant (A305). */
    data class Theme(val theme: JsonObject, val variant: String) : ToEditor

    /**
     * The note column's width (T40 P1, A413): the theme's, or ([full]) the whole screen, from the
     * synced `note.fullWidth` (A501).
     */
    data class Width(val full: Boolean) : ToEditor

    /** What shows under the title (PEN-161): the note's description, when Settings → Note says so. */
    data class UnderTitle(val description: Boolean) : ToEditor

    /**
     * The person's fonts (T51, A944): the synced `font.interface`, `font.note` and `font.noteSize`,
     * each checked by core `fonts.ts`'s rules ([FontSettings]); the page lays them over the theme.
     */
    data class Fonts(val interfaceFont: String, val noteFont: String, val noteSize: Int) : ToEditor

    /**
     * Whether the keyboard is up (T40 P6 review S8): the page opens an inline `#tag` tapped while
     * it is down, the note still focused, as hiding the keyboard leaves it.
     */
    data class Ime(val visible: Boolean) : ToEditor

    /**
     * The theme editor's preview (T40 P1b, A418): the page shows its sample note, read-only, and
     * sends nothing back; [Theme] re-themes it.
     */
    data object Preview : ToEditor

    /** Closes the page's image lightbox (T51, A948): the system back gesture, while it is open. */
    data object CloseLightbox : ToEditor

    /** The phone's notes, newest first, for wikilinks (A303). */
    data class Directory(val notes: List<DirectoryEntry>, val bases: List<BaseDirectoryEntry> = emptyList()) : ToEditor

    /**
     * Make a new, empty note with this id, as the web's New note does (T38): the page builds it
     * (Kotlin never writes Yjs) and answers [FromEditor.Created] with the whole note.
     */
    data class Create(val noteId: String) : ToEditor

    /** Add ([on]) or remove a frontmatter tag on the open note, as the web's tag chips do (T38). */
    data class SetTag(val noteId: String, val tag: String, val on: Boolean) : ToEditor

    /** The open note's description, written by hand in the Info sheet (PEN-161); empty clears it. */
    data class SetDescription(val noteId: String, val text: String) : ToEditor

    /** The open note's own AI Description setting (PEN-161): `inherit`, `on` or `off`. */
    data class SetAiDescription(val noteId: String, val value: String) : ToEditor

    /** Keep Your Description?'s answer (PEN-161): `keep` (Off for the note) or `update`. */
    data class AnswerDescription(val noteId: String, val answer: String) : ToEditor

    /**
     * Sets one of the open note's properties from what was typed in its field (PEN-208 T3): [input]
     * for every type but a list, a list's [items]; an empty field of [propertyType] adds an empty one.
     */
    data class SetProperty(
        val noteId: String,
        val name: String,
        val propertyType: String,
        val input: String,
        val items: List<String> = emptyList(),
    ) : ToEditor

    /** Renames a property, keeping its value and place (PEN-208 T3). */
    data class RenameProperty(val noteId: String, val from: String, val to: String) : ToEditor

    /** Changes a property's type, keeping what of its value it can (PEN-208 T3). */
    data class RetypeProperty(val noteId: String, val name: String, val propertyType: String) : ToEditor

    /** Removes a property (PEN-208 T3). */
    data class RemoveProperty(val noteId: String, val name: String) : ToEditor

    /**
     * Make the daily or weekly note for [day] (or today in [timeZone] when null) from
     * [template], exactly as the web does (T40 P5): the page resolves the period with core's
     * functions (never the phone's zone), builds it with the deterministic `periodicNote` and
     * answers [FromEditor.CreatedPeriodic], so a note made offline needs no server. [at] is
     * when the note is made (epoch ms); the day is read in [timeZone], the synced setting.
     */
    data class CreatePeriodic(
        val kind: PeriodKind,
        /** An explicit calendar day (`2026-10-21`), or null for today in [timeZone]. */
        val day: String?,
        val at: Long,
        /** The synced time zone setting, never the phone's. */
        val timeZone: String,
        /** The synced daily or weekly template. */
        val template: String,
        /**
         * This request's tag (T40 P9, P5 review N7): an error from making it names it, so a
         * waiting screen fails on its own request's error only.
         */
        val request: String? = null,
    ) : ToEditor

    /**
     * The user's key bindings and the app's own commands (T40 P9, PL9, A493): [bindings] are
     * the synced `keys.<id>` lists by command id, as stored (the page applies A90 itself);
     * [app] the commands the app runs on the note's screen now, which the page's dispatcher
     * sends back as [FromEditor.Command].
     */
    data class Keys(val bindings: Map<String, List<String>>, val app: List<String>) : ToEditor

    /** Asks what period the open note is, and what surrounds it (T40 P5, JR4). */
    data class PeriodicNav(val noteId: String) : ToEditor

    /**
     * The answer to [FromEditor.NoteContent] (T40 P7, LK2, LK4, A470): another note's stored
     * updates, opaque here, for headings and embeds; [updates] is empty unless [state] is OK.
     */
    data class NoteContent(val noteId: String, val state: ContentState, val updates: List<StoredUpdate>) : ToEditor

    /** A note the page watches changed on the phone: the page reads it again (T40 P7, A471). */
    data class NoteChanged(val noteId: String) : ToEditor

    /** The answer to [FromEditor.BaseEmbed] (PEN-375): the engine's `baseEmbed` answer, passed on. */
    data class BaseEmbed(val noteId: String, val request: Long, val embed: JsonObject) : ToEditor

    /** The app couldn't show layout [id] over its embed (PEN-375 B6): the embed says [why] instead. */
    data class BaseLayoutFailed(val noteId: String, val id: Long, val why: String) : ToEditor

    /** The phone's notes or bases changed (PEN-375): the page's base embeds ask again. */
    data class BasesChanged(val noteId: String) : ToEditor

    /** Scroll the open note to [heading], as a `[[Note#Heading]]` link does (T40 P7, LK3). */
    data class ShowHeading(val noteId: String, val heading: String) : ToEditor

    /** Go to footnote [index] of the note's `noteInfo` list (PEN-362): its definition, else its reference. */
    data class ShowFootnote(val noteId: String, val index: Int) : ToEditor

    /**
     * The person's line symbols (T44, A747): the synced `symbols.list`, or the defaults. Every
     * open note redraws its margin; no note changes (A741).
     */
    data class Symbols(val symbols: List<LineSymbol>) : ToEditor

    /** The bar's symbol sheet: toggle symbol [index] (its slot, 0–8) on the selection's lines (A740). */
    data class Symbol(val noteId: String, val index: Int) : ToEditor
}

/** One frontmatter field as the web's Info panel shows it (T40 P7, NT23). */
data class InfoField(val key: String, val value: String)

/**
 * One of the note's footnotes as the Footnotes tab lists it (PEN-362): its [number] (null for a
 * definition nothing references), its [label] (null for an inline footnote) and its [text] (null
 * with no definition). [ToEditor.ShowFootnote] names one by its place in the list.
 */
data class InfoFootnote(val number: Int?, val label: String?, val text: String?)

/**
 * One of the note's properties as the Metadata sheet shows it (PEN-208 T3): its name, its type
 * (`text`, `number`, `checkbox`, `date`, `datetime`, `list`, or `other`, read-only), its value as
 * one line of text (a checkbox's `true` or `false`, Other's JSON), a list's [items], and the types
 * a change to would lose its value ([lossy]), so the sheet asks first.
 */
data class InfoProperty(
    val name: String,
    val type: String,
    val text: String,
    val items: List<String> = emptyList(),
    val lossy: List<String> = emptyList(),
)
