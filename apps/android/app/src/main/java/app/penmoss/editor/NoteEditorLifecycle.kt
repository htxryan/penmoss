package app.penmoss.editor

import app.penmoss.data.NoteStore
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.settings.SettingKeys
import app.penmoss.engine.sync.ExchangeResult
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Open, compaction, periodic-note creation, and sync-exchange lifecycle helpers for
 * [NoteEditorController] (PEN-412).
 */
internal suspend fun NoteEditorController.compactIfLong() {
    // An edit stored while another check runs asks that check to look again.
    compactRequested = true
    if (compacting || !opened) return
    // Claimed before the first suspension: one check, and one `compact`, at a time.
    compacting = true
    while (compactRequested) {
        compactRequested = false
        if (store.editor.pendingCount(noteId) < NoteEditorController.COMPACT_AT) continue
        val pending = store.editor.pending(noteId).filter { it.epoch == editorEpoch }
        if (pending.size >= NoteEditorController.COMPACT_AT) {
            // `compacting` stays set until the page answers.
            send(BridgeProtocol.encode(ToEditor.Compact(noteId, pending)))
            return
        }
    }
    compacting = false
}

internal fun NoteEditorController.requestCreate() {
    jobs += scope.launch { send(BridgeProtocol.encode(ToEditor.Create(noteId))) }
}

/** Asks the page for the period's note with the synced time zone and template (T40 P5). */
internal fun NoteEditorController.requestPeriodicSoon() {
    jobs += scope.launch {
        val settings = periodicSettings ?: store.settings.settingsNow().also { periodicSettings = it }
        // Never guessed: under another salt this would be a second note for the day.
        val salt = attempt { periodicSalt() }.getOrElse {
            awaitingPeriodic = false
            periodicFailed()
            return@launch
        }
        requestPeriodic(settings, salt, store.periodic.purged())
    }
}

private fun NoteEditorController.periodicFailed() =
    mutableState.update { it.copy(phase = EditorUiState.Phase.UNAVAILABLE, message = "The note could not be made.") }

private fun NoteEditorController.requestPeriodic(state: NoteStore.SettingsState, salt: String, purged: List<String>) {
    val request = periodic ?: return
    val templateKey = if (request.kind == PeriodKind.DAILY) {
        SettingKeys.DAILY_TEMPLATE
    } else {
        SettingKeys.WEEKLY_TEMPLATE
    }
    val tag = "p-${++periodicRequests}"
    periodicRequest = tag
    send(
        BridgeProtocol.encode(
            ToEditor.CreatePeriodic(
                request.kind,
                request.day,
                System.currentTimeMillis(),
                state.settings.timeZone,
                state.settings.templateOrDefault(templateKey),
                tag,
                salt,
                purged,
            ),
        ),
    )
    jobs += scope.launch {
        delay(periodicWaitMs)
        if (awaitingPeriodic && periodicRequest == tag) {
            awaitingPeriodic = false
            periodicFailed()
        }
    }
}

/** Asks the page what period the open note is, once: a note's period never changes (T40 P5). */
internal fun NoteEditorController.requestPeriodicNav() {
    if (navAsked) return
    navAsked = true
    send(BridgeProtocol.encode(ToEditor.PeriodicNav(noteId)))
}

/** Sends the note to the page once both are ready; `again` reopens it (after a restore). */
internal fun NoteEditorController.openIfReady(again: Boolean = false) {
    if (!pageReady || !contentReady || (openStarted && !again)) return
    if (opening) {
        // Already reading: open again with what is stored once this open is sent.
        resetWhileOpening = resetWhileOpening || again
        return
    }
    openStarted = true
    opening = true
    heldRemotes.clear()
    scope.launch {
        val content = store.editor.editorContent(noteId)
        // Opened here: Recent and Ctrl+E rank it by this (T40 P6, FD7).
        store.editor.markOpened(noteId)
        openEpochs.addLast(content.epoch)
        publishHeld()
        // Toggles open as this phone left them (T40 P8, ED8): the page reads them as it opens.
        tools.sendFolds()
        files.beforeOpen()
        send(BridgeProtocol.encode(ToEditor.Open(noteId, content.synced, content.pending, editable = true)))
        // What the server sent while the content was read may not be in it: the page gets
        // it now. An update it already holds changes nothing (Yjs merges are idempotent).
        heldRemotes.forEach { send(BridgeProtocol.encode(ToEditor.Remote(noteId, it))) }
        heldRemotes.clear()
        opening = false
        opened = true
        if (resetWhileOpening) {
            resetWhileOpening = false
            openIfReady(again = true)
        }
    }
}

internal fun NoteEditorController.onExchange(result: ExchangeResult) {
    when (result.kind) {
        ExchangeResult.Kind.APPLIED -> {
            // A pass brought the note this screen could not fetch: open it now (T39).
            if (missing) {
                retry()
                return
            }
            // A note opened before it had an epoch (made on this phone): its edits from
            // now on are of the copy the server just named, so a restore keeps them apart.
            if (editorEpoch == null && openEpochs.isEmpty() && opened && result.epoch != null) {
                editorEpoch = result.epoch
                publishHeld()
            }
            val update = result.append ?: return
            when {
                opening -> heldRemotes += update
                opened -> send(BridgeProtocol.encode(ToEditor.Remote(noteId, update)))
            }
        }
        // The server was restored (A1735): the page reopens on its copy; this device's
        // edits since are kept apart, not merged.
        ExchangeResult.Kind.RESET -> {
            mutableState.update { it.copy(message = "Penmoss restored this note in its notebook; your recent edits here are kept apart.") }
            when {
                opening -> {
                    heldRemotes.clear()
                    resetWhileOpening = true
                }
                opened -> openIfReady(again = true)
            }
        }
        ExchangeResult.Kind.GONE -> mutableState.value = EditorUiState(
            EditorUiState.Phase.GONE,
            mutableState.value.title,
            NoteEditorController.GONE_MESSAGE,
        )
        ExchangeResult.Kind.RETRY -> Unit
    }
}
