package app.penmoss.git

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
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
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.engine.notes.DeepLinks
import app.penmoss.ui.common.Button
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.FilledTonalButton
import app.penmoss.ui.common.NotebookBadgeView
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.Toggle
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.rememberNow
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.BadgeSettings
import app.penmoss.ui.settings.DescribeNotesDialog
import app.penmoss.ui.settings.GroupTitle
import app.penmoss.ui.settings.Help
import app.penmoss.ui.settings.SectionScreen
import app.penmoss.ui.settings.Segments
import kotlinx.coroutines.launch

/** A notebook page's tabs (PEN-146), as its route names them. */
object NotebookTab {
    const val OVERVIEW = "overview"
    const val SYNC = "sync"
    const val GIT = "git"

    val ALL = listOf(OVERVIEW to "Overview", SYNC to "Sync", GIT to "Git")
}

/** The Notes row's words (PEN-148): how many, or that they are not read yet. */
internal fun noteCountWords(count: Int?): String = when (count) {
    null -> "Not Read Yet"
    else -> noteCount(count)
}

/** The repository as a line: `github.com/me/notes · branch · dir/`. */
internal fun repositoryLine(view: GitNotebookView): String =
    view.repository + (if (view.branch != "main") " · ${view.branch}" else "") + (if (view.dir.isNotEmpty()) " · ${view.dir}/" else "")

/**
 * A notebook's page in Settings (PEN-146; replaces its long card, A883): opened from its own row,
 * under its name, with three tabs. **Overview**: its sync and Sync Now, Open Notebook, whether it
 * is the primary notebook, what waits for the person (notes brought back, copies withheld, deletes
 * for good to confirm) and Remove from This Phone…. **Sync**: what the last sync said, Wi-Fi Only
 * and the cadence. **Git**: its token, Sign Commits and its own commit name and email. Agents are
 * not a tab: Agent Activity is its own screen, across notebooks.
 */
