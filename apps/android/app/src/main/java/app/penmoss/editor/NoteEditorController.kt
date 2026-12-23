package app.penmoss.editor

import androidx.annotation.VisibleForTesting
import app.penmoss.data.FileStore
import app.penmoss.data.FoldStore
import app.penmoss.data.NoteStore
import app.penmoss.data.PictureRefused
import app.penmoss.data.PictureStore
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.FormatCommand
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.engine.bridge.PluginActionOffer
import app.penmoss.engine.bridge.PropertiesCore
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.bridge.WebPictureMode
import app.penmoss.log.PenmossLog
import app.penmoss.sync.NoteSync
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

data class EditorUiState(
    val phase: Phase = Phase.LOADING,
    val title: String = "",
    val message: String? = null,
    /** The note holds content this version cannot edit (A158): shown read-only. */
    val readOnly: Boolean = false,
    /** The note is not on the phone and could not be fetched: the screen offers Try again (T39). */
    val canRetry: Boolean = false,
) {
    enum class Phase { LOADING, READY, UNAVAILABLE, GONE }
}

/** What the formatting bar shows (A301), as the page last reported it. */
data class FormatState(
    val active: Set<FormatCommand> = emptySet(),
    val canUndo: Boolean = false,
    val canRedo: Boolean = false,
    val canIndent: Boolean = false,
    val canOutdent: Boolean = false,
    val href: String? = null,
    /** A menu of the editor's is open: Back closes it first (A302). */
    val menu: Boolean = false,
    /** The caret is in a table: the bar shows its cell, row and column buttons (T40 P8, ED6). */
    val inTable: Boolean = false,
    /** The caret is in a code block: Indent and Outdent indent its lines (ED7). */
    val inCode: Boolean = false,
    /** What the Block menu can do with the block holding the caret (ED5). */
    val canMoveUp: Boolean = false,
    val canMoveDown: Boolean = false,
    val canTurnInto: Boolean = false,
    /** The caret is in the title: the bar goes, since its buttons act on the text (T39 pass 3, A554). */
    val inTitle: Boolean = false,
    /** The symbol slots every selected line has (T44, A747), ticked in the symbol sheet. */
    val symbols: Set<Int> = emptySet(),
    /** A selected line may carry a symbol: the bar's Symbol button works. */
    val canSymbol: Boolean = false,
    /** The plugins' editor actions that apply at the caret, listed in the Block menu (PEN-367). */
    val actions: List<PluginActionOffer> = emptyList(),
)

/**
 * A note to make on this phone as it opens (T38): New note, filed in [folderId] (null: the top
 * level); [templateId] the template it is made from (PEN-363), filled in once the note shows.
 */
data class NewNoteRequest(val folderId: String?, val templateId: String? = null)

/**
 * A daily or weekly note to make on this phone as it opens (T40 P5): Today, This week, the
 * Journal calendar and the period row all open one. [day] is an explicit calendar day, or null
 * for today in the synced time zone setting (never the phone's zone); the page resolves the
 * period and answers with the note, which the app stores and files through the daily intent.
 */
data class PeriodicNoteRequest(val kind: PeriodKind, val day: String?)

/**
 * One open note (T32, A282): it hands the editor page the note's stored
 * updates, stores every edit the page makes as pending and has it synced,
 * and passes what the server sends back to the page. Kotlin moves the bytes;
 * the page's Yjs document is the only thing that reads them.
 *
 * Incoming bridge message families live in `NoteEditorMessages.kt`; open,
 * compaction, periodic creation, and sync-exchange handling live in
 * `NoteEditorLifecycle.kt` (PEN-412).
 */
