package app.penmoss.git.firstrun

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import app.penmoss.R
import app.penmoss.engine.git.AddResult
import app.penmoss.engine.git.GitEngineStatus
import app.penmoss.engine.git.GitRefusal
import app.penmoss.feedback.GitHubDeviceSignIn
import app.penmoss.ui.common.roles
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * What the flow needs from the phone: GitHub's API, the GitHub sign-in (Settings → GitHub, A1012),
 * the git notebooks hub's Add and each notebook's sync. The app's are [FirstRunDeps.of]; tests
 * give fakes.
 */
class FirstRunDeps(
    val browse: GitHubBrowse,
    /** The phone's GitHub token (Sign In with GitHub's or a typed one), or null. */
    val token: () -> String?,
    val login: () -> String?,
    /** Keeps a token typed here as the phone's GitHub sign-in. */
    val saveToken: (token: String, login: String?) -> Unit,
    /** Every GitHub account on the phone, the primary first (A1616). */
    val accounts: () -> List<app.penmoss.feedback.GitHubAccount> = { if (token() != null) listOf(app.penmoss.feedback.GitHubAccount(login(), primary = true)) else emptyList() },
    /** One account's token, by its login. */
    val tokenFor: (login: String?) -> String? = { token() },
    /** Sign In with GitHub (the device code); null where this build can't. */
    val signIn: GitHubDeviceSignIn?,
    /** Adds the notebook at [Place] (made when [name] is given and the place holds none). */
    val add: suspend (place: Place, name: String?) -> AddResult,
    /** Writes the sample notes into a notebook the first run made (PEN-211): the guide's id. */
    val sampleNotes: suspend (localId: String) -> String? = { null },
    /** The notebook ids on this phone already: shown Already Added. */
    val added: () -> Set<String>,
    val statuses: StateFlow<Map<String, GitEngineStatus>>,
    val syncNow: suspend (localId: String) -> Unit,
    val openUrl: (String) -> Unit,
    val copy: (String) -> Unit,
    /**
     * Settings → GitHub's page, opened from Use a Different GitHub Account (Ryan, 17 Nov 2026):
     * add or sign out of accounts without leaving Add Notebook. Null hides the link.
     */
    val accountsPage: (@Composable (onBack: () -> Unit) -> Unit)? = null,
    /** Settings → GitHub's token page's Save (one page, not two; Ryan, 18 Nov 2026); null: kept once it lists repositories. */
    val addToken: (suspend (String) -> app.penmoss.feedback.GitHubTokenModel.Saved)? = null,
    /** Send Feedback's repository, named on the token page. */
    val feedbackRepo: String? = null,
    /**
     * Whether the usage question still waits for an answer (PEN-137): the first run asks it as its
     * last step. False where there is no analytics (tests), so the flow ends as before.
     */
    val consentPending: () -> Boolean = { false },
    /** Keeps the answer: Share Usage Data or Don't Share. */
    val answerConsent: suspend (app.penmoss.analytics.ConsentAnswer) -> Unit = {},
    /** AI Descriptions' first-run question (PEN-161); none asked when null (tests). */
    val ai: FirstRunAi? = null,
) {
    companion object {
        fun of(graph: app.penmoss.DeviceGraph, context: android.content.Context): FirstRunDeps {
            val hub = graph.git
            return FirstRunDeps(
                browse = graph.githubBrowse,
                token = graph.githubToken::token,
                login = graph.githubToken::login,
                saveToken = graph.githubToken::save,
                accounts = graph.githubToken::accounts,
                tokenFor = graph.githubToken::tokenFor,
                addToken = app.penmoss.feedback.GitHubTokenModel(graph.githubToken, graph.githubFeedback::checkToken, graph.githubFeedback.repo)::save,
                feedbackRepo = graph.githubFeedback.repo,
                consentPending = { graph.analytics?.state?.value?.answered == false },
                answerConsent = { answer -> graph.analytics?.answer(answer, app.penmoss.BuildConfig.VERSION_NAME) },
                ai = FirstRunAi(
                    pending = { graph.aiDescriptions.askPending },
                    asked = graph.aiDescriptions::markAsked,
                    saveKey = graph.aiDescriptions::saveKey,
                    turnOn = {
                        graph.changeSetting(app.penmoss.ai.AiKeys.PROVIDER, kotlinx.serialization.json.JsonPrimitive(app.penmoss.ai.AiKeys.ANTHROPIC))
                        graph.changeSetting(app.penmoss.ai.AiKeys.GLOBAL, kotlinx.serialization.json.JsonPrimitive(true))
                    },
                ),
                signIn = graph.githubSignIn.takeIf { it.available },
                add = { place, name -> hub.add(place.remote, place.branch, place.dir, name, place.token) },
                sampleNotes = hub::sampleNotes,
                added = { hub.list.value.map { it.notebookId }.toSet() },
                statuses = hub.statuses,
                syncNow = { hub.syncNow(it) },
                openUrl = { url ->
                    runCatching {
                        context.startActivity(
                            android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))
                                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                        )
                    }
                },
                copy = { text ->
                    context.getSystemService(android.content.ClipboardManager::class.java)
                        ?.setPrimaryClip(android.content.ClipData.newPlainText("GitHub code", text))
                },
                accountsPage = { onBack ->
                    var typing by remember { mutableStateOf(false) }
                    if (typing) {
                        BackHandler { typing = false }
                        app.penmoss.feedback.GitHubTokenRoute(graph, onBack = { typing = false })
                    } else {
                        app.penmoss.feedback.GitHubAccountsRoute(graph, onToken = { typing = true }, onBack = onBack)
                    }
                },
            )
        }
    }
}

