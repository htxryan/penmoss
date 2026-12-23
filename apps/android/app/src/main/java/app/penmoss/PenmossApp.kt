package app.penmoss

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.annotation.VisibleForTesting
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.work.Configuration
import app.penmoss.ai.AiKeyStore
import app.penmoss.analytics.Analytics
import app.penmoss.analytics.AnalyticsCatalogue
import app.penmoss.analytics.AnalyticsFormat
import app.penmoss.analytics.AnalyticsWork
import app.penmoss.capture.ClipRenderService
import app.penmoss.editor.NotePages
import app.penmoss.editor.WebPictureSettings
import app.penmoss.engine.attempt
import app.penmoss.engine.keys.ShortcutCatalogue
import app.penmoss.engine.settings.ThemeCatalogue
import app.penmoss.feedback.PrefsFeedbackLedger
import app.penmoss.git.GitNotebookHub
import app.penmoss.git.GitWorkerFactory
import app.penmoss.log.PenmossLog
import app.penmoss.ui.common.LucideAssets
import app.penmoss.ui.note.PanelMemory
import app.penmoss.updates.ReleaseNotesStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** The preferences files the first screens read. */
private val FIRST_PREFS = listOf(PrefsFeedbackLedger.PREFS, WebPictureSettings.PREFS, AiKeyStore.PREFS, ReleaseNotesStore.PREFS, PanelMemory.FILE)

class PenmossApp : Application(), Configuration.Provider {
    /** The app's graph (A1469): each git notebook's screens run on a [NotebookGraph] its hub builds. */
    lateinit var graph: DeviceGraph
        private set

    /** Robolectric tests of the activities run against a graph of their own (an in-memory database, a fake API). */
    @VisibleForTesting
    fun useGraph(replacement: DeviceGraph) {
        graph = replacement
    }

    /** WorkManager starts on demand with git notebooks' worker factory (T50 G8, A881); its default start-up is off in the manifest. */
    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder()
            .setWorkerFactory(GitWorkerFactory { graph.git })
            .build()

    /** Short of memory with the app out of sight: the editor's page kept for the next note goes (PEN-294). */
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) NotePages.Warm.drop()
    }

    override fun onCreate() {
        super.onCreate()
        // Debug builds log the main thread's disk reads and writes (PEN-292).
        if (BuildConfig.DEBUG) DebugStrictMode.install()
        // The web clip renderer's own process (PEN-213): a web view that may draw a whole page,
        // with its own web data, and nothing of the app's start-up.
        if (getProcessName().endsWith(ClipRenderService.PROCESS)) {
            android.webkit.WebView.setDataDirectorySuffix("clip")
            android.webkit.WebView.enableSlowWholeDocumentDraw()
            return
        }
        // The catalogues the app ships, read and parsed off the main thread while it starts (PEN-298):
        // the first event and the theme wait for them.
        Thread({
            runCatching { AnalyticsCatalogue.bundled }
            runCatching { ThemeCatalogue.bundled }
        }, "penmoss-catalogues").start()
        // And what the first screens would read on the main thread, or wait for behind each other:
        // the preferences files (asking for one starts its read), the shortcuts, Lucide's icons.
        Thread({
            for (file in FIRST_PREFS) runCatching { getSharedPreferences(file, MODE_PRIVATE) }
            runCatching { ShortcutCatalogue.bundled }
            runCatching { LucideAssets.icons(this) }
        }, "penmoss-first-screens").start()
        // The app's own log (PEN-137): scrubbed, rotated and aged on this phone, whatever the answer below.
        PenmossLog.install(this)
        // Usage analytics (PEN-137): recorded on this phone whatever the answer, sent only with it.
        val http = newHttp()
        val analytics = runCatching {
            AnalyticsWork.create(
                this,
                http,
                CoroutineScope(SupervisorJob() + Dispatchers.Default),
                onLimits = PenmossLog::applyLimits,
            )
        }.getOrNull()
        Analytics.install(analytics)
        graph = DeviceGraph(this, analytics = analytics, http = http)
        analytics?.let { service ->
            Analytics.record("app", "launch")
            graph.scope.launch(Dispatchers.IO) {
                attempt { service.followLimits() }
                attempt { service.prune() }
            }
        }
        // What scrub #1 knows: the GitHub login, the notebooks' names, repositories and branches.
        graph.followLogNames()
        // What the Penmoss server's sign-in and sync left on a phone that had them (T59, A1041).
        ServerLeftovers.forget(this)
        graph.followJournalSettings()
        registerActivityLifecycleCallbacks(graph.activities)
        // Git notebooks' background runs follow the notebooks on this phone (G8); a phone that
        // never had one loads nothing of them.
        if (GitNotebookHub.anyEver(this)) graph.git.scheduleWork()
        val connectivity = getSystemService(ConnectivityManager::class.java)
        ProcessLifecycleOwner.get().lifecycle.addObserver(
            object : DefaultLifecycleObserver {
                private var inFront: Job? = null
                private var since = 0L

                override fun onStart(owner: LifecycleOwner) {
                    graph.cameToFront()
                    since = System.currentTimeMillis()
                    Analytics.record("app", "foreground")
                    inFront?.cancel()
                    inFront = graph.analytics?.whileInFront()
                    runCatching {
                        connectivity ?: return@runCatching
                        val active = connectivity.activeNetwork
                        val validated = active?.let { connectivity.getNetworkCapabilities(it) }
                            ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
                        graph.onlineAgain.registered(active, validated)
                        connectivity.registerDefaultNetworkCallback(graph.onlineAgain)
                    }
                }

                override fun onStop(owner: LifecycleOwner) {
                    runCatching { connectivity?.unregisterNetworkCallback(graph.onlineAgain) }
                    graph.leftScreen()
                    inFront?.cancel()
                    inFront = null
                    Analytics.record(
                        "app",
                        "background",
                        mapOf("active" to AnalyticsFormat.durationBucket(System.currentTimeMillis() - since)),
                    )
                    graph.analytics?.leftScreen()
                }
            },
        )
    }
}

val Context.graph: DeviceGraph get() = (applicationContext as PenmossApp).graph

/**
 * Tells the app a network came back while it is in front (A331): once the system has validated
 * it (it reaches the internet, so the pass does not fail on a captive portal or a network still
 * starting), and not the network that was already up when the app came to the front, which
 * that pass covers. Callbacks come on the system's thread; [onBack] only asks for a pass.
 */
class OnlineAgain(private val onBack: () -> Unit) : ConnectivityManager.NetworkCallback() {
    @Volatile
    private var current: Network? = null

    private val up = MutableStateFlow(true)

    /**
     * Whether a validated network is up, as far as the app has seen while in front (true until
     * it knows).
     */
    val online: StateFlow<Boolean> = up

    /** Called before registering: the network already up, if validated, is not news. */
    fun registered(active: Network?, validated: Boolean) {
        current = if (validated) active else null
        up.value = validated
    }

    override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
        if (!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) || network == current) return
        current = network
        up.value = true
        onBack()
    }

    override fun onLost(network: Network) {
        if (network == current) {
            current = null
            up.value = false
        }
    }
}
