package app.penmoss.ui.note

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardCapitalization
import app.penmoss.ui.common.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import app.penmoss.ui.common.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import app.penmoss.ui.common.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.editor.CommentDraft
import app.penmoss.editor.CommentsState
import app.penmoss.editor.NoteComments
import app.penmoss.engine.api.AgentSession
import app.penmoss.engine.api.AgentSessionList
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.bridge.CommentEntry
import app.penmoss.engine.bridge.CommentLimits
import app.penmoss.engine.api.CommentTarget
import app.penmoss.engine.bridge.CommentThread
import app.penmoss.engine.bridge.DeliveryState
import app.penmoss.engine.bridge.ThreadStatus
import app.penmoss.ui.common.roles
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.IOException
import app.penmoss.ui.common.shortWhen
import app.penmoss.ui.open
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.byItsWords

/*
 * The Comments sheet (T48, D40, A770–A784): the note's threads in document order, orphans last,
 * with the web panel's Open and Resolved filter; each thread's quote, its comments with their
 * writers (agents marked ✦), where its delivery to an agent session stands, a reply field,
 * Resolve or Reopen, Send to…, and Delete, which asks first. Send to… lists the Claude Code
 * sessions the notebook's WorkspaceDoc holds (T60, D50, A1065, A1079), as the Mac's does. Ryan
 * edits his own comments and removes any (an agent's removed is its undo, A779); a thread's first
 * comment removed leaves the thread and its replies, saying "Comment removed" (A784). Reached
 * from the note's ⋮ menu, a tapped highlight, or the selection menu's Comment, which opens it
 * with a new thread's composer.
 */

/** What Send to… shows: the sessions the notebook lists (A1060, A1076). */
data class SendToUi(
    /** Null until read. */
    val sessions: AgentSessionList? = null,
    val loading: Boolean = false,
    /** The list could not be read. */
    val problem: String? = null,
)

/** The target Send to… writes for a session (A1060): its writer, its key, its label. */
internal fun targetOf(session: AgentSession): CommentTarget =
    CommentTarget(session.writer, session.key, sessionLabel(session))

internal fun sessionLabel(session: AgentSession): String =
    session.label.ifBlank { session.name.ifBlank { session.key } }.take(CommentLimits.MAX_TARGET_LABEL)

/**
 * A session's row, in the Mac's words: its label, with its name when another of [all] has the same
 * one, and when it was last seen if not running.
 */
internal fun sessionRow(session: AgentSession, now: Long, all: List<AgentSession> = emptyList()): String {
    val label = sessionLabel(session)
    val shared = session.name.isNotBlank() && all.any { it.key != session.key && sessionLabel(it) == label }
    val named = if (shared) "$label · ${session.name}" else label
    return if (session.active) named else "$named (last seen ${shortWhen(session.lastSeen, now)})"
}

/** What Send to… says with no session to offer: how to start one, in the Mac's words (PEN-155). */
internal const val NO_SESSIONS_HINT = "No agent sessions yet: start one with penmoss mcp --channel."

/**
 * Send to…'s list, read from the notebook's engine (A1076). [onListed] has every list read:
 * the sheet hands the sessions to the page for the gone check (A1077).
 */
class SendToModel(
    private val api: NotebookApi,
    private val scope: CoroutineScope,
    private val onListed: (AgentSessionList) -> Unit = {},
) {
    private val _ui = MutableStateFlow(SendToUi())
    val ui: StateFlow<SendToUi> = _ui.asStateFlow()

    fun load() {
        _ui.update { it.copy(loading = true, problem = null) }
        scope.launch {
            val problem = try {
                val listed = api.agentSessions()
                _ui.update { it.copy(sessions = listed) }
                onListed(listed)
                null
            } catch (error: CancellationException) {
                throw error
            } catch (error: ApiException) {
                "Penmoss couldn’t list the agent sessions: ${error.message?.trimEnd('.')}."
            } catch (error: IOException) {
                "Penmoss couldn’t read the notebook’s agent sessions yet. Try again in a moment."
            }
            _ui.update { it.copy(loading = false, problem = problem) }
        }
    }
}

