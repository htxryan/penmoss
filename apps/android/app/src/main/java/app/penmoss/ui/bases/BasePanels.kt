package app.penmoss.ui.bases

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.editor.NoteComments
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.CommentFromEditor
import app.penmoss.engine.bridge.CommentToEditor
import app.penmoss.engine.bridge.DraftSource
import app.penmoss.ui.common.Items
import app.penmoss.ui.note.ID_ROW
import app.penmoss.ui.note.InfoRow
import app.penmoss.ui.note.InfoSheet
import app.penmoss.ui.note.NoteCommentsSheet
import app.penmoss.ui.note.editedLabel
import app.penmoss.ui.note.folderLabel
import app.penmoss.ui.note.notebookRow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/**
 * A base's Comments (PEN-311 item 11): the note's Comments sheet, its threads on the base as a
 * whole. No editor page shows a base, so the git engine lists them and makes each change the
 * sheet asks for; an agent reads and answers them as a note's.
 */
@Composable
internal fun BaseCommentsSheet(graph: NotebookGraph, baseId: String, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val comments = remember(baseId) { baseComments(graph, baseId, scope) }
    // Read again as the base changes, so an agent's reply that syncs in shows on the open sheet (A2034).
    LaunchedEffect(comments) { graph.store.editor.observeNote(baseId).distinctUntilChanged().collect { comments.refresh() } }
    NoteCommentsSheet(graph, baseId, comments.sheet, editable = true, onDismiss = onDismiss)
}

/** The sheet's [NoteComments], its messages carried to the git engine in place of an editor page. */
internal class BaseComments(val sheet: NoteComments, val refresh: suspend () -> Unit)

private fun baseComments(graph: NotebookGraph, baseId: String, scope: CoroutineScope): BaseComments {
    lateinit var sheet: NoteComments
    var active: String? = null
    val show = { reply: JsonObject ->
        val message = buildJsonObject {
            put("v", 1)
            put("type", "comments")
            put("noteId", baseId)
            put("open", reply["open"] ?: JsonPrimitive(0))
            put("active", active?.let(::JsonPrimitive) ?: JsonNull)
            put("threads", reply["threads"] ?: JsonArray(emptyList()))
        }
        (BridgeProtocol.decodeFromEditor(message.toString()) as? CommentFromEditor)?.let(sheet::onMessage)
        Unit
    }
    val change = { body: JsonObject ->
        scope.launch { attempt { graph.api.changeBaseComments(baseId, body) }.onSuccess(show) }
    }
    sheet = NoteComments(
        noteId = baseId,
        send = { raw ->
            when (val message = BridgeProtocol.decodeToEditor(raw) as? CommentToEditor) {
                // A thread on the base as a whole: the composer opens at once.
                is CommentToEditor.Draft -> if (message.from == DraftSource.NOTE) {
                    sheet.onMessage(CommentFromEditor.Draft(baseId, quote = "", range = false, note = true))
                }
                is CommentToEditor.Create -> change(
                    buildJsonObject {
                        put("op", "create")
                        put("body", message.body)
                        message.target?.let { target ->
                            putJsonObject("target") {
                                put("writer", target.writer)
                                put("session", target.session)
                                put("label", target.label)
                            }
                        }
                    },
                )
                is CommentToEditor.Reply -> change(buildJsonObject { put("op", "reply"); put("threadId", message.threadId); put("body", message.body) })
                is CommentToEditor.Edit -> change(
                    buildJsonObject { put("op", "edit"); put("threadId", message.threadId); put("commentId", message.commentId); put("body", message.body) },
                )
                is CommentToEditor.Delete -> change(buildJsonObject { put("op", "delete"); put("threadId", message.threadId); put("commentId", message.commentId) })
                is CommentToEditor.DeleteThread -> change(buildJsonObject { put("op", "delete"); put("threadId", message.threadId) })
                is CommentToEditor.Status -> change(buildJsonObject { put("op", "status"); put("threadId", message.threadId); put("status", message.status.wire) })
                is CommentToEditor.Target -> change(
                    buildJsonObject {
                        put("op", "target")
                        put("threadId", message.threadId)
                        val target = message.target
                        if (target == null) {
                            put("target", JsonNull)
                        } else {
                            putJsonObject("target") {
                                put("writer", target.writer)
                                put("session", target.session)
                                put("label", target.label)
                            }
                        }
                    },
                )
                is CommentToEditor.Active -> {
                    active = message.threadId
                    scope.launch { attempt { graph.api.baseThreads(baseId) }.onSuccess(show) }
                }
                // Sessions gone a week fail their deliveries in the editor page, which a base has not.
                is CommentToEditor.Sessions, null -> Unit
            }
        },
        showing = { true },
        notify = {},
    )
    return BaseComments(sheet) { attempt { graph.api.baseThreads(baseId) }.onSuccess(show) }
}

/** A base's Metadata (PEN-311 item 11): its notebook, its folder, when it was edited, and its id. */
@Composable
internal fun BaseInfoSheet(graph: NotebookGraph, baseId: String, onDismiss: () -> Unit) {
    val entity by remember(baseId) { graph.store.editor.observeNote(baseId) }.collectAsStateWithLifecycle(null)
    val folders by remember { graph.store.folders.observeFolders() }.collectAsStateWithLifecycle(emptyList())
    val path = Items.folderPath(folders, entity?.folderId).map { it.name }
    InfoSheet(
        rows = listOf(
            InfoRow("Folder", folderLabel(path)),
            InfoRow("Edited", editedLabel(entity?.updatedAt)),
            InfoRow(ID_ROW, baseId),
        ),
        notebook = notebookRow(graph),
        onDismiss = onDismiss,
        base = true,
    )
}