@Composable
fun NotebookPage(
    row: GitRow,
    ui: GitNotebooksUi,
    actions: GitNotebooksActions,
    tab: String,
    onBack: () -> Unit,
    /** The notebook's own Room sync line, when Settings opened over its screens. */
    passText: String? = null,
    /** How many notes it has on this phone; null before they are read (PEN-148). */
    notes: Int? = null,
) {
    val id = row.view.localId
    var shown by rememberSaveable(id) { mutableStateOf(tab) }
    var removing by remember { mutableStateOf(false) }
    var pushingFirst by remember { mutableStateOf(false) }
    SectionScreen(
        row.view.name,
        onBack,
        // Its badge before its name, as the Mac's page heading has it (A1579).
        titleLead = { NotebookBadgeView(row.badge, row.view.name, size = 26.dp, decorative = true) },
    ) {
        if (ui.message != null) {
            Text(
                ui.message,
                Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("gitMessage").semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.error,
            )
            TextButton(onClick = trackedClick("settings.git-notebooks.message.dismiss", actions.onDismissMessage), Modifier.padding(horizontal = 8.dp)) { Text("OK") }
        }
        val index = NotebookTab.ALL.indexOfFirst { it.first == shown }.coerceAtLeast(0)
        PrimaryTabRow(selectedTabIndex = index, modifier = Modifier.testTag("notebookTabs")) {
            NotebookTab.ALL.forEachIndexed { at, (key, label) ->
                Tab(selected = at == index, onClick = trackedClick("settings.git-notebooks.tab") { shown = key }, text = { Text(label) }, modifier = Modifier.testTag("notebookTab-$key"))
            }
        }
        when (NotebookTab.ALL[index].first) {
            NotebookTab.SYNC -> SyncTab(row, ui, actions, passText)
            NotebookTab.GIT -> GitTab(row, ui, actions)
            else -> {
                if (pushingFirst) {
                    Text(
                        "Pushing first. Remove once it says Synced.",
                        Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("gitPushFirstSaid").semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
                OverviewTab(row, ui, actions, notes, onRemove = { removing = true })
            }
        }
    }
    if (removing) {
        RemoveDialog(
            row,
            actions,
            onDismiss = { removing = false },
            onPushFirst = {
                removing = false
                pushingFirst = true
                actions.onSyncNow(id)
            },
            onRemove = {
                removing = false
                pushingFirst = false
                actions.onRemove(id)
            },
        )
    }
}

/** The status, and Sync Now beside it. */
@Composable
private fun StatusRow(row: GitRow, ui: GitNotebooksUi, actions: GitNotebooksActions) {
    val view = row.view
    val busy = ui.busy == view.localId
    ListItem(
        headlineContent = {
            Text(
                gitStatusLine(row.status, view.host, rememberNow()),
                // Synced is not read out as its minutes go by; a sync running, offline or stopped is (as A530).
                Modifier.testTag("gitStatus-${view.localId}").semantics { if (row.status?.phase != "synced") liveRegion = LiveRegionMode.Polite },
                color = if (row.status?.phase == "stopped") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
            )
        },
        supportingContent = { Text(repositoryLine(view)) },
        trailingContent = {
            FilledTonalButton(onClick = trackedClick("settings.git-notebooks.sync-now") { actions.onSyncNow(view.localId) }, enabled = !busy, modifier = Modifier.testTag("gitSync-${view.localId}")) {
                Text(if (busy) "Syncing…" else "Sync Now")
            }
        },
    )
}

/**
 * The notebook's AI Descriptions on its Overview (PEN-161), as the Mac's: Inherit, On or Off for
 * its notes, and Describe Notes Now. Read from its engine; nothing shows until it answers.
 */
@Composable
private fun NotebookAiRow(id: String, name: String, actions: GitNotebooksActions) {
    var value by remember(id) { mutableStateOf<String?>(null) }
    var said by remember(id) { mutableStateOf<String?>(null) }
    var asking by remember(id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(id) { value = actions.aiSetting(id) ?: "inherit" }
    ListItem(
        headlineContent = { Text("AI Descriptions") },
        supportingContent = said?.let { { Text(it, Modifier.testTag("gitAiSaid-$id")) } },
        modifier = Modifier.testTag("gitAi-$id"),
    )
    Segments(
        listOf("inherit" to "Inherit", "on" to "On", "off" to "Off"),
        value ?: "",
        value != null,
        "gitAiMode-$id",
        event = "folder.ai.mode",
    ) { next ->
        value = next
        scope.launch { if (actions.onAiSetting(id, next) == null) said = "Couldn’t change it. Open the notebook and try again." }
    }
    Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
        TextButton(
            onClick = trackedClick("folder.ai.describe-all") { asking = true },
            modifier = Modifier.testTag("gitAiDescribeAll-$id"),
        ) { Text("Describe Notes Now…") }
    }
    if (asking) {
        DescribeNotesDialog(
            name = name,
            ready = actions.aiReady(),
            count = { actions.onDescribeAll(id, true) },
            onStart = {
                asking = false
                scope.launch {
                    said = when (val count = actions.onDescribeAll(id, false)) {
                        null -> "Couldn’t start describing."
                        0 -> "Nothing to describe: every note that’s On has a description."
                        1 -> "Describing 1 note."
                        else -> "Describing $count notes."
                    }
                }
            },
            onDismiss = { asking = false },
        )
    }
}

@Composable
private fun NotebookRelayRow(id: String, actions: GitNotebooksActions) {
    val saved = remember(id) { actions.relayUrl(id).orEmpty() }
    var draft by rememberSaveable(id) { mutableStateOf(saved) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    ListItem(
        headlineContent = { Text("Relay URL") },
        supportingContent = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(
                    value = draft,
                    onValueChange = {
                        draft = it
                        error = null
                    },
                    placeholder = { Text("https://app.penmoss.app") },
                    singleLine = true,
                    isError = error != null,
                    supportingText = error?.let { msg -> { Text(msg) } },
                    modifier = Modifier.fillMaxWidth().testTag("gitRelayUrl-$id"),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(
                        onClick = trackedClick("settings.git-notebooks.relay-url") {
                            val trimmed = draft.trim()
                            if (trimmed.isEmpty()) {
                                actions.onRelayUrl(id, null)
                                draft = ""
                                error = null
                            } else {
                                val normalized = DeepLinks.normalizeRelayUrl(trimmed)
                                if (normalized == null) {
                                    error = "Enter an https:// relay address, such as https://app.penmoss.app."
                                } else {
                                    actions.onRelayUrl(id, normalized)
                                    draft = normalized
                                    error = null
                                }
                            }
                        },
                        modifier = Modifier.testTag("gitRelayUrlSave-$id"),
                    ) { Text("Save") }
                }
            }
        },
        modifier = Modifier.testTag("gitRelay-$id"),
    )
}

@Composable
private fun OverviewTab(row: GitRow, ui: GitNotebooksUi, actions: GitNotebooksActions, notes: Int?, onRemove: () -> Unit) {
    val view = row.view
    val id = view.localId
    var copying by rememberSaveable(id) { mutableStateOf(false) }
    StatusRow(row, ui, actions)
    Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
        Button(onClick = trackedClick("settings.git-notebooks.open") { actions.onOpen(id) }, Modifier.testTag("gitOpen-$id")) { Text("Open Notebook") }
    }
    ListItem(
        headlineContent = { Text("Name") },
        supportingContent = { Text(view.name) },
    )
    // Its badge, right after its name, as the Mac's Overview has it (A1504, A1579).
    BadgeSettings(row.badge, view.notebookId, view.name) { key, value -> actions.onBadge(id, key, value) }
    val primary = ui.journal == id
    // Its notes and Copy Settings…, as the Mac's Overview has them (PEN-148).
    ListItem(
        headlineContent = { Text("Notes") },
        supportingContent = { Text(noteCountWords(notes), Modifier.testTag("gitNoteCount-$id")) },
    )
    NotebookAiRow(id, view.name, actions)
    NotebookRelayRow(id, actions)
    if (ui.rows.size > 1) {
        ListItem(
            headlineContent = { Text("Settings") },
            supportingContent = { Text("Copy from or to other notebooks") },
            trailingContent = { TextButton(onClick = trackedClick("settings.git-notebooks.copy-settings.open") { copying = true }, Modifier.testTag("gitCopySettingsOpen-$id")) { Text("Copy Settings…") } },
        )
    }
    if (copying && ui.rows.size > 1) {
        // The primary's page copies to the others; another's copies the primary's into it, as the Mac's.
        val journal = ui.journal ?: ui.rows.first().view.localId
        CopySettingsDialog(
            ui.rows,
            from = if (primary) id else journal,
            to = if (primary) null else id,
            onCopy = actions.onCopySettings,
        ) { copying = false }
    }
    ListItem(
        headlineContent = { Text("Primary Notebook") },
        supportingContent = { Text(if (primary) "Journal and captures go here" else "Journal and captures go to another notebook") },
        trailingContent = {
            if (primary) PrimaryChip() else TextButton(onClick = trackedClick("settings.git-notebooks.make-primary") { actions.onJournal(id) }, Modifier.testTag("gitMakePrimary-$id")) { Text("Make Primary") }
        },
    )
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        row.recovered?.let { notice -> RecoveryNotice(notice, onSave = { actions.onSaveUnrecovered(id) }) { actions.onDismissRecovery(id) } }
        WithheldNotice(
            row.withheld,
            onSave = { actions.onSaveWithheld(id) },
            onDelete = { actions.onDropWithheld(id, it) },
            onKeep = { actions.onKeepWithheld(id, it) },
        )
        row.oldCopies?.takeIf { it.waiting > 0 }?.let { copies ->
            // Held, never silently (A886): a page that never syncs leaves them waiting here.
            Help(
                "${copies.words().replaceFirstChar { it.uppercase() }}. Android cleared this notebook’s storage on the phone; once a sync reaches the repository, what git lacks of them comes back as notes of their own.",
                Modifier.padding(0.dp).testTag("gitWaiting-$id"),
            )
            TextButton(onClick = trackedClick("settings.git-notebooks.waiting.save") { actions.onSaveUnrecovered(id) }, Modifier.testTag("gitWaitingSave-$id")) { Text("Save Their Text") }
        }
        if (row.status?.code == "purge_unconfirmed" || row.purges != null) Purges(row, actions)
    }
    HorizontalDivider(Modifier.padding(top = 8.dp))
    TextButton(onClick = trackedClick("settings.git-notebooks.remove", onRemove), Modifier.padding(horizontal = 8.dp).testTag("gitRemove-$id")) {
        Text("Remove from This Phone…", color = MaterialTheme.colorScheme.error)
    }
}