class NoteEditorController(
    val noteId: String,
    internal val store: NoteStore,
    internal val sync: NoteSync,
    internal val scope: CoroutineScope,
    /** Posts one JSON message to the page. */
    internal val send: (String) -> Unit,
    internal val onOpenNote: (String) -> Unit,
    private val pollMs: Long = POLL_MS,
    /** Where pasted and picked pictures are stored (A304); without it, they are refused. */
    private val pictures: PictureStore? = null,
    /** Told which copies of the note this editor may still send edits of (A309). */
    internal val openEditors: OpenEditors? = null,
    /**
     * New note (T38): the page makes the note with this id when the phone does not hold it yet,
     * offline too, and the app stores it to upload and file in the folder asked for.
     */
    internal val create: NewNoteRequest? = null,
    /** A note [create] asked for was stored: sync soon, so it is filed where it belongs. */
    internal val onCreated: () -> Unit = {},
    /**
     * A daily or weekly note (T40 P5): the page makes it with the synced time zone and
     * template when the phone does not hold it yet, offline too, and the app stores it to
     * upload and file through the daily intent. A note held already is just opened.
     */
    internal val periodic: PeriodicNoteRequest? = null,
    /** The note [periodic] asked for is stored (or was held): open it. */
    internal val onPeriodicMade: (id: String) -> Unit = {},
    /** The page reported an error: kept for feedback's Recent errors (T49, A791). */
    internal val onPageError: (String) -> Unit = {},
    /** Where the note's toggles are kept on this phone (T40 P8, ED8). */
    folds: FoldStore? = null,
    /** Where files dropped, pasted or picked are kept (T40 P8, ED12); without it, they are refused. */
    files: FileStore? = null,
    /** How pictures from web addresses show in a note opened now (ED13); null: not at all. */
    webPictures: (() -> WebPictureMode)? = null,
    /**
     * A link followed to a heading (`[[Note#Heading]]`, T40 P7, LK3): the note and the heading,
     * or null for the note's top. Without it, links open by [onOpenNote].
     */
    internal val onOpenAt: ((noteId: String, heading: String?) -> Unit)? = null,
    /** A link to a day no note has yet was followed (PEN-367): the journal's daily note opens. */
    internal val onOpenDay: (day: String) -> Unit = {},
    /** The heading this screen opens the note at (T40 P7, LK3): scrolled to once it shows. */
    internal val heading: String? = null,
    /** A `#tag` in the note was tapped while reading, or Ctrl-tapped (T40 P6, TG5): its notes. */
    internal val onOpenTag: (String) -> Unit = {},
    /**
     * How long Today or This week waits for the page to make the note before saying it could
     * not (T40 P9 review S8): a page that cannot read the request cannot name it in its error.
     */
    internal val periodicWaitMs: Long = PERIODIC_WAIT_MS,
    /**
     * A thread was sent to an agent session (T60, A1078), and the page's update for it is stored:
     * the notebook syncs now, skipping the push delay.
     */
    private val onCommentSent: () -> Unit = {},
    /** The salt of the notebook's derived ids (A820), which the period's note is named with. */
    internal val periodicSalt: suspend () -> String = { "" },
) {
    internal val mutableState = MutableStateFlow(EditorUiState())
    val state: StateFlow<EditorUiState> = mutableState.asStateFlow()

    internal val mutableFormat = MutableStateFlow(FormatState())

    /** What the formatting bar shows (A301). */
    val format: StateFlow<FormatState> = mutableFormat.asStateFlow()

    internal val mutableNotices = MutableSharedFlow<String>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Short messages for the person: a picture that could not be added, a link refused. */
    val notices: SharedFlow<String> = mutableNotices.asSharedFlow()

    /** Copy, paste as plain text, the source, the + sheet, the Block menu, folds, counts (T40 P8). */
    val tools = NoteTools(noteId, send, scope, folds, showing = { opened }, notify = { mutableNotices.tryEmit(it) })

    /** Files through the app and pictures from web addresses (T40 P8, ED12, ED13). */
    val files = NoteFiles(
        noteId,
        send,
        scope,
        files,
        webPictures,
        // As for pictures: not while reloading, or reopening on a restored copy.
        showing = { showsNote },
        notify = { mutableNotices.tryEmit(it) },
    )

    /** The note's comment threads (T48): the Comments sheet's list, and its changes, through the page. */
    val comments = NoteComments(noteId, send, showing = { opened }, notify = { mutableNotices.tryEmit(it) }, onSent = { commentSent() })

    /** What the page says of the note's use (PEN-177), recorded while the screen shows it. */
    internal val usage = NoteUsage(noteId)

    private fun commentSent() {
        scope.launch {
            withTimeoutOrNull(CLOSE_TIMEOUT_MS) {
                while (storing.isNotEmpty()) delay(FLUSH_QUIET_MS)
            }
            onCommentSent()
        }
    }

    internal val mutableTags = MutableStateFlow<List<String>?>(null)

    /** Tags sent to the page to add, until it says the note has them. */
    internal val adding: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /**
     * The note's frontmatter tags as the page reads them (T38), sorted; null until it has said.
     * Inline `#tags` stay in the text, as on the web (A188).
     */
    val tags: StateFlow<List<String>?> = mutableTags.asStateFlow()

    /** The page is to make the note (T38): asked once it is ready, and again if it reloads first. */
    internal var awaitingCreate = false

    /** The page is to make the period's note (T40 P5): asked once it is ready, and again if it reloads first. */
    internal var awaitingPeriodic = false

    /** The synced settings a periodic note is made with (T40 P5): read once, when asked. */
    internal var periodicSettings: NoteStore.SettingsState? = null

    internal val mutablePeriodicNav = MutableStateFlow<FromEditor.PeriodicNavData?>(null)

    /** The open note's period and neighbours, for the row under its top bar (T40 P5, JR4). */
    val periodicNav: StateFlow<FromEditor.PeriodicNavData?> = mutablePeriodicNav.asStateFlow()

    /** The tag of the `createPeriodic` asked last (T40 P9, P5 review N7): only its error ends the wait. */
    internal var periodicRequest: String? = null
    internal var periodicRequests = 0

    /** The key bindings and app commands the page dispatches (T40 P9, A493); sent again to a reloaded page. */
    internal var keys: ToEditor.Keys? = null

    /**
     * One of the app's commands, from a key the page's dispatcher took (T40 P9, PL9, A493): only
     * ids sent in [keys] reach it; the screen runs its own handler for the id, or nothing.
     */
    var onCommand: (String) -> Unit = {}

    /** The period row was asked of the page: asked once, since a note's period never changes. */
    internal var navAsked = false

    internal val mutableInfo = MutableStateFlow<FromEditor.NoteInfo?>(null)

    /** The latest plain text and headings reported by the open editor page (in-memory only, A1997). */
    @Volatile
    internal var latestPlainText: String? = null

    @Volatile
    internal var latestHeadings: String? = null

    /** The open note's details for the Info sheet as the page reads them (T40 P7, NT23): when it
     * was made, its kind and period, its frontmatter, and the notes it links to. Null until said.
     */
    val info: StateFlow<FromEditor.NoteInfo?> = mutableInfo.asStateFlow()

    /** The heading asked for was scrolled to (once: a reopen after a restore keeps the place). */
    internal var headingShown = false

    /** A picture's message, waiting for its bytes, which come next (A304). */
    internal var awaitingBytes: FromEditor.Attachment? = null

    internal var pageReady = false
    internal var contentReady = false

    internal var opened = false
    internal var openStarted = false

    /** Between reading the stored content and sending it: exchanges meanwhile are held (S7). */
    internal var opening = false

    /** For tests: an open has read, or is reading, the stored note and not sent it yet. */
    @VisibleForTesting
    val isOpening: Boolean get() = opening

    /** For tests: the phone holds the note, so it opens as soon as the page is ready. */
    @VisibleForTesting
    val isContentReady: Boolean get() = contentReady
    internal val heldRemotes = mutableListOf<String>()
    internal var resetWhileOpening = false

    /** The epoch of each `open` sent, until the page says `opened` (A291). */
    internal val openEpochs = ArrayDeque<String?>()

    /**
     * Whether the page shows the note, for what goes in at its selection (picked files and
     * pictures): an open was sent, and none is being read or waits for `opened`. A reloaded page's
     * open is under way from its `ready` on, before its epoch is known (PEN-145): a file picked
     * then went to a page that held nothing.
     */
    private val showsNote: Boolean get() = opened && !opening && openEpochs.isEmpty()

    /** The epoch of the copy the page is editing: its edits are stored against it. */
    internal var editorEpoch: String? = null

    /** Edits being stored, by the epoch they are stored against (A309). */
    internal val storing = mutableMapOf<String?, Int>()

    /** Pictures picked while the page was not showing the note: inserted once it is. */
    internal val waitingPictures = mutableListOf<String>()
    internal var pageAlive = false
    internal var compacting = false
    internal var compactRequested = false
    internal var closing: CompletableDeferred<Unit>? = null
    internal val jobs = mutableListOf<Job>()

    /** The note is not on the phone and could not be fetched: [retry] (or sync bringing it) opens it. */
    internal var missing = false

    init {
        jobs += scope.launch { load() }
        jobs += scope.launch {
            sync.exchanges.filter { it.noteId == noteId }.collect(::onExchange)
        }
        // Other devices' changes while the note is open (no WebSocket on Android yet, A286), only
        // while the app is in front (A327). Left in the background with the note on screen, the
        // background runs bring them, through the same feed.
        jobs += scope.launch {
            while (true) {
                delay(pollMs)
                if (!sync.foreground.value) {
                    // Coming back to the front syncs everything anyway: the next check is a period later.
                    sync.foreground.first { it }
                    continue
                }
                if (opened) sync.refreshNote(noteId)
            }
        }
    }

    /** Reads the note, fetching it when the phone does not hold it, and opens it once the page is ready. */
    private suspend fun load() {
        val row = store.editor.note(noteId)
        row?.title?.let { title -> mutableState.update { it.copy(title = title) } }
        // The folder session detail names by its ref (PEN-177); null at the top level.
        usage.folder = row?.folderId
        // The period's note: made by the page with the synced time zone and template (T40 P5),
        // offline too; a note held already is just opened (the page rebuilds the same bytes).
        if (periodic != null) {
            awaitingPeriodic = true
            if (pageReady) requestPeriodicSoon()
            return
        }
        // New note: made by the page, offline too, unless an earlier start already stored it.
        if (create != null && !store.editor.holds(noteId)) {
            awaitingCreate = true
            if (pageReady) requestCreate()
            return
        }
        if (!store.editor.holds(noteId)) sync.syncNote(noteId)
        if (!store.editor.holds(noteId)) {
            val gone = store.editor.note(noteId)?.gone == true
            missing = !gone
            mutableState.value = EditorUiState(
                if (gone) EditorUiState.Phase.GONE else EditorUiState.Phase.UNAVAILABLE,
                mutableState.value.title,
                if (gone) GONE_MESSAGE else MISSING_MESSAGE,
                canRetry = !gone,
            )
            return
        }
        contentReady = true
        openIfReady()
    }

    /**
     * Tries again to fetch a note the phone did not hold (T39): back online, the screen opens
     * it without leaving. Does nothing unless the note was missing.
     */
    fun retry() {
        if (!missing) return
        missing = false
        mutableState.update { it.copy(phase = EditorUiState.Phase.LOADING, message = null, canRetry = false) }
        jobs += scope.launch { load() }
    }

    /** A message from the page. */
    fun onPageMessage(raw: String) {
        val message = BridgeProtocol.decodeFromEditor(raw)
        if (message == null) {
            PenmossLog.warn(TAG, "Unreadable message from the editor page")
            return
        }
        dispatchPageMessage(message)
    }

    /**
     * A picture's bytes from the page (A304): those of the `attachment` message just before,
     * stored if they are what its path names, and uploaded when the phone can.
     */
    fun onPageBytes(bytes: ByteArray) {
        if (files.onBytes(bytes)) return
        val picture = awaitingBytes ?: return
        awaitingBytes = null
        val store = pictures
        if (bytes.size.toLong() != picture.size || store == null) {
            stored(picture.path, ok = false)
            return
        }
        scope.launch {
            // The page inserts the picture only once it is stored here (A311).
            val path = try {
                store.addFromPage(picture.path, bytes, noteId)
            } catch (_: IOException) {
                null
            }
            stored(picture.path, ok = path != null)
        }
    }

    private fun stored(path: String, ok: Boolean) {
        send(BridgeProtocol.encode(ToEditor.AttachmentStored(noteId, path, ok)))
    }

    /** A button of the formatting bar (A301). */
    fun format(command: FormatCommand, href: String? = null) {
        if (!opened) return
        val link = if (command == FormatCommand.LINK) href.orEmpty() else null
        send(BridgeProtocol.encode(ToEditor.Format(noteId, command, link)))
    }

    /** The symbol sheet (T44, A747): toggle symbol [index] on the selected lines, one undo step. */
    fun toggleSymbol(index: Int) {
        if (opened) send(BridgeProtocol.encode(ToEditor.Symbol(noteId, index)))
    }

    /** Back with one of the editor's menus open: close the menu (A302). */
    fun dismissMenu() {
        if (opened) send(BridgeProtocol.encode(ToEditor.Dismiss(noteId)))
    }

    /** The note takes the focus back after a native dialog. */
    fun refocus() {
        if (opened) send(BridgeProtocol.encode(ToEditor.Focus(noteId)))
    }

    /** The Footnotes tab's row [index] (PEN-362): the page puts the caret on that footnote. */
    fun showFootnote(index: Int) {
        if (opened) send(BridgeProtocol.encode(ToEditor.ShowFootnote(noteId, index)))
    }

    /** Rename from a list (T40 P4, NT10): the caret goes in the note's title. */
    fun focusTitle() {
        if (opened) send(BridgeProtocol.encode(ToEditor.FocusTitle(noteId)))
    }

    /**
     * Pictures from the photo picker (A304): stored on the phone first, then inserted at the
     * selection, so a note written offline keeps them and they upload later.
     */
    suspend fun insertPictures(pictures: List<ByteArray>) {
        val store = this.pictures ?: return
        val paths = mutableListOf<String>()
        for (bytes in pictures) {
            try {
                paths += store.add(bytes, noteId)
            } catch (refused: PictureRefused) {
                mutableNotices.tryEmit(refused.message ?: "The picture could not be added.")
            } catch (_: IOException) {
                mutableNotices.tryEmit("The picture could not be stored on this phone.")
            }
        }
        if (paths.isEmpty()) return
        // Not showing the note (reloading, or reopening on a restored copy): inserted once it is.
        if (showsNote) send(BridgeProtocol.encode(ToEditor.InsertImages(noteId, paths)))
        else waitingPictures += paths
    }

    /**
     * Adds ([on]) or removes a frontmatter tag (T38). The page changes the note's document, as
     * the web's tag chips do, and the change is stored and synced as any edit is, offline too.
     * Not sent while the note is still opening, nor when it is read-only.
     */
    fun setTag(tag: String, on: Boolean): TagChange {
        val current = mutableState.value
        if (current.readOnly) return TagChange.READ_ONLY
        if (!opened || current.phase != EditorUiState.Phase.READY) return TagChange.OPENING
        if (on) adding += tag else adding -= tag
        send(BridgeProtocol.encode(ToEditor.SetTag(noteId, tag, on)))
        return TagChange.SENT
    }

    /** What [setTag] did. */
    enum class TagChange { SENT, OPENING, READ_ONLY }

    /**
     * The Info sheet's description and AI Description (PEN-161): the page changes the note's
     * document, and noteInfo follows. Not sent while the note opens, nor when it is read-only.
     */
    fun describe(message: ToEditor): TagChange {
        val current = mutableState.value
        if (current.readOnly) return TagChange.READ_ONLY
        if (!opened || current.phase != EditorUiState.Phase.READY) return TagChange.OPENING
        send(BridgeProtocol.encode(message))
        return TagChange.SENT
    }

    fun setDescription(text: String) = describe(ToEditor.SetDescription(noteId, text.take(BridgeProtocol.MAX_DESCRIPTION_CHARS)))

    fun setAiDescription(value: String) = describe(ToEditor.SetAiDescription(noteId, value))

    fun answerDescription(keep: Boolean) = describe(ToEditor.AnswerDescription(noteId, if (keep) "keep" else "update"))

    /**
     * The Metadata sheet's Properties (PEN-208 T3), as [describe]: the page sets, renames,
     * retypes or removes one on the note's document, says why when it can't, and noteInfo follows.
     */
    fun setProperty(name: String, type: String, input: String, items: List<String> = emptyList()) =
        describe(ToEditor.SetProperty(noteId, name, type, input.take(PropertiesCore.VALUE_MAX), items))

    fun renameProperty(from: String, to: String) = describe(ToEditor.RenameProperty(noteId, from, to))

    fun retypeProperty(name: String, type: String) = describe(ToEditor.RetypeProperty(noteId, name, type))

    fun removeProperty(name: String) = describe(ToEditor.RemoveProperty(noteId, name))

    /** Tells the person something about the note (a picture the phone could not read). */
    fun notify(message: String) {
        mutableNotices.tryEmit(message)
    }

    /** The note screen was resumed ([shown]) or paused (PEN-177): see [NoteUsage.shown]. */
    fun screenShown(shown: Boolean) = usage.shown(shown)

    /** The app is pausing: have the page send the edits it is batching. */
    fun flush() {
        if (opened) send(BridgeProtocol.encode(ToEditor.Flush(noteId)))
    }

    /**
     * Flushes the page's batched edits and waits until they are stored (T40 P3b, NT18–NT20):
     * history actions (restore, revert, save now) must include the phone's last edits.
     */
    suspend fun flushAndWait() {
        if (!opened) return
        send(BridgeProtocol.encode(ToEditor.Flush(noteId)))
        withTimeoutOrNull(CLOSE_TIMEOUT_MS) {
            var quiet = 0
            var reflushed = false
            while (quiet < FLUSH_QUIET_CHECKS) {
                delay(FLUSH_QUIET_MS)
                if (storing.isNotEmpty()) {
                    quiet = 0
                    reflushed = false
                } else if (!reflushed) {
                    send(BridgeProtocol.encode(ToEditor.Flush(noteId)))
                    reflushed = true
                    quiet++
                } else {
                    quiet++
                }
            }
        }
    }

    /** A block's Done is being saved over the note (PEN-296 T5): closing waits for it. */
    @Volatile
    var blockSaving = false

    /**
     * Closes the note: the page sends its last edits and says `closed`, waited
     * for (up to a second) so they are stored before the WebView goes away.
     */
    suspend fun close(): Boolean {
        var clean = !openStarted || !pageAlive
        if (opened) {
            val done = CompletableDeferred<Unit>()
            closing = done
            send(BridgeProtocol.encode(ToEditor.Close(noteId)))
            val wait = if (blockSaving) BLOCK_SAVE_CLOSE_TIMEOUT_MS else CLOSE_TIMEOUT_MS
            clean = withTimeoutOrNull(wait) { done.await() } != null
        }
        opened = false
        pageAlive = false
        latestPlainText = null
        latestHeadings = null
        openEditors?.clearPlainText(this)
        jobs.forEach { it.cancel() }
        publishHeld()
        usage.end()
        return clean
    }

    /** The editor's renderer crashed or was killed: the stored edits are safe; the page is not. */
    fun pageGone() {
        opened = false
        pageReady = false
        pageAlive = false
        latestPlainText = null
        latestHeadings = null
        openEditors?.clearPlainText(this)
        openEpochs.clear()
        publishHeld()
        mutableState.value = EditorUiState(
            EditorUiState.Phase.UNAVAILABLE,
            mutableState.value.title,
            "The editor stopped. Go back and open the note again; your stored edits are kept.",
        )
    }

    /** Tells [OpenEditors] which copies this editor may still send edits of (A309). */
    internal fun publishHeld() {
        val registry = openEditors ?: return
        val epochs = buildSet {
            addAll(storing.keys)
            if (pageAlive && (opened || openStarted)) {
                add(editorEpoch)
                addAll(openEpochs)
            }
        }
        registry.set(this, noteId, epochs)
    }

    /**
     * The user's key bindings and the commands this screen runs (T40 P9, A493), for the page's
     * dispatcher: sent now when the page is ready, again whenever they change and to a page that
     * reloads. Unchanged, nothing is sent.
     */
    fun keys(bindings: Map<String, List<String>>, app: List<String>) {
        val next = ToEditor.Keys(bindings, app.sorted())
        if (next == keys) return
        keys = next
        if (pageReady) send(BridgeProtocol.encode(next))
    }

    companion object {
        const val POLL_MS = 10_000L

        /** Far longer than the page takes to make a period's note, even on a slow phone. */
        const val PERIODIC_WAIT_MS = 20_000L
        const val CLOSE_TIMEOUT_MS = 1_000L

        /** How long a closing note waits while a block's Done saves: the page's 10 s, and a little more. */
        const val BLOCK_SAVE_CLOSE_TIMEOUT_MS = 11_000L

        /** Between quiescence checks while waiting for a flush to be stored. */
        const val FLUSH_QUIET_MS = 50L

        /** Consecutive quiet checks before the flush wait ends (about 250 ms; T40 P3b fixup). */
        const val FLUSH_QUIET_CHECKS = 5

        /** Pending edits of the open note before the page merges them (A289). */
        const val COMPACT_AT = 32
        internal const val TAG = "PenmossEditor"
        internal const val GONE_MESSAGE = "This note was deleted for good."
        internal const val MISSING_MESSAGE =
            "This note isn’t on this phone. It may have been deleted for good, or not have synced yet."
    }
}
