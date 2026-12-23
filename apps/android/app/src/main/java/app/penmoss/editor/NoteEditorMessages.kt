package app.penmoss.editor

import app.penmoss.analytics.recordPageClick
import app.penmoss.data.BASE_KIND
import app.penmoss.data.UpdateEntity
import app.penmoss.data.isPluginKind
import app.penmoss.data.noteKind
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.CommentFromEditor
import app.penmoss.engine.bridge.ComposerFromEditor
import app.penmoss.engine.bridge.DrawingFromEditor
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.ParityFromEditor
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.log.PenmossLog
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Incoming editor-page message dispatch for [NoteEditorController], split by message family
 * (PEN-412): lifecycle & creation, document & formatting state, and navigation / sub-features.
 */
internal fun NoteEditorController.dispatchPageMessage(message: FromEditor) {
    when (message) {
        FromEditor.Ready,
        is FromEditor.Created,
        is FromEditor.CreatedPeriodic,
        is FromEditor.Opened,
        is FromEditor.Closed,
        is FromEditor.Unsupported,
        is FromEditor.Error,
        -> handleLifecycleMessage(message)

        is FromEditor.Update,
        is FromEditor.Merged,
        is FromEditor.Title,
        is FromEditor.Tags,
        is FromEditor.Text,
        is FromEditor.NoteInfo,
        is FromEditor.PeriodicNav,
        is FromEditor.State,
        is FromEditor.Attachment,
        is FromEditor.NewNote,
        is FromEditor.Notice,
        -> handleDocumentMessage(message)

        else -> handleNavigationAndFeatureMessage(message)
    }
}

private fun NoteEditorController.handleLifecycleMessage(message: FromEditor) {
    when (message) {
        FromEditor.Ready -> onPageReady()
        is FromEditor.Created -> onCreatedMessage(message)
        is FromEditor.CreatedPeriodic -> onCreatedPeriodicMessage(message)
        is FromEditor.Opened -> onOpenedMessage(message)
        is FromEditor.Closed -> if (message.noteId == noteId) closing?.complete(Unit)
        is FromEditor.Unsupported -> mutableState.update {
            it.copy(readOnly = true, message = "This note has content a newer Penmoss wrote; it shows read-only.")
        }
        is FromEditor.Error -> onErrorMessage(message)
        else -> Unit
    }
}

private fun NoteEditorController.onPageReady() {
    // A page says `ready` once, so a second one is a new page (reloaded) that holds
    // nothing: it gets the note again (T39 review), and opens sent to the page before
    // it will never be answered.
    val again = openStarted
    if (again) {
        openEpochs.clear()
        publishHeld()
        tools.pageReloaded()
        comments.pageReloaded()
    }
    pageReady = true
    pageAlive = true
    keys?.let { send(BridgeProtocol.encode(it)) }
    if (awaitingCreate) requestCreate()
    if (awaitingPeriodic) requestPeriodicSoon()
    openIfReady(again)
}

private fun NoteEditorController.onCreatedMessage(message: FromEditor.Created) {
    val req = create ?: return
    if (message.noteId != noteId || !awaitingCreate) return
    awaitingCreate = false
    scope.launch {
        // Stored once whatever happens to the page; a note stored already is left as it is.
        if (store.periodic.addLocalNote(message.note, req.folderId)) {
            sync.noteEdited(noteId)
            onCreated()
        } else if (!store.editor.holds(noteId)) {
            // A row with no content under this id (a note deleted for good, its edits
            // kept apart): never opened as an empty document with no identity.
            mutableState.update { it.copy(phase = EditorUiState.Phase.UNAVAILABLE, message = "The note could not be made.") }
            return@launch
        }
        contentReady = true
        openIfReady()
    }
}

private fun NoteEditorController.onCreatedPeriodicMessage(message: FromEditor.CreatedPeriodic) {
    if (!awaitingPeriodic || periodic == null) return
    awaitingPeriodic = false
    scope.launch {
        // Stored once whatever happens to the page; a note stored already is left as
        // it is (Today twice offline makes one note). Either way it opens now.
        val held = store.periodic.heldElsewhere(message.note.id, message.kind.wire, message.period)
        if (held != null) {
            onPeriodicMade(held)
            return@launch
        }
        val made = store.periodic.addPeriodicNote(
            message.note,
            message.kind.wire,
            message.period,
            message.kind.wire,
            message.date,
        )
        if (made) sync.noteEdited(message.note.id)
        onPeriodicMade(message.note.id)
    }
}