@Composable
private fun SyncTab(row: GitRow, ui: GitNotebooksUi, actions: GitNotebooksActions, passText: String?) {
    val view = row.view
    val id = view.localId
    val status = row.status
    StatusRow(row, ui, actions)
    status?.hostMessage?.let { Help("${view.host} said: $it") }
    if (status?.handEdits?.isNotEmpty() == true) Help(handEditsText(status.handEdits))
    if (status?.skipped?.isNotEmpty() == true) {
        Help("Left as they are, unreadable here: ${status.skipped.keys.take(5).joinToString(", ")}${if (status.skipped.size > 5) "…" else ""}")
    }
    if (passText != null) Help("Notes on this phone: ${passText.ifEmpty { "not read yet" }}")
    Toggle("Wi-Fi Only", null, view.wifiOnly, enabled = true, "gitWifi-$id", event = "settings.git-notebooks.wifi-only") {
        actions.onWifiOnly(id, it)
    }
    var push by rememberSaveable(id) { mutableStateOf(view.pushDelayS.toString()) }
    var pull by rememberSaveable(id) { mutableStateOf(view.pullEveryMin.toString()) }
    GroupTitle("How Often")
    Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            push,
            { push = it.filter(Char::isDigit).take(4) },
            Modifier.weight(1f).testTag("gitPush-$id"),
            label = { Text("Push After (Seconds)") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        )
        OutlinedTextField(
            pull,
            { pull = it.filter(Char::isDigit).take(4) },
            Modifier.weight(1f).testTag("gitPull-$id"),
            label = { Text("Pull Every (Minutes)") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        )
    }
    val pushS = push.toIntOrNull()
    val pullMin = pull.toIntOrNull()
    if (pushS != view.pushDelayS || pullMin != view.pullEveryMin) {
        TextButton(
            onClick = trackedClick("settings.git-notebooks.cadence.save") { if (pushS != null && pullMin != null) actions.onCadence(id, pushS, pullMin) },
            enabled = pushS != null && pullMin != null,
            modifier = Modifier.padding(horizontal = 8.dp).testTag("gitCadenceSave-$id"),
        ) { Text("Save the Cadence") }
    }
}

