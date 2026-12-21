package app.penmoss

import android.content.Context
import androidx.annotation.VisibleForTesting
import app.penmoss.ai.AiDescriptions
import app.penmoss.ai.AiKeyStore
import app.penmoss.ai.AnthropicClient
import app.penmoss.ai.okHttpAi
import app.penmoss.analytics.AnalyticsService
import app.penmoss.analytics.SettingEvents
import app.penmoss.capture.ClipRenderClient
import app.penmoss.capture.PageFetcher
import app.penmoss.capture.PageRenderer
import app.penmoss.data.DeviceDatabase
import app.penmoss.data.DeviceSettingsStore
import app.penmoss.data.SettingsStore
import app.penmoss.editor.NotePages
import app.penmoss.editor.PluginPages
import app.penmoss.editor.RemotePictures
import app.penmoss.editor.WebPictureSettings
import app.penmoss.editor.WebPictures
import app.penmoss.engine.attempt
import app.penmoss.engine.git.OwnerAnswer
import app.penmoss.engine.git.OwnerConfirm
import app.penmoss.engine.settings.Bookmark
import app.penmoss.engine.settings.Bookmarks
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.engine.settings.SettingKeys
import app.penmoss.engine.settings.ThemeCatalogue
import app.penmoss.engine.settings.ThemeEdits
import app.penmoss.feedback.ErrorScrub
import app.penmoss.feedback.FeedbackOutbox
import app.penmoss.feedback.GitHubFeedbackApi
import app.penmoss.feedback.GitHubFeedbackConfig
import app.penmoss.feedback.PrefsFeedbackLedger
import app.penmoss.feedback.RecentErrors
import app.penmoss.git.GitNotebookHub
import app.penmoss.git.JournalDeviceSettings
import app.penmoss.git.firstrun.GitHubBrowse
import app.penmoss.git.firstrun.okHttpBrowse
import app.penmoss.github.GitHubDeviceSignIn
import app.penmoss.github.GitHubTokenModel
import app.penmoss.github.GitHubTokenStore
import app.penmoss.github.okHttpSignInPost
import app.penmoss.log.PenmossLog
import app.penmoss.security.KeystoreSecretBox
import app.penmoss.security.OwnerCheckResult
import app.penmoss.security.PhoneOwnerCheck
import app.penmoss.security.ResumedActivity
import app.penmoss.security.SecretBox
import app.penmoss.ui.common.Appearance
import app.penmoss.ui.plugins.GitHubPlugins
import java.io.File
import java.util.concurrent.TimeUnit
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient

/**
 * The app's graph, one per process (architecture review A1, A1469): what belongs to the phone
 * rather than to a notebook. The device's settings (a mirror of the Journal notebook's device
 * map, A1014), the theme they resolve to, Send feedback's GitHub token, pictures from the web,
 * the git notebooks' hub, the network, and the errors this run met. It holds no notes: each git
 * notebook's screens run on its own [NotebookGraph], built beside this one by the hub.
 */
