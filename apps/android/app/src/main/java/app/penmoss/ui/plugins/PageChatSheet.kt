package app.penmoss.ui.plugins

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.trackedClick
import app.penmoss.editor.NoteComments
import app.penmoss.engine.api.CommentTarget
import app.penmoss.engine.bridge.CommentThread
import app.penmoss.engine.bridge.DraftSource
import app.penmoss.engine.bridge.ThreadStatus
import app.penmoss.ui.common.Button
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.shortWhen
import app.penmoss.ui.note.SendToDialog
import app.penmoss.ui.note.SendToModel
import app.penmoss.ui.note.SheetOrPanel

/** The page's chat now: its newest open thread on the page as a whole that is sent to a session. */
internal fun chatThread(threads: List<CommentThread>): CommentThread? =
    threads.filter { it.status == ThreadStatus.OPEN && it.note && it.target != null }.maxByOrNull { it.created }

/**
 * A page's Chat on the phone (PEN-333), the Mac's Chat tab: a conversation about the page with a
 * Claude Code session. It is the page's newest open thread on the page as a whole sent to a
 * session (Comments lists the same), drawn as a chat: Send To picks the session, each message is a
 * reply, and New Chat resolves it to start again.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PageChatSheet(
    graph: NotebookGraph,
    pageId: String,
    comments: NoteComments,
    initialDraft: String? = null,
    onDismiss: () -> Unit,
) {
    val state by comments.state.collectAsStateWithLifecycle()
    val draft by comments.draft.collectAsStateWithLifecycle()
    val chat = chatThread(state.threads)
    val scope = rememberCoroutineScope()
    val sendTo = remember(pageId) { SendToModel(graph.api, scope) }
    val sendToUi by sendTo.ui.collectAsStateWithLifecycle()
    var target by remember { mutableStateOf<CommentTarget?>(null) }
    var picking by remember { mutableStateOf(false) }
    var body by rememberSaveable(initialDraft) { mutableStateOf(initialDraft.orEmpty()) }
    /** The first message of a new chat, while the page makes its thread on the page as a whole. */
    var pending by remember { mutableStateOf<Pair<String, CommentTarget>?>(null) }
    LaunchedEffect(draft, pending) {
        val waiting = pending ?: return@LaunchedEffect
        if (draft?.note == true && comments.create(waiting.first, waiting.second)) pending = null
    }
    val shownTarget = chat?.target ?: target
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    SheetOrPanel(false, onDismiss, sheet, "pageChatSheet", dialog = "pageChat") {
        SheetTitle("Chat")
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(
                onClick = trackedClick("comments.send-to") {
                    picking = true
                    sendTo.load()
                },
                modifier = Modifier.weight(1f).testTag("pageChatSendTo"),
            ) {
                Text(shownTarget?.let { "Send to ${it.label}" } ?: "Send To…", maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (chat != null) {
                TextButton(
                    onClick = trackedClick("page.chat.new") { comments.setStatus(chat.id, ThreadStatus.RESOLVED) },
                    modifier = Modifier.testTag("pageChatNew"),
                ) { Text("New Chat") }
            }
        }
        val messages = chat?.comments?.filterNot { it.removed }.orEmpty()
        if (messages.isEmpty()) {
            Text(
                "Ask a Claude Code session to change this page. It answers here.",
                Modifier.padding(horizontal = 24.dp, vertical = 12.dp).testTag("pageChatEmpty"),
                style = MaterialTheme.roles.body,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            val now = System.currentTimeMillis()
            LazyColumn(
                Modifier.fillMaxWidth().heightIn(max = 420.dp).padding(horizontal = 16.dp).testTag("pageChatList"),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(messages, key = { it.id }) { message ->
                    val mine = !message.author.agent
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                        Surface(
                            color = if (mine) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh,
                            shape = MaterialTheme.shapes.medium,
                            modifier = Modifier.widthIn(max = 320.dp).testTag("pageChatMessage").semantics {
                                stateDescription = if (mine) "device" else "agent"
                            },
                        ) {
                            Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                                Text(
                                    "${if (mine) "" else "✦ "}${NoteComments.authorLabel(message.author)} · ${shortWhen(message.at, now)}",
                                    style = MaterialTheme.roles.meta,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Text(message.body, style = MaterialTheme.roles.body)
                            }
                        }
                    }
                }
            }
        }
        chat?.let { NoteComments.deliveryText(it) }?.let { delivery ->
            Text(
                delivery,
                Modifier.padding(horizontal = 24.dp, vertical = 4.dp).testTag("pageChatDelivery"),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (shownTarget != null) {
            Column(
                Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 24.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = body,
                    onValueChange = { body = it },
                    label = { Text("Message") },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 72.dp).testTag("pageChatBody"),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    Button(
                        onClick = trackedClick("page.chat.send") {
                            val text = NoteComments.usable(body) ?: return@trackedClick
                            if (chat != null) {
                                if (comments.reply(chat.id, text)) body = ""
                            } else {
                                pending = text to shownTarget
                                comments.startDraft(DraftSource.NOTE)
                                body = ""
                            }
                        },
                        enabled = NoteComments.usable(body) != null && pending == null,
                        modifier = Modifier.testTag("pageChatSend"),
                    ) { Text("Send") }
                }
            }
        } else if (!initialDraft.isNullOrBlank()) {
            Text(
                "Pick a session above in Send To… to send your message.",
                Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 24.dp, vertical = 12.dp).testTag("pageChatDraftHint"),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    if (picking) {
        SendToDialog(
            ui = sendToUi,
            current = shownTarget,
            sent = chat != null,
            now = System.currentTimeMillis(),
            onRetry = sendTo::load,
            onPick = { picked ->
                picking = false
                if (chat != null) comments.setTarget(chat.id, picked) else target = picked
            },
            onDismiss = { picking = false },
        )
    }
}