@Composable
private fun GitTab(row: GitRow, ui: GitNotebooksUi, actions: GitNotebooksActions) {
    val view = row.view
    val id = view.localId
    var token by rememberSaveable(id) { mutableStateOf("") }
    GroupTitle("Token")
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        // Added with a GitHub account (PEN-311 item 6): it syncs as that account, no token typed.
        row.account?.let { login ->
            Text(
                "Syncs as $login, the GitHub account it was added with.",
                Modifier.testTag("gitTokenAccount-$id"),
                style = MaterialTheme.roles.body,
            )
        }
        OutlinedTextField(
            token,
            { token = it.trim() },
            Modifier.fillMaxWidth().testTag("gitToken-$id"),
            label = {
                Text(
                    when {
                        row.account != null -> "Personal Access Token (Replaces the Account’s)"
                        view.hasToken -> "Personal Access Token (Saved; Type a New One to Replace It)"
                        else -> "Personal Access Token"
                    },
                )
            },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(onClick = trackedClick("settings.git-notebooks.token.save") { actions.onToken(id, token); token = "" }, enabled = token.isNotEmpty(), modifier = Modifier.testTag("gitTokenSave-$id")) { Text("Save Token") }
            if (view.hasToken && row.account == null) TextButton(onClick = trackedClick("settings.git-notebooks.token.forget") { actions.onToken(id, null) }, Modifier.testTag("gitTokenForget-$id")) { Text("Forget Token") }
        }
    }
    GroupTitle("Commits")
    Toggle(
        "Sign Commits",
        null,
        view.signCommits,
        enabled = true,
        "gitSign-$id",
        event = "settings.git-notebooks.sign-commits",
    ) { actions.onSignCommits(id, it) }
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SigningKey(ui, actions)
        // This notebook's own commit identity (#170 F6): a GitHub no-reply address keeps an email
        // private, and GitHub refuses pushes that would show one it keeps private (GH007).
        var authorName by rememberSaveable(id, view.author) { mutableStateOf(view.author?.name.orEmpty()) }
        var authorEmail by rememberSaveable(id, view.author) { mutableStateOf(view.author?.email.orEmpty()) }
        OutlinedTextField(
            authorName,
            { authorName = it },
            Modifier.fillMaxWidth().testTag("gitAuthorName-$id"),
            label = { Text("Commit Name for This Notebook") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
        )
        OutlinedTextField(
            authorEmail,
            { authorEmail = it.trim() },
            Modifier.fillMaxWidth().testTag("gitAuthorEmail-$id"),
            label = { Text("Commit Email for This Notebook") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
        )
        // Without its own, a notebook on GitHub commits as the account's no-reply address (PEN-399).
        val github = view.github
        if (view.author == null && github != null) {
            Text(
                "Commits as ${github.name} <${github.email}>, your GitHub account’s no-reply address.",
                Modifier.testTag("gitAuthorNow-$id"),
                style = MaterialTheme.roles.body,
            )
        }
        if (authorName != view.author?.name.orEmpty() || authorEmail != view.author?.email.orEmpty()) {
            TextButton(onClick = trackedClick("settings.git-notebooks.author.save") { actions.onAuthor(id, authorName, authorEmail) }, Modifier.testTag("gitAuthorSave-$id")) {
                Text("Save the Commit Name and Email")
            }
        }
    }
}