/** The Comments sheet over the note. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CommentsSheet(
    state: CommentsState,
    draft: CommentDraft?,
    /** The note can take comments now (loaded, and not read-only). */
    editable: Boolean,
    sendTo: SendToUi,
    onLoadSendTo: () -> Unit,
    onNewComment: () -> Unit,
    onCancelDraft: () -> Unit,
    onCreate: (body: String, target: CommentTarget?) -> Boolean,
    onSelect: (threadId: String) -> Unit,
    onReply: (threadId: String, body: String) -> Boolean,
    onEdit: (threadId: String, commentId: String, body: String) -> Boolean,
    onDelete: (threadId: String, commentId: String) -> Unit,
    onDeleteThread: (threadId: String) -> Unit,
    onStatus: (threadId: String, status: ThreadStatus) -> Unit,
    onTarget: (threadId: String, target: CommentTarget?) -> Unit,
    onDismiss: () -> Unit,
    now: Long = System.currentTimeMillis(),
    /** The filter first shown: Resolved when the thread asked for is resolved. */
    initialFilter: ThreadStatus = ThreadStatus.OPEN,
    /** The note panel's Comments tab (T51, A936), not a sheet of its own. */
    embedded: Boolean = false,
    /** Add Note Comment (T52 item 5): a thread on the note as a whole, with no passage. */
    onNewNoteComment: () -> Unit = {},
    /** What the comments are on: a note, or a plugin item's kind (“page”). */
    noun: String = "note",
) {
    val nounTitle = noun.replaceFirstChar { it.uppercase() }
    // Full height at once: the sheet is for writing, with the keyboard up.
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var filter by rememberSaveable { mutableStateOf(initialFilter) }
    /** Send to… for the draft (`""`) or a thread (its id), or null when closed. */
    var picking by remember { mutableStateOf<String?>(null) }
    var draftTarget by remember { mutableStateOf<CommentTarget?>(null) }
    val pick = { forThread: String ->
        picking = forThread
        onLoadSendTo()
    }
    /** A thread to delete, waiting for the confirm. */
    var deleting by remember { mutableStateOf<String?>(null) }
    val shown = state.shown(filter)
    val list = rememberLazyListState()
    // The thread picked in the note shows, however many there are before it, as the Mac's list does.
    LaunchedEffect(state.active, filter, state.known) {
        val at = shown.indexOfFirst { it.id == state.active }
        if (at >= 0 && list.layoutInfo.visibleItemsInfo.none { it.key == state.active }) list.animateScrollToItem(ABOVE_THREADS + at)
    }
    SheetOrPanel(embedded, onDismiss, sheet, "commentsSheet") {
        LazyColumn(
            Modifier.fillMaxWidth().navigationBarsPadding().testTag("commentsList"),
            state = list,
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            item {
                Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "Comments",
                        Modifier.weight(1f).padding(vertical = 8.dp).semantics { heading() },
                        style = MaterialTheme.roles.sectionHead,
                    )
                    if (draft == null) {
                        TextButton(onClick = trackedClick("comments.new", onNewComment), enabled = editable, modifier = Modifier.testTag("commentNew")) {
                            Text("New Comment")
                        }
                    }
                }
            }
            // On the note as a whole (T52 item 5), as the web's Comments tab offers it.
            if (draft == null) {
                item {
                    TextButton(
                        onClick = trackedClick("comments.new-note", onNewNoteComment),
                        enabled = editable,
                        modifier = Modifier.padding(start = 12.dp).testTag("commentNewNote"),
                    ) { Text("Add $nounTitle Comment") }
                }
            }
            if (draft != null) {
                item {
                    Composer(
                        draft = draft,
                        noun = noun,
                        target = draftTarget,
                        onSendTo = { pick("") },
                        onCancel = {
                            draftTarget = null
                            onCancelDraft()
                        },
                        onCreate = { body ->
                            val sent = onCreate(body, draftTarget)
                            if (sent) {
                                draftTarget = null
                                filter = ThreadStatus.OPEN
                            }
                            sent
                        },
                    )
                }
            }
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = filter == ThreadStatus.OPEN,
                        onClick = trackedClick("comments.filter.open") { filter = ThreadStatus.OPEN },
                        label = { Text("Open ${state.open}") },
                        modifier = Modifier.testTag("commentsOpen"),
                    )
                    FilterChip(
                        selected = filter == ThreadStatus.RESOLVED,
                        onClick = trackedClick("comments.filter.resolved") { filter = ThreadStatus.RESOLVED },
                        label = { Text("Resolved ${state.resolved}") },
                        modifier = Modifier.testTag("commentsResolved"),
                    )
                }
            }
            if (shown.isEmpty()) {
                item {
                    Text(
                        when {
                            !state.known -> "Opening the note…"
                            filter == ThreadStatus.OPEN && noun != "note" -> "No open comments. Add one on the whole $noun, or on part of it."
                            filter == ThreadStatus.OPEN -> "No open comments. Select text in the note, then Comment, or use New Comment or Add Note Comment."
                            else -> "No resolved comments."
                        },
                        Modifier.padding(horizontal = 24.dp, vertical = 12.dp).testTag("commentsEmpty"),
                        style = MaterialTheme.roles.help,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            items(shown, key = { it.id }) { thread ->
                ThreadCard(
                    thread = thread,
                    noun = noun,
                    active = thread.id == state.active,
                    editable = editable,
                    now = now,
                    onSelect = { onSelect(thread.id) },
                    onReply = { onReply(thread.id, it) },
                    onEdit = { commentId, body -> onEdit(thread.id, commentId, body) },
                    onDelete = { onDelete(thread.id, it) },
                    onDeleteThread = { deleting = thread.id },
                    onStatus = { onStatus(thread.id, it) },
                    onSendTo = { pick(thread.id) },
                )
            }
            item { Spacer(Modifier.height(16.dp)) }
        }
    }
    picking?.let { forThread ->
        val current = if (forThread.isEmpty()) draftTarget else state.threads.firstOrNull { it.id == forThread }?.target
        SendToDialog(
            ui = sendTo,
            current = current,
            // A new thread's first option always says Nobody; only a thread already sent stops.
            sent = forThread.isNotEmpty() && current != null,
            now = now,
            onRetry = onLoadSendTo,
            onPick = { target ->
                picking = null
                if (forThread.isEmpty()) draftTarget = target else onTarget(forThread, target)
            },
            onDismiss = { picking = null },
        )
    }
    deleting?.let { threadId ->
        ConfirmDialog(
            title = "Delete This Thread?",
            body = deleteThreadBody(state.threads.firstOrNull { it.id == threadId }?.comments?.size ?: 1),
            confirmLabel = "Delete",
            confirmEvent = "comments.thread.delete.confirm",
            cancelEvent = "comments.thread.delete.cancel",
            onConfirm = {
                deleting = null
                onDeleteThread(threadId)
            },
            onDismiss = { deleting = null },
            destructive = true,
            confirmTag = "commentDeleteConfirm",
        )
    }
}

