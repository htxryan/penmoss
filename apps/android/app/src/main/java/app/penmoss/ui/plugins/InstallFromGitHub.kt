package app.penmoss.ui.plugins

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.PluginPreview
import app.penmoss.engine.attempt
import app.penmoss.git.firstrun.BrowseResult
import app.penmoss.git.firstrun.GitHubBrowse
import app.penmoss.git.firstrun.GitHubRepo
import app.penmoss.search.Fuzzy
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.timeAgo
import app.penmoss.ui.settings.Help

/**
 * What Install from GitHub needs on the phone (PEN-296 T9): GitHub's API (its token stays here),
 * and the notebook's engine page, which reads the archive with the web's own code and puts the
 * plugin in the notebook.
 */
internal class PluginInstaller(
    val browse: GitHubBrowse,
    val plugins: GitHubPlugins,
    val token: () -> String?,
    val preview: suspend (GitHubPlugins.Archive) -> PluginPreview,
    val install: suspend (GitHubPlugins.Archive, PluginPreview) -> Unit,
)

private sealed interface Stage {
    data object Pick : Stage
    data class Loading(val repo: String) : Stage
    data class Failed(val repo: String, val message: String) : Stage
    class Ready(val repo: String, val archive: GitHubPlugins.Archive, val preview: PluginPreview) : Stage
}

private fun sizeWords(bytes: Long) =
    if (bytes < 1024 * 1024) "${maxOf(1, Math.round(bytes / 1024.0))} KB" else String.format(java.util.Locale.ROOT, "%.1f MB", bytes / 1048576.0)

/**
 * Install from GitHub… and Update… (PEN-296 T9), the Mac's dialog on the phone: pick one of your
 * repositories or paste an address; Penmoss takes its latest release's `penmoss-plugin.zip`, else
 * its default branch, at most 20 MB, says what it adds and may reach, and puts it in the notebook,
 * off on each device until turned on there. [repo] starts at one repository's plugin (Update…).
 */
/** The plugin Update… started from: its repository, id and name. */
internal data class Updating(val repo: String, val id: String, val name: String)