/**
 * The first run (A1404, now on Android too; amends A1040's single form) and Add Notebook (A1562):
 * one flow, as a stack of screens. Each step goes on to the next, Back goes to the one before.
 * The first run starts at the welcome; Add Notebook at Create or Open Notebook, with Cancel in
 * Back's place. [onHold] keeps the first run on screen while a notebook is set up, past the moment
 * the list has it, until its first sync; [onDone] ends the flow on the notebook (null: it went),
 * and on the first run's sample guide when it made the notebook and wrote the sample notes (PEN-211).
 */
@Composable
fun NotebookSteps(
    deps: FirstRunDeps,
    firstRun: Boolean,
    onDone: (localId: String?, note: String?) -> Unit,
    onHold: (Boolean) -> Unit = {},
    onCancel: (() -> Unit)? = null,
) {
    var stack by remember { mutableStateOf(listOf(if (firstRun) Screen.Welcome else Screen.Goal)) }
    var goal by remember { mutableStateOf(Goal.NEW) }
    var way by remember { mutableStateOf(Way.CREATE) }
    var hub by remember { mutableStateOf<Hub?>(null) }
    val reads = remember { mutableStateMapOf<String, RepoRead>() }
    val added = remember { deps.added() }
    val scope = rememberCoroutineScope()
    val screen = stack.last()
    /** The sample guide the first run's new notebook opens on (PEN-211). */
    var guide by remember { mutableStateOf<String?>(null) }
    fun go(next: Screen) {
        stack = stack + next
    }
    fun replace(next: Screen) {
        stack = stack.dropLast(1) + next
    }
    fun back() {
        if (stack.size > 1) stack = stack.dropLast(1)
    }
    /** After Setting Up and the AI question: the usage question when unanswered, else the notebook. */
    fun lastStep(localId: String?) {
        // Still held on screen; Add Notebook never asks (PEN-137).
        if (firstRun && deps.consentPending()) {
            replace(Screen.Consent(localId))
        } else {
            onHold(false)
            onDone(localId, guide)
        }
    }
    // The notebook is made by then: Back never goes behind Setting Up or the questions after it.
    BackHandler(enabled = stack.size > 1 && screen !is Screen.SetUp && screen !is Screen.Consent && screen !is Screen.AiQuestion) { back() }

    /** The account the repositories are listed for, among the phone's (A1616). */
    fun listed(): app.penmoss.feedback.GitHubAccount? = deps.accounts().firstOrNull { it.login == hub?.login }
    /** GitHub's step again, for [then]: as [account], or Add Another Account. */
    fun githubAgain(then: AfterGitHub, account: app.penmoss.feedback.GitHubAccount? = null, add: Boolean = false) {
        reads.clear()
        hub = null
        replace(Screen.GitHub(then, account = account, add = add))
    }
    /** Refresh: the same account's repositories again, without asking which. */
    val refresh = { githubAgain(AfterGitHub.LIST, listed()) }
    /**
     * Whose repositories these are, as a control (Ryan's pick, option 2, 17 Nov 2026; A1616): each
     * account, Add Another Account, Manage GitHub Accounts (Settings → GitHub's page) and Refresh.
     */
    val switcher = @Composable { then: AfterGitHub, onRefresh: (() -> Unit)? ->
        AccountSwitcher(
            login = hub?.login,
            accounts = remember(hub) { deps.accounts() },
            onPick = { githubAgain(then, it) },
            onAdd = { githubAgain(then, listed(), add = true) },
            onManage = deps.accountsPage?.let { { go(Screen.Accounts(then)) } },
            onRefresh = onRefresh,
        )
    }

    /** The hub's Add, holding the first run while it works and after it adds (until the first sync). */
    val add: suspend (Place, String?) -> AddResult = { place, name ->
        onHold(true)
        try {
            deps.add(place, name).also { if (it !is AddResult.Added) onHold(false) }
        } catch (error: Throwable) {
            onHold(false)
            throw error
        }
    }

    /** One repository's folders on one branch, read once (again on Try Again). */
    fun readAt(repo: GitHubRepo, branch: String, again: Boolean) {
        val now = hub ?: return
        val at = readKey(repo, branch)
        if (!again && reads.containsKey(at)) return
        reads[at] = RepoRead.Loading
        scope.launch {
            reads[at] = when (val answer = deps.browse.folders(now.token, repo.fullName, branch)) {
                is BrowseResult.Ok -> RepoRead.Ready(answer.value)
                is BrowseResult.Failed -> RepoRead.Failed(answer.error.message)
            }
        }
    }

    /** A repository's folders on its default branch: the repository list's own read. */
    fun read(repo: GitHubRepo, again: Boolean) = readAt(repo, repo.defaultBranch.ifEmpty { "main" }, again)

    /** GitHub's sign-in first when the flow has none yet, then [then]. */
    fun viaGitHub(then: AfterGitHub) = go(if (hub != null) (if (then == AfterGitHub.CREATE) Screen.Create else Screen.List) else Screen.GitHub(then))

    key(stack.size) {
        when (screen) {
            Screen.Welcome -> Frame(
                "welcome",
                "Welcome to Penmoss",
                centered = true,
                above = {
                    Image(
                        painterResource(R.drawable.ic_launcher_monochrome),
                        contentDescription = null,
                        Modifier.size(144.dp),
                        colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.primary),
                    )
                },
                start = { Link("Learn More", "first-run-learn", "book-open", event = "firstrun.welcome.learn-more") { deps.openUrl(FIRST_RUN_DOCS) } },
                actions = { Primary("Get Started", "first-run-start", "arrow-right", event = "firstrun.welcome.get-started") { go(Screen.Goal) } },
            ) {
                Lead("Notes in a git repository you own. Three short steps and you’re writing.", centered = true)
            }
            Screen.Goal -> Frame(
                "goal",
                "Create or Open Notebook",
                step = 1,
                back = if (firstRun) ::back else null,
                cancel = onCancel,
                actions = {
                    Primary("Continue", "first-run-continue", "arrow-right", event = "firstrun.continue") {
                        if (goal == Goal.NEW) go(Screen.Way) else viaGitHub(AfterGitHub.LIST)
                    }
                },
            ) {
                Options(
                    goal,
                    listOf(
                        Option(Goal.NEW, "Start a New Notebook", if (firstRun) "Your first Penmoss notebook" else "A new, empty notebook", "first-run-new", event = "firstrun.goal.start-a-new-notebook"),
                        Option(Goal.EXISTING, "Open an Existing Notebook", "From a repository with Penmoss notes", "first-run-existing", event = "firstrun.goal.open-an-existing-notebook"),
                    ),
                ) { goal = it }
            }
            Screen.Way -> Frame(
                "way",
                "Pick Repository",
                step = 2,
                back = ::back,
                actions = {
                    Primary("Continue", "first-run-continue", "arrow-right", event = "firstrun.continue") {
                        when (way) {
                            Way.URL -> go(Screen.Url)
                            Way.CREATE -> viaGitHub(AfterGitHub.CREATE)
                            Way.EXISTING -> viaGitHub(AfterGitHub.LIST)
                        }
                    }
                },
            ) {
                Options(
                    way,
                    listOf(
                        Option(Way.CREATE, "Create New Repo", "On GitHub, private", "first-run-way-create", chip = "Recommended", event = "firstrun.way.create-new-repo"),
                        Option(Way.EXISTING, "Use Existing Repo", "An empty one you made", "first-run-way-existing", event = "firstrun.way.use-existing-repo"),
                        Option(Way.URL, "Paste a URL", "Any HTTPS git repository", "first-run-way-url", event = "firstrun.way.paste-a-url"),
                    ),
                ) { way = it }
            }
            is Screen.GitHub -> GitHubAccess(
                deps,
                onReady = { answer ->
                    hub = answer
                    reads.clear()
                    replace(if (screen.then == AfterGitHub.CREATE) Screen.Create else Screen.List)
                },
                account = screen.account,
                add = screen.add,
                onUrl = { replace(Screen.Url) },
                back = ::back,
            )
            // Settings → GitHub's page inside the flow (Manage GitHub Accounts): back from it, the same
            // account's repositories again, or the first account's if it was removed (A1618).
            is Screen.Accounts -> {
                val leave = {
                    val was = listed()
                    reads.clear()
                    hub = null
                    stack = stack.dropLast(2) + Screen.GitHub(screen.then, account = was)
                }
                BackHandler(onBack = leave)
                deps.accountsPage?.invoke(leave)
            }
            Screen.Create -> hub?.let { now ->
                CreateRepo(
                    deps,
                    now,
                    onCreated = { place, name -> go(Screen.SetUp(Setup.Create(place, name))) },
                    onUseExisting = { replace(Screen.List) },
                    switcher = { switcher(AfterGitHub.CREATE, null) },
                    back = ::back,
                )
            }
            Screen.List -> hub?.let { now ->
                RepoTree(
                    now,
                    goal,
                    added,
                    reads,
                    ::read,
                    onRepo = { go(Screen.Branch(it)) },
                    onOpen = { repo, folder -> go(Screen.SetUp(Setup.Open(placeIn(repo, now.token, folder.path), folder.notebook?.name ?: repo.name))) },
                    onUrl = { go(Screen.Url) },
                    onCreate = if (goal == Goal.NEW) ({ replace(Screen.Create) }) else null,
                    onRefresh = refresh,
                    // Another GitHub account's repositories (A1616): the switcher, option 2.
                    switcher = { switcher(AfterGitHub.LIST, refresh) },
                    back = ::back,
                )
            }
            is Screen.Branch -> hub?.let { now ->
                BranchPick(
                    screen.repo,
                    branches = { deps.browse.branches(now.token, screen.repo.fullName, screen.repo.defaultBranch.ifEmpty { "main" }) },
                    // One branch, or none yet: nothing to pick, so straight on to its folders.
                    onOnly = { replace(Screen.Repo(screen.repo, it)) },
                    onPick = { go(Screen.Repo(screen.repo, it)) },
                    back = ::back,
                )
            }
            is Screen.Repo -> hub?.let { now ->
                RepoPicked(
                    screen.repo,
                    now.token,
                    added,
                    reads[readKey(screen.repo, screen.branch)],
                    { repo, again -> readAt(repo, screen.branch, again) },
                    branch = screen.branch,
                    onOpen = { place, name -> go(Screen.SetUp(Setup.Open(place, name))) },
                    onName = { go(Screen.Name(it)) },
                    onFolder = { go(Screen.Folder(screen.repo, screen.branch)) },
                    onUrl = { go(Screen.Url) },
                    back = ::back,
                )
            }
            is Screen.Folder -> {
                val now = hub
                val loaded = reads[readKey(screen.repo, screen.branch)]
                if (now != null && loaded is RepoRead.Ready) {
                    FolderPick(screen.repo, now.token, loaded.folders, beside = true, branch = screen.branch, onName = { go(Screen.Name(it)) }, back = ::back, added = added, onOpen = { place, name -> go(Screen.SetUp(Setup.Open(place, name))) })
                }
            }
            Screen.Url -> PasteUrl(
                deps,
                add,
                onAdded = { go(Screen.SetUp(it)) },
                onName = { go(Screen.Name(it)) },
                back = ::back,
            )
            is Screen.Name -> NameNotebook(screen.place, onMake = { go(Screen.SetUp(Setup.Make(screen.place, it))) }, back = ::back)
            is Screen.SetUp -> SettingUp(
                deps,
                screen.setup,
                add,
                sampleNotes = firstRun,
                onGuide = { guide = it },
                onDone = { localId ->
                    // AI Descriptions first, once per phone (PEN-161); then the usage question.
                    if (firstRun && deps.ai?.pending() == true) replace(Screen.AiQuestion(localId)) else lastStep(localId)
                },
                onNeedsName = { replace(Screen.Name(it)) },
                back = ::back,
            )
            is Screen.AiQuestion -> AiQuestionStep { on ->
                if (on) {
                    go(Screen.AiKey(screen.localId))
                } else {
                    deps.ai?.asked?.invoke()
                    lastStep(screen.localId)
                }
            }
            is Screen.AiKey -> deps.ai?.let { ai ->
                AiKeyStep(ai, back = ::back) {
                    ai.asked()
                    lastStep(screen.localId)
                }
            }
            is Screen.Consent -> {
                var answering by remember { mutableStateOf(false) }
                ConsentStep(
                    lastStep = true,
                    busy = answering,
                    onAnswer = { answer ->
                        answering = true
                        scope.launch {
                            runCatching { deps.answerConsent(answer) }
                            onHold(false)
                            onDone(screen.localId, guide)
                        }
                    },
                    openUrl = deps.openUrl,
                )
            }
        }
    }
}