/** The sheet's rows before its threads: the heading, the new comment (or Add Note Comment), and the filter. */
private const val ABOVE_THREADS = 3

/** Delete Thread's confirm, in the Mac's words. */
internal fun deleteThreadBody(comments: Int): String =
    "${if (comments == 1) "Its comment is" else "Its $comments comments are"} deleted on every device. To keep them, resolve it instead."

/** What a thread on the note as a whole shows for its quote, in the web's words. */
internal const val NOTE_AS_A_WHOLE = "The note as a whole"

/**
 * A thread's quote, marked at its left as the web's panel shows it; a [note] thread has none
 * (T52 item 5). One on lines or an element of a plugin item's file says its [place] first, and
 * a quote of lines as code (PEN-297 T8).
 */
@Composable
private fun Quote(text: String, orphaned: Boolean, range: Boolean, note: Boolean = false, place: String? = null, noun: String = "note") {
    if (place != null && !note) {
        Column(Modifier.fillMaxWidth().testTag("commentPlace"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                if (orphaned) "$place: the lines this was on were deleted" else place,
                style = MaterialTheme.roles.meta,
                color = if (orphaned) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
            )
            if (text.isNotBlank()) {
                Text(
                    text,
                    style = MaterialTheme.roles.code,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textDecoration = if (orphaned) TextDecoration.LineThrough else null,
                    maxLines = 4,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        return
    }
    Column(Modifier.fillMaxWidth()) {
        if (orphaned && !note) {
            Text(
                "Its text was deleted",
                Modifier.testTag("commentOrphaned"),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.error,
            )
        }
        val shown = when {
            note -> "The $noun as a whole"
            text.isNotBlank() -> text
            range -> "(no text)"
            else -> "At the start of the note"
        }
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(MaterialTheme.colorScheme.primary))
            Text(
                if (!range && !note && text.isNotBlank()) "At: $shown" else shown,
                Modifier.padding(start = 8.dp),
                style = MaterialTheme.roles.help,
                fontStyle = FontStyle.Italic,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 4,
            )
        }
    }
}

/** The new thread's composer: its quote, the comment, and where it is sent. */
@Composable
private fun Composer(
    draft: CommentDraft,
    noun: String,
    target: CommentTarget?,
    onSendTo: () -> Unit,
    onCancel: () -> Unit,
    onCreate: (String) -> Boolean,
) {
    var body by rememberSaveable(draft) { mutableStateOf("") }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp).testTag("commentComposer"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Quote(draft.quote, orphaned = false, range = draft.range, note = draft.note, place = draft.place, noun = noun)
        OutlinedTextField(
            value = body,
            onValueChange = { body = it },
            label = { Text("Comment") },
            modifier = Modifier.fillMaxWidth().heightIn(min = 96.dp).testTag("commentBody"),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        )
        // Send to has its own line: a session's name can be long, and on a phone it squeezed
        // Comment into a narrow column with no label (A1096).
        TextButton(onClick = trackedClick("comments.send-to", onSendTo), modifier = Modifier.testTag("commentDraftSendTo")) {
            Text(
                target?.let { "Send to ${it.label}" } ?: "Send To…",
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = trackedClick("comments.composer.cancel", onCancel), modifier = Modifier.testTag("commentCancel")) { Text("Cancel") }
            Button(
                onClick = trackedClick("comments.new.send") { if (onCreate(body)) body = "" },
                enabled = NoteComments.usable(body) != null,
                modifier = Modifier.testTag("commentCreate"),
            ) { Text("Comment") }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ThreadCard(
    thread: CommentThread,
    noun: String,
    active: Boolean,
    editable: Boolean,
    now: Long,
    onSelect: () -> Unit,
    onReply: (String) -> Boolean,
    onEdit: (commentId: String, body: String) -> Boolean,
    onDelete: (commentId: String) -> Unit,
    onDeleteThread: () -> Unit,
    onStatus: (ThreadStatus) -> Unit,
    onSendTo: () -> Unit,
) {
    var editing by remember(thread.id) { mutableStateOf<String?>(null) }
    var reply by rememberSaveable(thread.id) { mutableStateOf("") }
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp)
            .background(if (active) colors.secondaryContainer else colors.surfaceContainerLow, MaterialTheme.shapes.medium)
            .padding(12.dp)
            .testTag("commentThread-${thread.id}"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // A tap on its quote opens the thread: highlighted in the note, and scrolled to.
        Column(
            Modifier
                .fillMaxWidth()
                .selectable(selected = active, onClick = trackedClick("comments.quote", onSelect), role = Role.Button)
                .testTag("commentQuote-${thread.id}"),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Quote(thread.quote, thread.orphaned, thread.range, thread.note, thread.place, noun)
            // Where it stands with its agent session, while it is open, as the Mac says it.
            NoteComments.deliveryText(thread)?.takeIf { thread.status == ThreadStatus.OPEN }?.let {
                // Not sent: in the error colour.
                val failed = thread.delivery?.state == DeliveryState.FAILED
                Text(
                    it,
                    Modifier.testTag("commentDelivery-${thread.id}"),
                    style = MaterialTheme.roles.meta,
                    color = if (failed) colors.error else colors.primary,
                )
            }
        }
        // Not sent (the session is gone, A1062): pick another, as the Mac offers.
        if (editable && thread.status == ThreadStatus.OPEN && NoteComments.sendAgain(thread)) {
            TextButton(onClick = trackedClick("comments.send-again", onSendTo), modifier = Modifier.testTag("commentSendAgain-${thread.id}")) { Text("Send Again") }
        }
        thread.comments.forEachIndexed { index, comment ->
            if (index > 0) HorizontalDivider()
            CommentItem(
                comment = comment,
                editing = editing == comment.id,
                actions = active && editable,
                // Alone, the first comment is the thread: the thread's Delete (A784).
                canDelete = NoteComments.canRemove(thread, index),
                now = now,
                onStartEdit = { editing = comment.id },
                onEdit = { body ->
                    val done = onEdit(comment.id, body)
                    if (done) editing = null
                    done
                },
                onCancelEdit = { editing = null },
                onDelete = { onDelete(comment.id) },
            )
        }
        if (thread.status == ThreadStatus.RESOLVED) {
            Text(
                "Resolved${thread.resolvedBy?.let { " by ${NoteComments.authorLabel(it)}" }.orEmpty()}${thread.resolvedAt?.let { " · ${shortWhen(it, now)}" }.orEmpty()}",
                style = MaterialTheme.roles.meta,
                color = colors.onSurfaceVariant,
            )
        }
        if (!editable) return@Column
        val open = thread.status == ThreadStatus.OPEN
        if (active && open) {
            OutlinedTextField(
                value = reply,
                onValueChange = { reply = it },
                label = { Text("Reply") },
                modifier = Modifier.fillMaxWidth().testTag("commentReply-${thread.id}"),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
        }
        // On every thread, as the Mac's: one not picked offers Reply, which opens it.
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (active && open) {
                TextButton(
                    onClick = trackedClick("comments.reply.send") { if (onReply(reply)) reply = "" },
                    enabled = NoteComments.usable(reply) != null,
                    modifier = Modifier.testTag("commentSendReply-${thread.id}"),
                ) { Text("Reply") }
            }
            if (open) {
                TextButton(onClick = trackedClick("comments.resolve") { onStatus(ThreadStatus.RESOLVED) }, modifier = Modifier.testTag("commentResolve-${thread.id}")) { Text("Resolve") }
            } else {
                TextButton(onClick = trackedClick("comments.reopen") { onStatus(ThreadStatus.OPEN) }, modifier = Modifier.testTag("commentReopen-${thread.id}")) { Text("Reopen") }
            }
            if (active && open) {
                TextButton(onClick = trackedClick("comments.send-to", onSendTo), modifier = Modifier.testTag("commentSendTo-${thread.id}")) { Text("Send To…") }
            } else if (open) {
                TextButton(onClick = trackedClick("comments.reply", onSelect), modifier = Modifier.testTag("commentStartReply-${thread.id}")) { Text("Reply") }
            }
            // The web's name for it (T39 pass 3, A909).
            TextButton(
                onClick = trackedClick("comments.thread.delete", onDeleteThread),
                modifier = Modifier.testTag("commentDeleteThread-${thread.id}"),
                colors = ButtonDefaults.textButtonColors(contentColor = colors.error),
            ) { Text("Delete Thread") }
        }
    }
}

@Composable
private fun CommentItem(
    comment: CommentEntry,
    editing: Boolean,
    actions: Boolean,
    canDelete: Boolean,
    now: Long,
    onStartEdit: () -> Unit,
    onEdit: (String) -> Boolean,
    onCancelEdit: () -> Unit,
    onDelete: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().testTag("comment-${comment.id}")) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                NoteComments.authorLabel(comment.author),
                Modifier.semantics { if (comment.author.agent) contentDescription = "Agent ${comment.author.label}" },
                style = MaterialTheme.roles.item,
                fontWeight = FontWeight.Medium,
            )
            Text(
                " · ${shortWhen(comment.at, now)}${if (comment.edited != null) " · edited" else ""}",
                style = MaterialTheme.roles.meta,
                color = colors.onSurfaceVariant,
            )
        }
        if (editing) {
            // The caret at the end of the text, to add to it.
            var body by rememberSaveable(comment.id, stateSaver = TextFieldValue.Saver) {
                mutableStateOf(TextFieldValue(comment.body, TextRange(comment.body.length)))
            }
            OutlinedTextField(
                value = body,
                onValueChange = { body = it },
                modifier = Modifier.fillMaxWidth().testTag("commentEditBody-${comment.id}"),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
            Row {
                TextButton(onClick = trackedClick("comments.edit.cancel", onCancelEdit)) { Text("Cancel") }
                TextButton(
                    onClick = trackedClick("comments.edit.save") { onEdit(body.text) },
                    enabled = NoteComments.usable(body.text) != null,
                    modifier = Modifier.testTag("commentSave-${comment.id}"),
                ) { Text("Save") }
            }
        } else if (comment.removed) {
            // A thread's first comment removed (A784): no text, and nothing to do with it.
            Text(
                "Comment removed",
                Modifier.testTag("commentRemoved-${comment.id}"),
                style = MaterialTheme.roles.help,
                fontStyle = FontStyle.Italic,
                color = colors.onSurfaceVariant,
            )
        } else {
            Text(comment.body, Modifier.fillMaxWidth(), style = MaterialTheme.roles.body.byItsWords())
            if (actions) {
                Row {
                    if (NoteComments.canEdit(comment)) {
                        TextButton(onClick = trackedClick("comments.edit", onStartEdit), modifier = Modifier.testTag("commentEdit-${comment.id}")) { Text("Edit") }
                    }
                    if (canDelete) {
                        // An agent's comment removed is its undo (A779).
                        TextButton(onClick = trackedClick("comments.remove", onDelete), modifier = Modifier.testTag("commentDelete-${comment.id}")) {
                            Text(if (comment.author.agent) "Remove" else "Delete")
                        }
                    }
                }
            }
        }
    }
}