@Composable
internal fun InstallFromGitHub(
    installer: PluginInstaller,
    updating: Updating?,
    // The screen's own scope installs it, and calls done once it's in (or failed): the dialog
    // stays until then, with a spinner (PEN-339).
    onInstall: (GitHubPlugins.Archive, PluginPreview, done: () -> Unit) -> Unit,
    onDismiss: () -> Unit,
) {
    var stage by remember { mutableStateOf<Stage>(updating?.let { Stage.Loading(it.repo) } ?: Stage.Pick) }
    val current = stage
    LaunchedEffect(current) {
        if (current !is Stage.Loading) return@LaunchedEffect
        val token = installer.token()
        stage = when (val offer = installer.plugins.offer(token, current.repo)) {
            is GitHubPlugins.Answer.Failed -> Stage.Failed(current.repo, offer.message)
            is GitHubPlugins.Answer.Ok -> when (val got = installer.plugins.download(token, offer.value)) {
                is GitHubPlugins.Answer.Failed -> Stage.Failed(current.repo, got.message)
                is GitHubPlugins.Answer.Ok -> attempt { installer.preview(got.value) }.fold(
                    onSuccess = { preview ->
                        // Update… found the repository holds another plugin now: never an update.
                        if (updating != null && preview.id != updating.id) {
                            Stage.Failed(current.repo, "github.com/${got.value.origin.repo} now holds ${preview.name} (${preview.id}), not ${updating.name}. Remove ${updating.name}, then install it.")
                        } else {
                            Stage.Ready(current.repo, got.value, preview)
                        }
                    },
                    onFailure = { Stage.Failed(current.repo, it.message ?: "It couldn’t be read.") },
                )
            }
        }
    }
    when (current) {
        Stage.Pick -> RepoPicker(installer, onPick = { stage = Stage.Loading(it) }, onDismiss = onDismiss)
        is Stage.Loading, is Stage.Failed -> {
            val tracked = rememberTrackedDialog("pluginInstallConfirm")
            PenmossDialog(
                title = updating?.let { "Update ${it.name}" } ?: "Install from GitHub",
                onDismiss = onDismiss,
                modifier = Modifier.testTag("pluginInstallLoading"),
                dismiss = { DialogButton("Cancel", event = "plugin.install.cancel", onClick = onDismiss) },
                confirm = {
                    DialogButton(
                        "Try Again",
                        event = "plugin.install.try-again",
                        enabled = current is Stage.Failed,
                        onClick = tracked.done { if (current is Stage.Failed) stage = Stage.Loading(current.repo) },
                    )
                },
            ) {
                if (current is Stage.Failed) {
                    Text(current.message, Modifier.testTag("pluginInstallProblem"), color = MaterialTheme.colorScheme.error)
                } else {
                    Text("Getting the plugin from ${(current as Stage.Loading).repo}…", Modifier.testTag("pluginInstallWorking"))
                }
            }
        }
        is Stage.Ready -> {
            val p = current.preview
            val verb = if (p.update) "Update" else "Install"
            val tracked = rememberTrackedDialog("pluginInstallConfirm")
            var installing by remember { mutableStateOf(false) }
            PenmossDialog(
                title = "$verb ${p.name}?",
                onDismiss = { if (!installing) onDismiss() },
                modifier = Modifier.testTag("pluginInstall"),
                dismiss = { DialogButton("Cancel", event = "plugin.install.cancel", enabled = !installing, onClick = onDismiss) },
                confirm = {
                    DialogButton(
                        verb,
                        event = "plugin.install.confirm",
                        enabled = !installing,
                        modifier = Modifier.testTag("pluginInstallConfirm"),
                        onClick = tracked.done {
                            installing = true
                            onInstall(current.archive, p) { onDismiss() }
                        },
                    )
                },
            ) {
                Column {
                    if (installing) {
                        Row(Modifier.padding(bottom = 8.dp).testTag("pluginInstallWorking"), verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                            Text("${if (p.update) "Updating" else "Installing"} ${p.name}…", Modifier.padding(start = 8.dp))
                        }
                    }
                    Text(
                        "${p.author} · ${p.version} · github.com/${p.repo} · ${sizeWords(p.bytes)}",
                        Modifier.testTag("pluginInstallFrom"),
                        style = MaterialTheme.roles.meta,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(p.description, Modifier.padding(top = 8.dp))
                    Text("It adds ${p.adds}.", Modifier.padding(top = 8.dp))
                    if (p.asks.isEmpty()) {
                        Text("It asks for nothing beyond its own items.", Modifier.padding(top = 8.dp))
                    } else {
                        Text("Once turned on, it may:", Modifier.padding(top = 8.dp))
                        for (ask in p.asks) Text("• $ask", Modifier.padding(start = 8.dp, top = 2.dp).testTag("pluginAsk"))
                    }
                    if (p.more.isNotEmpty()) {
                        Text(
                            "This version asks for more than before (${p.more.joinToString(", ")}), so each device that has it on pauses it until it’s turned on again there.",
                            Modifier.padding(top = 8.dp).testTag("pluginInstallAsksMore"),
                        )
                    }
                    Text(
                        if (p.update) "Every device with this notebook gets the update."
                        else "It goes into this notebook, so your other devices get it too, each off until turned on there.",
                        Modifier.padding(top = 8.dp),
                        style = MaterialTheme.roles.meta,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

private sealed interface RepoChoice {
    val name: String
    data class Typed(override val name: String) : RepoChoice
    data class Listed(val repo: GitHubRepo) : RepoChoice {
        override val name get() = repo.fullName
    }
}

/** The repository: one of yours, found by typing, or any repository's address pasted in the same field. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RepoPicker(installer: PluginInstaller, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("pluginInstall")
    var query by rememberSaveable { mutableStateOf("") }
    var repos by remember { mutableStateOf<List<GitHubRepo>?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        attempt { focus.requestFocus() }
        val token = installer.token()
        if (token == null) {
            repos = emptyList()
            return@LaunchedEffect
        }
        when (val listed = installer.browse.repos(token)) {
            is BrowseResult.Ok -> repos = listed.value.repos
            is BrowseResult.Failed -> {
                repos = emptyList()
                note = listed.error.message
            }
        }
    }
    val shown = remember(query, repos) {
        val q = query.trim()
        val typed = GitHubPlugins.parseRepo(q)
        // The web's fuzzy match (core's), best first.
        val found = repos.orEmpty()
            .mapNotNull { repo -> (if (q.isEmpty()) 0.0 else Fuzzy.score(q, repo.fullName))?.let { repo to it } }
            .sortedByDescending { it.second }
            .map { RepoChoice.Listed(it.first) }
        val listed = typed != null && found.any { it.name.equals(typed, ignoreCase = true) }
        if (typed != null && !listed) listOf(RepoChoice.Typed(typed)) + found else found
    }
    val choose = { choice: RepoChoice -> tracked.done { onPick(choice.name) }() }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Scaffold(
            // Above the keyboard, so the last repository can be reached.
            modifier = Modifier.windowInsetsPadding(WindowInsets.safeDrawing).testTag("pluginInstallPicker"),
            topBar = {
                TopAppBar(
                    navigationIcon = {
                        IconButton(onClick = trackedClick("plugin.install.cancel", onDismiss)) { Icon(Icons.Default.Close, contentDescription = "Close Install from GitHub") }
                    },
                    title = {
                        TextField(
                            value = query,
                            onValueChange = { query = it },
                            modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("pluginInstallSearch").typedLength("pluginInstall", "query", query),
                            placeholder = { Text("Search your repositories, or paste a GitHub address") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                            keyboardActions = KeyboardActions(onGo = { shown.firstOrNull()?.let(choose) }),
                            colors = TextFieldDefaults.colors(
                                focusedContainerColor = Color.Transparent,
                                unfocusedContainerColor = Color.Transparent,
                                focusedIndicatorColor = MaterialTheme.colorScheme.primary,
                                unfocusedIndicatorColor = Color.Transparent,
                            ),
                        )
                    },
                )
            },
        ) { padding ->
            Column(Modifier.fillMaxSize().padding(padding)) {
                LazyColumn(Modifier.fillMaxSize().testTag("pluginInstallRepos")) {
                    if (shown.isEmpty()) {
                        item(key = "none") {
                            Help(
                                when {
                                    repos == null -> "Getting your repositories…"
                                    query.isNotBlank() -> "No repository matches “${query.trim()}”. Paste its address, such as github.com/owner/name."
                                    else -> note ?: "Paste a repository’s address, such as github.com/owner/name."
                                },
                                Modifier.testTag("pluginInstallNone"),
                            )
                        }
                    }
                    items(shown, key = { (if (it is RepoChoice.Typed) "typed:" else "") + it.name }) { choice ->
                        ListItem(
                            headlineContent = { Text(choice.name) },
                            supportingContent = {
                                Text(
                                    when (choice) {
                                        is RepoChoice.Typed -> "Address"
                                        is RepoChoice.Listed -> pushedWords(choice.repo.pushedAt)
                                    },
                                    style = MaterialTheme.roles.help,
                                )
                            },
                            modifier = Modifier.testTag("pluginInstallRepo-${choice.name}")
                                .clickable(role = Role.Button, onClick = trackedClick("plugin.install.pick") { choose(choice) }),
                        )
                    }
                }
            }
        }
    }
}

/** When a repository was last pushed, as the web's repository lists say it ("2 min ago"). */
private fun pushedWords(iso: String?): String =
    if (iso == null) "never pushed"
    else runCatching { timeAgo(java.time.Instant.parse(iso).toEpochMilli()) }.getOrDefault("")