/**
 * Remove from This Phone… asks first (A913): what goes and what is lost, Room's unsent edits
 * counted with the engine's changes, and Push First while anything may not be pushed.
 */
@Composable
private fun RemoveDialog(row: GitRow, actions: GitNotebooksActions, onDismiss: () -> Unit, onPushFirst: () -> Unit, onRemove: () -> Unit) {
    var counted by remember(row.view.localId) { mutableStateOf<Int?>(null) }
    LaunchedEffect(row.view.localId) { counted = actions.unpushed(row.view.localId) }
    val pending = counted ?: row.status?.pending?.size?.takeIf { it > 0 }
    val old = row.oldCopies?.takeIf { it.total > 0 }
    val tracked = rememberTrackedDialog("confirm")
    PenmossDialog(
        onDismiss = onDismiss,
        title = "Remove ${row.view.name}?",
        content = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Its clone and its notes on this phone go; the repository keeps them. " + when {
                        pending == null -> "Changes not pushed yet, if any, are lost."
                        pending == 0 && old == null -> "Everything here is pushed."
                        pending == 0 -> ""
                        pending == 1 -> "1 change not pushed yet is lost."
                        else -> "$pending changes not pushed yet are lost."
                    } + (old?.let { " Lost too: ${it.words()}." } ?: "") + " The phone asks for your fingerprint, face or screen lock first.",
                    Modifier.testTag("gitRemoveWords"),
                )
                if (old != null) {
                    DialogButton("Save Their Text First", event = "settings.git-notebooks.remove.save-text", onClick = { actions.onSaveUnrecovered(row.view.localId) }, modifier = Modifier.testTag("gitRemoveSave"))
                }
            }
        },
        confirm = {
            // Changes not pushed (or not known yet): Push First, as on the Mac (T39 pass 3 review, A913).
            val unpushed = pending != 0
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (unpushed) DialogButton("Push First", event = "settings.git-notebooks.remove.push-first", onClick = onPushFirst, modifier = Modifier.testTag("gitRemovePushFirst"))
                DialogButton(if (unpushed) "Remove Anyway" else "Remove", event = if (unpushed) "settings.git-notebooks.remove.anyway" else "settings.git-notebooks.remove.confirm", onClick = tracked.done(onRemove), modifier = Modifier.testTag("gitRemoveConfirm"), destructive = true)
            }
        },
        // "Keep It", as the Mac's Remove asks (GitNotebooksSettings).
        dismiss = { DialogButton("Keep It", event = "settings.git-notebooks.remove.keep", onClick = onDismiss) },
    )
}