/**
 * Send to… (A1065, A1079), as the Mac's picker: Nobody (Stop sending once the thread is sent),
 * then the sessions seen this week, running ones first; one not running says when it was last
 * seen, greyed.
 */
@Composable
internal fun SendToDialog(
    ui: SendToUi,
    current: CommentTarget?,
    /** A thread already sent: its first option is Stop sending (a new thread's is always Nobody). */
    sent: Boolean,
    now: Long,
    onRetry: () -> Unit,
    onPick: (CommentTarget?) -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("sendTo")
    PenmossDialog(
        onDismiss = onDismiss,
        title = "Send To…",
        content = {
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 480.dp).testTag("sendToList")) {
                if (ui.loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
                ui.problem?.let { problem ->
                    item {
                        Column {
                            Text(problem, style = MaterialTheme.roles.body)
                            DialogButton("Try Again", event = "comments.send-to.retry", onClick = onRetry)
                        }
                    }
                }
                item(key = "none") {
                    TargetRow(
                        if (sent) "Stop Sending" else "Nobody",
                        selected = current == null,
                        dimmed = false,
                        tag = "sendToNone",
                        onClick = tracked.done { onPick(null) },
                    )
                }
                val offered = ui.sessions?.offered
                if (offered != null && offered.isEmpty()) {
                    item {
                        Text(
                            NO_SESSIONS_HINT,
                            Modifier.padding(top = 8.dp).testTag("sendToEmpty"),
                            style = MaterialTheme.roles.body,
                        )
                    }
                }
                items(offered.orEmpty(), key = { "session-${it.key}" }) { session ->
                    val selected = current?.writer == session.writer && current.session == session.key
                    TargetRow(sessionRow(session, now, offered.orEmpty()), selected, dimmed = !session.active, tag = "sendTo-${session.key}", onClick = tracked.done { onPick(targetOf(session)) })
                }
            }
        },
        confirm = { DialogButton("Close", event = "dialog.close", onClick = onDismiss) },
    )
}

@Composable
private fun TargetRow(title: String, selected: Boolean, dimmed: Boolean, tag: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClick = trackedClick("comments.send-to.pick", onClick)).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null)
        Text(
            title,
            Modifier.padding(start = 8.dp),
            style = MaterialTheme.roles.rowLabel,
            color = if (dimmed) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
        )
    }
}