/** Setting Up's steps, as each shows. */
private enum class Mark { DONE, DOING, FAILED, TODO }

private sealed interface Phase {
    data object Adding : Phase
    data class AddFailed(val message: String) : Phase
    data class Syncing(val localId: String) : Phase
    data class SyncFailed(val localId: String, val message: String) : Phase
}

/**
 * Setting Up (A1406): the notebook is added (or made), then its first sync runs while the screen
 * says so, step by step. Once it syncs the flow ends on it. A failed first sync says why, with
 * Retry and Open Anyway; Open Now shows after 15 s so a slow sync never traps anyone.
 */
@Composable
private fun SettingUp(
    deps: FirstRunDeps,
    setup: Setup,
    add: suspend (Place, String?) -> AddResult,
    /** The first run: a notebook made here starts with the sample notes (PEN-211). */
    sampleNotes: Boolean,
    onGuide: (String) -> Unit,
    onDone: (String?) -> Unit,
    onNeedsName: (Place) -> Unit,
    back: () -> Unit,
) {
    var phase by remember { mutableStateOf<Phase>(Phase.Adding) }
    var attempt by remember { mutableIntStateOf(0) }
    var slow by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val place = setup.place
    LaunchedEffect(attempt) {
        phase = Phase.Adding
        if (setup is Setup.Added) {
            phase = Phase.Syncing(setup.localId)
            return@LaunchedEffect
        }
        try {
            when (val result = add(place, if (setup is Setup.Open) null else setup.name)) {
                AddResult.NeedsName -> onNeedsName(place)
                is AddResult.Added -> {
                    val localId = result.notebook.localId
                    // A notebook made here starts with the sample notes, its guide opened at the end
                    // (PEN-211). Without them the notebook is still made: they are a start, not a step.
                    if (sampleNotes && result.created) {
                        runCatching { deps.sampleNotes(localId) }
                            .onSuccess { id -> if (id != null) onGuide(id) }
                            .onFailure { error ->
                                if (error is CancellationException) throw error
                                app.penmoss.log.PenmossLog.warn("FirstRun", "Could not write the sample notes: ${error.message}")
                            }
                    }
                    phase = Phase.Syncing(localId)
                }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: GitRefusal) {
            phase = Phase.AddFailed(error.message ?: "Penmoss could not add the notebook.")
        } catch (error: Exception) {
            phase = Phase.AddFailed(error.message ?: "Penmoss could not add the notebook.")
        }
    }
    val syncing = (phase as? Phase.Syncing)?.localId ?: (phase as? Phase.SyncFailed)?.localId
    val statuses by deps.statuses.collectAsState()
    val status = syncing?.let { statuses[it] }
    LaunchedEffect(syncing, status?.phase, status?.lastSyncAt) {
        if (syncing == null || status == null) return@LaunchedEffect
        when (status.phase) {
            "synced" -> onDone(syncing)
            "offline", "stopped" -> phase = Phase.SyncFailed(syncing, status.detail ?: if (status.phase == "offline") "this phone is offline" else "it stopped")
            else -> if (phase !is Phase.SyncFailed) phase = Phase.Syncing(syncing)
        }
    }
    LaunchedEffect(syncing != null) {
        if (syncing == null) return@LaunchedEffect
        delay(SLOW_MS)
        slow = true
    }

    val clones = setup is Setup.Open || setup is Setup.Added
    val steps = buildList {
        if (setup is Setup.Create) add(Mark.DONE to "Created ${place.label}")
        when (val now = phase) {
            Phase.Adding -> add(Mark.DOING to if (clones) "Cloning ${place.label}…" else "Setting up the notebook…")
            is Phase.AddFailed -> add(Mark.FAILED to "${if (clones) "Couldn’t clone ${place.label}" else "Couldn’t set up the notebook"}: ${now.message}")
            else -> add(Mark.DONE to if (clones) "Cloned ${place.label}" else "Set up the notebook")
        }
        add(
            when (val now = phase) {
                is Phase.Syncing -> Mark.DOING to "First sync…"
                is Phase.SyncFailed -> Mark.FAILED to "First sync failed: ${now.message}"
                else -> Mark.TODO to "First sync"
            },
        )
    }
    val failed = phase is Phase.AddFailed || phase is Phase.SyncFailed
    val footer: @Composable RowScope.() -> Unit = {
        when (val now = phase) {
            is Phase.AddFailed -> Primary("Retry", "first-run-retry", "refresh-cw", event = "firstrun.setup.retry") { attempt++ }
            is Phase.SyncFailed -> {
                Plain("Open Anyway", "first-run-open-anyway", "folder-open", event = "firstrun.setup.open-anyway") { onDone(now.localId) }
                Primary("Retry", "first-run-retry", "refresh-cw", event = "firstrun.setup.retry") {
                    phase = Phase.Syncing(now.localId)
                    scope.launch { runCatching { deps.syncNow(now.localId) } }
                }
            }
            is Phase.Syncing -> Plain("Open Now", "first-run-open-now", "folder-open", event = "firstrun.setup.open-now") { onDone(now.localId) }
            Phase.Adding -> Unit
        }
    }
    Frame(
        "setup",
        when {
            failed -> "Couldn’t Finish Setting Up"
            clones -> "Opening ${setup.name}"
            else -> "Making ${setup.name}"
        },
        back = if (phase is Phase.AddFailed) back else null,
        actions = footer.takeIf { failed || (phase is Phase.Syncing && slow) },
    ) {
        Column(Modifier.testTag("first-run-steps"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for ((mark, words) in steps) {
                Row(Modifier.testTag("first-run-step"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
                        when (mark) {
                            Mark.DOING -> CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                            Mark.DONE -> Text("✓", style = MaterialTheme.roles.rowLabel, color = MaterialTheme.colorScheme.primary)
                            Mark.FAILED -> Text("✕", style = MaterialTheme.roles.rowLabel, color = MaterialTheme.colorScheme.error)
                            Mark.TODO -> Text("○", style = MaterialTheme.roles.rowLabel, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    Text(
                        words,
                        style = MaterialTheme.roles.body,
                        color = if (mark == Mark.FAILED) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
        }
        if (phase is Phase.SyncFailed) Lead("The notebook is on this phone. Nothing is lost.")
    }
}

/** Opens Add Notebook's flow from Settings or the home (A1562): its context's deps, once. */
@Composable
fun rememberFirstRunDeps(graph: app.penmoss.DeviceGraph): FirstRunDeps {
    val context = LocalContext.current.applicationContext
    return remember(graph) { FirstRunDeps.of(graph, context) }
}