class DeviceGraph(
    context: Context,
    /**
     * The phone's own database (`device.db`, PEN-414, A1996): the device settings mirror and
     * device-level queued feedback only. Legacy personal notes in `penmoss.db` are left untouched (A1041).
     */
    val database: DeviceDatabase = DeviceDatabase.open(context),
    box: SecretBox = KeystoreSecretBox(),
    val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
    /** The activity on screen, which the owner check prompts over (A421). */
    val activities: ResumedActivity = ResumedActivity(),
    /** The errors this run met, for feedback's Recent errors (T49, A791): shared by every notebook's graph. */
    val errors: RecentErrors = RecentErrors(),
    /** What a note screen shows its note in: the editor's WebView; a stand-in in tests (T40 P7 review). */
    val notePages: NotePages = NotePages.Editor,
    /** What a plugin's item shows its plugin page in: its own WebView; a stand-in in tests (PEN-296 T4). */
    val pluginPages: PluginPages = PluginPages.WebViews,
    /**
     * Where Send feedback files the issue (A1010): GitHub itself, a debug build's override, or a
     * fake GitHub in tests.
     */
    githubFeedbackConfig: GitHubFeedbackConfig =
        GitHubFeedbackConfig.forBuild(BuildConfig.DEBUG, BuildConfig.GITHUB_API, BuildConfig.GITHUB_UPLOADS),
    /** Git notebooks' owner check (A855, A877): BiometricPrompt with Kotlin's own words; a fake in tests. */
    gitOwner: OwnerConfirm = PhoneOwnerCheck.system(activities).let { check ->
        object : OwnerConfirm {
            override suspend fun confirm(words: String) = confirm(words) { true }

            // The request's own check, as late as the prompt allows (A887).
            override suspend fun confirm(words: String, live: () -> Boolean) = when (val answer = check.confirmWords(words, live)) {
                OwnerCheckResult.Confirmed -> OwnerAnswer.Confirmed
                is OwnerCheckResult.Refused -> OwnerAnswer.Refused(answer.reason)
            }
        }
    },
    /** The git notebooks' hub (T50 G7): the app's own, made on first use; tests give one with stand-in pages and keys. */
    makeHub: ((DeviceGraph) -> GitNotebookHub)? = null,
    /**
     * Usage analytics (PEN-137): the record on this phone, the answer and the sender. The app's is
     * made by `PenmossApp`; null in tests that give none, where nothing is recorded or asked.
     */
    val analytics: AnalyticsService? = null,
    /** What seals the Anthropic key (PEN-161): a Keystore key of its own; tests give a software one. */
    aiBox: SecretBox = KeystoreSecretBox("penmoss.ai"),
    /** Anthropic's API (PEN-161): its own, or a fake in tests. */
    anthropicApi: String = "https://api.anthropic.com",
    /**
     * The app's one HTTP client: GitHub, Anthropic, usage analytics and every git notebook's
     * local API build on it (`newBuilder`), so they share its connections and threads.
     */
    val http: OkHttpClient = newHttp(),
    /** GitHub's API: tests give a local server's (PEN-296 T9's Install from GitHub). */
    githubApi: String = GitHubBrowse.GITHUB_API,
) {
    private val appContext = context.applicationContext

    /**
     * The person's GitHub token for Send feedback (A1012): the device's, one for the app and every
     * git notebook's screens, sealed by the Keystore and kept across sign-out.
     */
    val githubToken: GitHubTokenStore =
        GitHubTokenStore({ context.getSharedPreferences(GitHubTokenStore.PREFS, Context.MODE_PRIVATE) }, box)

    /**
     * Send feedback files the issue on GitHub from the phone with that token (A1010, A1011); no
     * Penmoss server takes part. One for the app, so a submission files once.
     */
    val githubFeedback: GitHubFeedbackApi = GitHubFeedbackApi(
        http,
        githubFeedbackConfig,
        token = githubToken::token,
        ledger = PrefsFeedbackLedger(context.getSharedPreferences(PrefsFeedbackLedger.PREFS, Context.MODE_PRIVATE)),
    )

    /**
     * Settings → GitHub's Sign In with GitHub (PEN-146): GitHub's device flow, its token checked and
     * kept in [githubToken] as a typed one is (A1012).
     */
    val githubSignIn: GitHubDeviceSignIn = GitHubDeviceSignIn(
        okHttpSignInPost(http),
        keep = { token ->
            GitHubTokenModel(githubToken, githubFeedback::checkToken, githubFeedback.repo).save(token)
        },
    )

    /** GitHub's API for the first run and Add Notebook (A1404, A1405): repositories, folders, Create New Repo. */
    val githubBrowse: GitHubBrowse = GitHubBrowse(okHttpBrowse(http), githubApi)

    /** Install from GitHub and Check for Updates in Settings → Plugins (PEN-296 T9). */
    val githubPlugins: GitHubPlugins = GitHubPlugins(http, githubApi)

    /** Whether the network in use is metered (mobile data); true when unknown. */
    val metered: () -> Boolean = {
        context.getSystemService(android.net.ConnectivityManager::class.java)?.isActiveNetworkMetered ?: true
    }

    /**
     * Pictures from web addresses in notes (T40 P8, ED13): this phone's setting, fetched with
     * no cookies or token, public addresses only, kept in a 200 MB cache.
     */
    val webPictures = WebPictures(
        WebPictureSettings(context.getSharedPreferences(WebPictureSettings.PREFS, Context.MODE_PRIVATE)),
        RemotePictures(File(context.cacheDir, "remote")),
        metered = metered,
    )

    /** The device's settings as the screens read them: the Journal notebook's device map, laid here (A1014). */
    val store: DeviceSettingsStore = DeviceSettingsStore(database)

    /**
     * Proof specs only: web clips may reach this phone's own loopback, where a spec's fixture site
     * listens (PEN-213). Ignored in a release build.
     */
    @VisibleForTesting
    @Volatile
    var clipsReachLoopback = false

    private val clipLoopback: Boolean get() = BuildConfig.DEBUG && clipsReachLoopback

    /** Fetches web clips' pages and pictures, public addresses only (PEN-213). */
    val pageFetcher: PageFetcher by lazy {
        PageFetcher(allowed = { (clipLoopback && it.isLoopbackAddress) || RemotePictures.isPublic(it) })
    }

    /** Draws web clips' pages in the `:clip` process (PEN-213): Save Screenshot, and pages scripts draw. */
    val pageRenderer: PageRenderer by lazy { ClipRenderClient(appContext) { clipLoopback } }

    /** The device's settings as the phone shows them (T40 P1, A411); the defaults until they are read. */
    val settings: StateFlow<SettingsStore.SettingsState> = store.observeSettings()
        .stateIn(scope, SharingStarted.Eagerly, SettingsStore.SettingsState())

    /**
     * The theme chosen in Settings → Appearance (A305): resolved here from the device's settings,
     * so a choice made on the phone shows at once (A412); the defaults until they are read.
     */
    val appearance: StateFlow<Appearance> = store.observeSettings().map { state ->
        Appearance.of(ThemeCatalogue.bundled.resolve(state.settings)).copy(interfaceFont = state.settings.interfaceFont)
    }.flowOn(Dispatchers.Default).stateIn(scope, SharingStarted.Eagerly, Appearance())

    /**
     * AI Descriptions (PEN-161, A1656): the Anthropic key, sealed by a Keystore key of its own, and
     * what each notebook's engine page asks. Reads the settings as shown, this phone's own over the
     * Journal notebook's.
     */
    val aiDescriptions: AiDescriptions = AiDescriptions(
        AiKeyStore(context.getSharedPreferences(AiKeyStore.PREFS, Context.MODE_PRIVATE), aiBox),
        AnthropicClient(okHttpAi(http), anthropicApi),
        settings = { settings.value.settings.values },
    )

    /** Changes a device setting (null: back to its default), written to the Journal notebook's device map (A1014). */
    fun changeSetting(key: String, value: JsonElement?) {
        scope.launch { setSettings(listOf(key to value)) }
    }

    /** Changes several device settings in one write (Quick Access's bookmarks and notes, PEN-370). */
    fun changeSettings(changes: List<Pair<String, JsonElement?>>) {
        scope.launch { setSettings(changes) }
    }

    /**
     * Quick Access's bookmarks changed (PEN-370): [change] makes the new list from the one shown,
     * null to leave it; written with the pinned notes beside it. False when the list was full.
     */
    fun changeBookmarks(change: (List<Bookmark>) -> List<Bookmark>?): Boolean {
        val next = change(settings.value.settings.bookmarks) ?: return false
        changeSettings(Bookmarks.settings(next))
        return true
    }

    /**
     * Changes device settings, each shown at once, in the Journal notebook's device map (A1014).
     * False when nothing could take them: no Journal notebook, or its settings not read yet.
     */
    private suspend fun setSettings(changes: List<Pair<String, JsonElement?>>): Boolean {
        // Recorded by name (PEN-137): an allowlisted setting, with its value only when it is a word, a number or a boolean.
        for ((key, value) in changes) SettingEvents.record(key, value)
        return journalSettings.value?.change(changes.toMap()) ?: false
    }

    /** The Journal notebook's device settings (A1014): null while there is no Journal notebook, or before it is read. */
    private val journalSettings = MutableStateFlow<JournalDeviceSettings?>(null)

    /** The Primary (Journal) notebook's plugin states on this phone (PEN-389): null while there is none. */
    private val journalPlugins = MutableStateFlow<String?>(null)

    /**
     * Whether a feature of the whole app is on (PEN-389): its built-in plugin, such as Dad Jokes,
     * in the Primary Notebook ([app.penmoss.engine.settings.PluginFeatures]).
     */
    fun appFeatureOn(feature: String): Flow<Boolean> =
        journalPlugins.map { PluginFeatures.on(it, feature) }.distinctUntilChanged()

    /**
     * Follows the Journal notebook's device map (A1014): read again when the Journal notebook is
     * switched or a notebook is added or removed; pulled when the app comes to the front. While
     * Keep Settings in Step is on, its changes are copied to the other notebooks too (A1137).
     */
    fun followJournalSettings() {
        scope.launch {
            // Built, and the registry read, off the main thread (PEN-292): the hub reads its
            // preferences and the registry from disk.
            val hub = withContext(Dispatchers.IO) { git.also { it.notebooks.warm() } }
            combine(hub.list, hub.journalPick) { _, _ -> hub.journal() }.distinctUntilChanged().flowOn(Dispatchers.IO).collectLatest { id ->
                journalSettings.value = null
                journalPlugins.value = null
                id ?: return@collectLatest
                // Its graph is built off the main thread too: it makes its folders and opens its database.
                val journal = withContext(Dispatchers.IO) { attempt { hub.graph(id) }.getOrNull() } ?: return@collectLatest
                val follower = JournalDeviceSettings(store, journal.store.settings) { set ->
                    journal.api.changeDeviceSettings(set).device
                }
                journalSettings.value = follower
                // Its tree carries the device map: a pass now reads it.
                journal.sync.requestSync()
                coroutineScope {
                    // Keep Settings in Step (A1137; PEN-148): the primary's changes go to the others.
                    launch { hub.keepInStep(journal) }
                    // Same Plugins in Every Notebook (PEN-338): the primary's plugins go to the others.
                    launch { hub.keepPluginsSame(journal) }
                    // Its plugins, for the app's features they turn on (PEN-389).
                    launch { journal.store.settings.observePluginStates().collect { journalPlugins.value = it } }
                    follower.follow()
                }
            }
        }
    }

    /**
     * Duplicates [source] as a new custom theme of the user's and chooses it, as the web's
     * Duplicate does (T40 P1b, A417); returns its id, or null before the settings are read.
     */
    suspend fun duplicateTheme(source: JsonObject): String? {
        val catalogue = ThemeCatalogue.bundled
        val names = catalogue.all(store.settingsNow().settings).mapNotNull { (it["name"] as? JsonPrimitive)?.content }
        val id = ThemeEdits.newId()
        val name = ThemeEdits.copyName((source["name"] as? JsonPrimitive)?.content ?: "Theme", names)
        val theme = ThemeEdits.duplicate(source, id, name, catalogue)
        if (!setSettings(listOf(ThemeEdits.key(id) to theme, SettingKeys.THEME to JsonPrimitive(id)))) return null
        return id
    }

    /** Saves the theme editor's changes to a custom theme (A416). */
    fun saveTheme(theme: JsonObject) {
        val id = (theme["id"] as? JsonPrimitive)?.content ?: return
        changeSetting(ThemeEdits.key(id), theme)
    }

    /** Deletes a custom theme everywhere; if it is chosen, its base is chosen instead, as on the web. */
    fun deleteTheme(theme: JsonObject) {
        val id = (theme["id"] as? JsonPrimitive)?.content ?: return
        val deletion = ThemeEdits.deletion(theme, ThemeCatalogue.bundled)
        scope.launch {
            val chosen = store.settingsNow().settings.themeId == id
            setSettings(listOfNotNull(ThemeEdits.key(id) to deletion, (SettingKeys.THEME to deletion["base"]).takeIf { chosen }))
        }
    }

    /**
     * Feedback that was waiting in the phone's own database (T49, A796; A1010): no notebook's
     * pass sends it, so it goes when the app comes to the front and when a GitHub token is saved.
     * New feedback waits in the notebook's graph it was sent from.
     */
    val feedbackOutbox = FeedbackOutbox(
        database.feedbackOutbox(),
        File(context.filesDir, "feedback/outbox"),
        githubFeedback,
        onRetry = { sendFeedbackSoon() },
    )

    init {
        // A token saved or replaced in Settings → GitHub sends what waited (A1012).
        githubToken.onChange { if (githubToken.hasToken) githubTokenSaved() }
    }

    /**
     * Starts work no screen owns (a sync, an outbox's send) on the process scope, and reports a
     * failure to [errors], which feedback's context lists (A791, review A11). Cancellation is not a
     * failure, and nor is being offline. Work a screen starts for itself belongs on the screen's
     * own scope.
     */
    fun launchReporting(context: CoroutineContext = Dispatchers.IO, block: suspend CoroutineScope.() -> Unit): Job =
        scope.launch(context) { attempt { block() }.onFailure(::reportUnlessOffline) }

    /** A failure for [errors], unless it is only the network being away (A791 leaves those out). */
    fun reportUnlessOffline(error: Throwable) {
        if (error !is java.io.IOException) errors.report(error)
    }

    private fun sendFeedbackSoon() {
        launchReporting { feedbackOutbox.sendDue() }
    }

    /**
     * A GitHub token was saved (A1012): every outbox on the phone, the app's and each git
     * notebook's open here, sends what waited for one.
     */
    private fun githubTokenSaved() {
        val outboxes = listOf(feedbackOutbox) + gitIfAny?.madeGraphs().orEmpty().map { it.feedbackOutbox }
        // One outbox that fails does not keep the others from sending.
        for (outbox in outboxes) launchReporting { outbox.tokenSaved() }
    }

    /**
     * Git notebooks on this phone (T50 G7, G8): the app's one hub. Made on first use, so a phone
     * without any never starts a page.
     */
    private val gitHub = lazy {
        makeHub?.invoke(this) ?: GitNotebookHub(
            appContext,
            main = { this },
            box = KeystoreSecretBox("penmoss.git-notebooks"),
            owner = gitOwner,
        )
    }
    val git: GitNotebookHub by gitHub

    /** The hub if this phone has, or had, a git notebook; null loads nothing of them (lists, journal). */
    val gitIfAny: GitNotebookHub?
        get() = if (gitHub.isInitialized() || GitNotebookHub.anyEver(appContext)) git else null

    /**
     * Whether a validated network is up, as feedback's context says it (A331). The device has
     * nothing of its own to sync when one comes back: each open notebook's screens sync every
     * minute (A825).
     */
    val onlineAgain = OnlineAgain {}

    /**
     * Tells the log's scrubber (PEN-137, scrub #1) the names it replaces: the GitHub login and each
     * notebook's name, repository and branch, as the notebooks on this phone change.
     */
    fun followLogNames() {
        scope.launch {
            val hub = gitIfAny ?: return@launch
            hub.list.collect { views ->
                PenmossLog.known(
                    ErrorScrub.Known(
                        login = attempt { githubToken.login() }.getOrNull(),
                        notebooks = views.map { it.name },
                        repositories = views.flatMap { listOf(it.remote, it.repository) },
                        branches = views.map { it.branch },
                    ),
                )
            }
        }
    }

    /** The app came to the front: feedback that waited goes, and the Journal notebook pulls the device's settings. */
    fun cameToFront() {
        sendFeedbackSoon()
        // The device's settings live in the Journal notebook (A1014): pulled on focus, so another
        // device's change shows (the notebook's own screens pull it every minute while open).
        val hub = gitIfAny
        val id = hub?.journal()
        if (hub != null && id != null) launchReporting { hub.syncNow(id) }
    }

    /** The app left the screen: git notebooks sync what waits once, and a run follows soon for the rest (A825, G8). */
    fun leftScreen() {
        if (gitHub.isInitialized()) git.leftScreen()
    }
}

/** The app's HTTP client, as [DeviceGraph.http] is made. */
fun newHttp(): OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(60, TimeUnit.SECONDS)
    .callTimeout(3, TimeUnit.MINUTES)
    .build()