private fun NoteEditorController.onOpenedMessage(message: FromEditor.Opened) {
    if (message.noteId != noteId) return
    // Edits from here on are made on the copy this open sent. Any the page sent
    // before (its last edits of a copy a restore replaced) kept the old epoch.
    if (openEpochs.isNotEmpty()) editorEpoch = openEpochs.removeFirst()
    compacting = false
    publishHeld()
    mutableState.update { it.copy(phase = EditorUiState.Phase.READY, title = message.title) }
    if (waitingPictures.isNotEmpty()) {
        send(BridgeProtocol.encode(ToEditor.InsertImages(noteId, waitingPictures.toList())))
        waitingPictures.clear()
    }
    files.opened()
    scope.launch {
        message.compacted?.let { store.editor.compact(noteId, it, UpdateEntity.SYNCED) }
        message.compactedPending?.let { store.editor.compact(noteId, it, UpdateEntity.PENDING) }
    }
    // What period the open note is, for the row under its top bar (T40 P5, JR4).
    requestPeriodicNav()
    // A link to a heading opened this screen (T40 P7, LK3): the page scrolls to it.
    if (heading != null && !headingShown) {
        headingShown = true
        send(BridgeProtocol.encode(ToEditor.ShowHeading(noteId, heading)))
    }
}

private fun NoteEditorController.onErrorMessage(message: FromEditor.Error) {
    PenmossLog.warn(NoteEditorController.TAG, "Editor page: ${message.message}")
    onPageError(message.message)
    // The period's note could not be made (T40 P5): say so instead of loading. Only the
    // error of the request asked last ends the wait; any other error leaves it waiting
    // (T40 P9, P5 review N7): the page answers each request, or says why it could not.
    if (awaitingPeriodic) {
        if (message.request != null && message.request == periodicRequest) {
            awaitingPeriodic = false
            mutableState.update { it.copy(phase = EditorUiState.Phase.UNAVAILABLE, message = "The note could not be made.") }
        }
        return
    }
    if (message.noteId == noteId) {
        when {
            compacting -> compacting = false
            // An open the page could not do: it never says `opened`, so its epoch
            // must not be taken for the next one's.
            openEpochs.isNotEmpty() -> {
                openEpochs.removeFirst()
                publishHeld()
            }
        }
    }
    if (!opened) {
        mutableState.update { it.copy(phase = EditorUiState.Phase.UNAVAILABLE, message = "The note could not be opened.") }
    }
}

private fun NoteEditorController.handleDocumentMessage(message: FromEditor) {
    when (message) {
        is FromEditor.Tags -> if (message.noteId == noteId) {
            mutableTags.value = message.tags
            // A tag added here joins the suggestions once the page has set it (not if it refused).
            val set = adding.filter { it in message.tags }
            if (set.isNotEmpty()) {
                adding.removeAll(set.toSet())
                scope.launch { set.forEach { store.index.rememberTag(it) } }
            }
        }
        // This phone's own tags and in-memory plain text from the editor page (A1997): tags update
        // the tag browser at once; plain text stays in memory only for feedback counting/redaction.
        is FromEditor.Text -> if (message.noteId == noteId) {
            latestPlainText = message.text
            latestHeadings = message.headings
            openEditors?.setPlainText(this, noteId, message.text)
            scope.launch { store.index.savePageTags(noteId, message.tags) }
        }
        is FromEditor.NoteInfo -> if (message.noteId == noteId) {
            mutableInfo.value = message
            val kind = noteKind(message.kind)
            scope.launch {
                // The phone's own links show in backlinks before the server indexes them (A473). A plugin's
                // item's are in its files, which only the engine reads, so its page reports none.
                if (!isPluginKind(kind)) store.index.setOwnLinks(noteId, message.links, message.unresolved)
                // A base or plugin item opened while Room still holds `note` switches to its own screen.
                if (kind == BASE_KIND || isPluginKind(kind)) store.editor.repairKindFromNote(noteId, kind)
            }
        }
        is FromEditor.PeriodicNav -> if (message.noteId == noteId) {
            mutablePeriodicNav.value = message.nav
        }
        is FromEditor.Update -> onUpdateMessage(message)
        is FromEditor.Merged -> if (message.noteId == noteId) {
            scope.launch {
                store.editor.compact(noteId, message.compacted, UpdateEntity.PENDING)
                compacting = false
            }
        }
        is FromEditor.Title -> if (message.noteId == noteId) {
            mutableState.update { it.copy(title = message.title) }
            scope.launch { store.editor.setLocalTitle(noteId, message.title) }
        }
        is FromEditor.State -> if (message.noteId == noteId) {
            mutableFormat.value = FormatState(
                message.active.toSet(),
                message.canUndo,
                message.canRedo,
                message.canIndent,
                message.canOutdent,
                message.href,
                message.menu,
                message.inTable,
                message.inCode,
                message.canMoveUp,
                message.canMoveDown,
                message.canTurnInto,
                message.inTitle,
                message.symbols.toSet(),
                message.canSymbol,
                message.actions,
            )
        }
        is FromEditor.Attachment -> if (message.noteId == noteId) {
            awaitingBytes = message
            files.pictureMessage()
        }
        is FromEditor.NewNote -> if (message.noteId == noteId) {
            scope.launch {
                // Filed beside the note its link is in, as the web app does (T16); where that
                // one will be filed, when it was made here too and is not filed yet.
                val source = store.editor.note(noteId)
                val folder = source?.folderId ?: source?.fileIn?.takeIf { source.toFile }
                if (store.periodic.addLocalNote(message.note, folder)) sync.noteEdited(message.note.id)
            }
        }
        is FromEditor.Notice -> if (message.noteId == noteId) mutableNotices.tryEmit(message.message)
        else -> Unit
    }
}

private fun NoteEditorController.onUpdateMessage(message: FromEditor.Update) {
    if (message.noteId != noteId) return
    val epoch = editorEpoch
    // Held until stored: a copy of the edits kept apart from this copy waits for it.
    storing[epoch] = (storing[epoch] ?: 0) + 1
    publishHeld()
    scope.launch {
        try {
            store.editor.addPending(noteId, message.update, epoch)
        } finally {
            val left = (storing[epoch] ?: 1) - 1
            if (left == 0) storing.remove(epoch) else storing[epoch] = left
            publishHeld()
        }
        sync.noteEdited(noteId)
        compactIfLong()
    }
}

private fun NoteEditorController.handleNavigationAndFeatureMessage(message: FromEditor) {
    when (message) {
        is FromEditor.OpenNote -> when {
            // A link into this note (T40 P7 review S4): scroll, as the web's NoteView does,
            // rather than a second screen of the same note.
            message.noteId == noteId -> message.heading?.let { send(BridgeProtocol.encode(ToEditor.ShowHeading(noteId, it))) }
            else -> onOpenAt?.invoke(message.noteId, message.heading) ?: onOpenNote(message.noteId)
        }
        is FromEditor.OpenTag -> if (message.noteId == noteId) onOpenTag(message.tag)
        is FromEditor.OpenDay -> if (message.noteId == noteId) onOpenDay(message.day)
        // How far down the note is (PEN-175): only for the note shown, checked by the bridge
        // and again by the catalogue; nothing else about the note goes with it.
        is FromEditor.Scroll -> if (message.noteId == noteId) usage.take(message)
        // Session detail (PEN-177): the page's note event, for the note shown only, with the
        // note's and its folder's refs, which only the app can make; the catalogue checks it.
        is FromEditor.Usage -> if (message.noteId == noteId) usage.take(message)
        // A key for one of the app's commands (T40 P9): only those the screen said it runs.
        is FromEditor.Command -> if (keys?.app?.contains(message.id) == true && (message.noteId == null || message.noteId == noteId)) {
            onCommand(message.id)
        }
        // A tracked control in the note was used (PEN-175): recorded under the Mac's id, only
        // one the catalogue lists.
        is FromEditor.Click -> recordPageClick(message.id, message.state)
        is ParityFromEditor.File -> {
            if (message.noteId == noteId) awaitingBytes = null
            files.onMessage(message)
        }
        is ParityFromEditor.FileInfo, is ParityFromEditor.OpenFile -> files.onMessage(message)
        is ParityFromEditor -> tools.onMessage(message)
        is CommentFromEditor -> comments.onMessage(message)
        is DrawingFromEditor.SceneWanted -> files.scene(message)
        // Handled by sibling listeners (NoteScreenModel, EditorPageServices, LinkedNotes, LinkedBases, NoteComposer).
        is FromEditor.Lightbox,
        is FromEditor.ConflictCopy,
        is FromEditor.CopyFailed,
        is ComposerFromEditor,
        is DrawingFromEditor.Shown,
        is FromEditor.NoteContent,
        is FromEditor.WatchNote,
        is FromEditor.BaseEmbed,
        is FromEditor.BaseLayout,
        is FromEditor.BaseLayoutGone,
        -> Unit
        else -> Unit
    }
}
