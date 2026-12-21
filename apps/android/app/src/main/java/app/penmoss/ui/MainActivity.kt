package app.penmoss.ui

import android.app.ActivityManager
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.Menu
import android.view.View
import android.view.ViewTreeObserver
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.penmoss.analytics.WindowEvents
import app.penmoss.editor.EditorWebView
import app.penmoss.engine.attempt
import app.penmoss.engine.notes.DeepLink
import app.penmoss.engine.notes.DeepLinks
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.git.GitNotebookActivity
import app.penmoss.git.LastPlace
import app.penmoss.git.LaunchPrefs
import app.penmoss.git.LaunchStep
import app.penmoss.git.NotebooksHome
import app.penmoss.git.OnLaunch
import app.penmoss.git.launchStep
import app.penmoss.graph
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.common.followShownVariant
import app.penmoss.ui.keys.AppCommands
import app.penmoss.ui.keys.LauncherAction
import app.penmoss.ui.keys.LauncherShortcuts
import app.penmoss.ui.keys.LocalAppCommands
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The app's one activity (T32; T59, A1040; PEN-293, A1806): every notebook's screens, and All
 * Notebooks, which is the first run with none yet. There is no sign-in and no personal notes.
 *
 * A cold start opens straight on where the app was left (A1624), else the primary notebook's notes
 * list (A1608), with the system's splash screen up while it reads which: no second activity, and
 * one card in Recents for the whole app. Opening another notebook brings its screens to the front
 * here ([NotebookStack]); Back from its first screen returns to the one before.
 *
 * It also takes note links from other apps (T40 P7, PL5, A476): `penmoss://note/<id>` opens the
 * note in the git notebook that holds it (`penmoss://capture` opens the capture sheet,
 * CaptureActivity); anything else is ignored, and a link never creates, moves or deletes. A
 * launcher shortcut's New note, Today, This week and Search open the Journal notebook (A827).
 */
class MainActivity : ComponentActivity() {
    companion object {
        /** Show every notebook on this phone, over the notebook open (the drawer's All Notebooks, A1608). */
        const val EXTRA_ALL_NOTEBOOKS = "app.penmoss.ALL_NOTEBOOKS"

        /** A notebook to bring to the front, with [EXTRA_ACTION] or [EXTRA_NOTE] for its screens. */
        const val EXTRA_LOCAL_ID = "app.penmoss.git.localId"

        /** Today or This week, when the notebook is the Journal notebook (A827). */
        const val EXTRA_ACTION = "app.penmoss.git.action"

        /** A note to open, from a `penmoss://note/<id>` link or a launcher shortcut (A1040). */
        const val EXTRA_NOTE = "app.penmoss.git.note"

        private const val STATE_STACK = "app.penmoss.stack"
        private const val STATE_LAND = "app.penmoss.land"

        /** How long the splash may wait to learn where to open before All Notebooks shows. */
        private const val DECIDE_MS = 5_000L

        /**
         * Brings [localId]'s screens to the front, then [action] or [note] in them. From the app's
         * own screens it happens in place; from anywhere else (the capture sheet) through an intent.
         */
        fun openNotebook(context: Context, localId: String, action: LauncherAction? = null, note: String? = null) {
            val main = context.findMain()
            if (main != null) {
                main.show(localId, action, note)
                return
            }
            context.startActivity(
                Intent(context, MainActivity::class.java)
                    .putExtra(EXTRA_LOCAL_ID, localId)
                    .apply { if (action != null) putExtra(EXTRA_ACTION, action.name) }
                    .apply { if (note != null) putExtra(EXTRA_NOTE, note) }
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        }

        /** All Notebooks, over the notebook open. */
        fun openAllNotebooks(context: Context) {
            val main = context.findMain()
            if (main != null) {
                main.stack.openHome()
                return
            }
            context.startActivity(
                Intent(context, MainActivity::class.java).putExtra(EXTRA_ALL_NOTEBOOKS, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        }

        private tailrec fun Context.findMain(): MainActivity? = when (this) {
            is MainActivity -> this
            is ContextWrapper -> baseContext.findMain()
            else -> null
        }
    }

    /** A hardware keyboard's app shortcuts, with the synced bindings (T40 P9, PL9, A494). */
    private val commands = AppCommands()

    /** What shows: the notebooks opened here and All Notebooks; empty until it is decided. */
    internal lateinit var stack: NotebookStack
        private set

    /** All Notebooks shows as the app opened, until the usage question is answered: then land (PEN-137). */
    private var landAfterGate = false

    /** The notebook told it is in front (A825), so it is told again when it no longer is. */
    private var fronted: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        stack = NotebookStack.restore(savedInstanceState?.getStringArrayList(STATE_STACK))
        landAfterGate = savedInstanceState?.getBoolean(STATE_LAND) == true
        // The splash stays up until the app knows where it opens (PEN-293): no empty frame first.
        val content = findViewById<View>(android.R.id.content)
        content.viewTreeObserver.addOnPreDrawListener(
            object : ViewTreeObserver.OnPreDrawListener {
                override fun onPreDraw(): Boolean {
                    if (stack.top == null) return false
                    content.viewTreeObserver.removeOnPreDrawListener(this)
                    return true
                }
            },
        )
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) { graph.settings.collect { commands.follow(it.settings.values) } }
        }
        // Launcher shortcuts (A496): the fixed four, and the notes opened here last. Off the main
        // thread: reading the shortcuts there is a call to the system.
        lifecycleScope.launch(Dispatchers.IO) { attempt { LauncherShortcuts.publish(applicationContext) } }
        // The notebook in front syncs as it does (A825): told when it comes and when it goes.
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) { stack.shown.collect { front(stack.front) } }
        }
        // A notebook removed from this phone leaves the stack; with none left, All Notebooks shows.
        lifecycleScope.launch {
            graph.git.list.collect { views ->
                if (graph.git.loaded.value) stack.keepOnly(views.mapTo(HashSet()) { it.localId })
            }
        }
        if (savedInstanceState == null) {
            removeOldNotebookTasks()
            lifecycleScope.launch { decide(intent) }
        }
        setContent {
            // The theme chosen in Settings → Appearance (A305), and system bars to match it.
            val appearance by graph.appearance.collectAsStateWithLifecycle()
            val dark = appearance.isDark(isSystemInDarkTheme())
            LaunchedEffect(dark) { followShownVariant(dark) }
            PenmossTheme(appearance, dark) {
                CompositionLocalProvider(LocalAppCommands provides commands) { Shown() }
            }
        }
        // The window's size (PEN-174): one main window, through the first run too.
        WindowEvents.attach(this, "main")
    }

    @Composable
    private fun Shown() {
        val shown by stack.shown.collectAsStateWithLifecycle()
        val states = rememberSaveableStateHolder()
        // Back from a notebook's first screen goes to the one opened before it; the screens' own
        // Back (composed after this, so first to hear it) comes first.
        BackHandler(enabled = shown.size > 1) { stack.back() }
        LaunchedEffect(shown) {
            // A notebook brought forward keeps its screens' state; one that left the stack does not.
            stackKeys.filter { old -> shown.none { it.key == old } }.forEach(states::removeState)
            stackKeys = shown.map { it.key }
        }
        val top = shown.lastOrNull() ?: return
        key(top.key) {
            states.SaveableStateProvider(top.key) {
                when (top) {
                    NotebookStack.Shown.Home -> NotebooksHome(
                        graph,
                        onBack = { if (!stack.back()) finish() },
                        onOpen = { localId, guide -> show(localId, note = guide) },
                        land = landAfterGate && shown.size == 1,
                        onLand = {
                            landAfterGate = false
                            lifecycleScope.launch { land(graph.git.list.value.map { it.localId }) }
                        },
                    )
                    is NotebookStack.Shown.Notebook -> {
                        val notebook = runCatching { graph.git.graph(top.localId) }.getOrNull()
                        if (notebook == null) {
                            LaunchedEffect(top) { stack.keepOnly(graph.git.list.value.mapTo(HashSet()) { it.localId } - top.localId) }
                        } else {
                            LaunchedEffect(top) { title = graph.git.list.value.firstOrNull { it.localId == top.localId }?.name ?: "Penmoss" }
                            PenmossRoot(notebook, stack.inbox(top.localId))
                        }
                    }
                }
            }
        }
    }

    private var stackKeys: List<String> = emptyList()

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putStringArrayList(STATE_STACK, stack.save())
        outState.putBoolean(STATE_LAND, landAfterGate)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        lifecycleScope.launch { act(intent) }
    }

    override fun onPause() {
        super.onPause()
        val id = fronted ?: return
        fronted = null
        // A pause for the file picker or the share sheet is not a leave (#174 delta review).
        val leaving = isFinishing
        // The process scope, not the activity's: leaving closes the page after the activity is gone.
        graph.launchReporting(Dispatchers.Main.immediate) { graph.git.source(id).front(false, leaving) }
    }

    /** Tells the notebook now in front ([id]) so, and the one before it that it no longer is. */
    private suspend fun front(id: String?) {
        val before = fronted
        if (before == id) return
        fronted = id
        if (before != null) attempt { graph.git.source(before).front(false) }
        if (id != null) attempt { graph.git.source(id).front(true) }
    }

    /**
     * App shortcuts go first, ahead of the focused view (A494), except while the note's editor page
     * has focus: its page dispatches them and sends the app's commands back (A493).
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        commands.handle(event, inEditor = EditorWebView.handsKeysToPage(currentFocus)) || super.dispatchKeyEvent(event)

    /** Android's Meta+/ helper lists the shortcuts that work here now (FD8, A495). */
    override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>, menu: Menu?, deviceId: Int) {
        super.onProvideKeyboardShortcuts(data, menu, deviceId)
        data += commands.shortcutGroups()
    }

    /** Brings [localId]'s screens to the front here, then [action] or [note] in them. */
    internal fun show(
        localId: String,
        action: LauncherAction? = null,
        note: String? = null,
        restore: LastPlace? = null,
        fragment: String? = null,
    ) {
        val inbox = stack.inbox(localId)
        action?.let(inbox::offer)
        note?.let { inbox.offer(it, fragment) }
        restore?.takeIf { it.localId == localId }?.let(inbox::offer)
        stack.open(localId)
    }

    /**
     * Where a cold start opens: what [intent] asks for (a link, a launcher shortcut, a notebook),
     * else where the app was left (A1624), else the primary notebook's notes list (A1608). All
     * Notebooks when there is no notebook (the first run), or the usage question waits (PEN-137).
     */
    private suspend fun decide(intent: Intent?) {
        if (act(intent) && stack.top != null) return
        val landed = withTimeoutOrNull(DECIDE_MS) {
            graph.git.loaded.first { it }
            val views = graph.git.list.value
            val asked = graph.analytics?.let { analytics -> analytics.state.first { it != null }?.answered == true } ?: true
            if (views.isEmpty() || !asked) return@withTimeoutOrNull false
            land(views.map { it.localId })
            true
        }
        if (stack.top == null) {
            // The first run, or the usage question first: All Notebooks, which lands once it is answered.
            landAfterGate = landed != true
            stack.openHome()
        }
    }

    /**
     * What On Launch chose (PEN-372): where the app was left (A1624), when that notebook is still
     * here ([present]), else the primary's notes list (A1608); or today's note, the Homepage or a
     * new note.
     */
    private suspend fun land(present: List<String>) {
        if (present.isEmpty()) return
        val step = withContext(Dispatchers.IO) {
            val context = this@MainActivity
            // Without the Homepage plugin in the Primary Notebook, the last session (PEN-389); the
            // choice is kept for when it's on again.
            val journal = graph.git.journal()
            val homepageOn = journal != null && attempt {
                PluginFeatures.on(
                    graph.git.graph(journal).store.settings.pluginStatesNow(),
                    PluginFeatures.HOMEPAGE,
                )
            }.getOrDefault(false)
            launchStep(
                if (homepageOn) LaunchPrefs.choice(context) else OnLaunch.RESTORE,
                present,
                graph.git.journal(),
                LaunchPrefs.homepage(context),
                LastPlace.read(context),
            ) { localId, noteId -> attempt { graph.git.source(localId).graph.database.notes().note(noteId) }.getOrNull() }
        }
        when (step) {
            is LaunchStep.Today -> show(step.localId, LauncherAction.Today)
            is LaunchStep.New -> show(step.localId, LauncherAction.NewNote)
            is LaunchStep.Note -> show(step.localId, note = step.noteId)
            LaunchStep.Restore -> restore(present)
        }
    }

    /** Where the app was left (A1624), when that notebook is still here ([present]); else the primary's notes list (A1608). */
    private suspend fun restore(present: List<String>) {
        val last = withContext(Dispatchers.IO) { LastPlace.read(this@MainActivity) }?.takeIf { it.localId in present }
        if (last != null) {
            show(last.localId, restore = last)
            return
        }
        val journal = withContext(Dispatchers.IO) { graph.git.journal() }
        show(journal?.takeIf { it in present } ?: present.first())
    }

    /** Where an intent asks the app to open ([openingOf]). */
    internal sealed interface Opening {
        /** A notebook's screens, with a launcher shortcut's [action] or a [note] for them. */
        data class Notebook(
            val localId: String,
            val action: LauncherAction? = null,
            val note: String? = null,
            val fragment: String? = null,
        ) : Opening

        /** All Notebooks, over the notebook open. */
        data object AllNotebooks : Opening
    }

    /** Acts on what [intent] asks for; false when it asks for nothing here. */
    private suspend fun act(intent: Intent?): Boolean {
        when (val opening = openingOf(intent) ?: return false) {
            Opening.AllNotebooks -> stack.openHome()
            is Opening.Notebook -> show(opening.localId, opening.action, opening.note, fragment = opening.fragment)
        }
        return true
    }

    /**
     * Where [intent] asks the app to open: a notebook a screen of the app asked for, a launcher
     * shortcut's (T40 P9, PL3, A496), a note link's (T40 P7, PL5, A476), All Notebooks; null for
     * anything else, and for an intent Recents replays after Back closed the app (T40 P9 review
     * S5): acted on already, so never again.
     */
    internal suspend fun openingOf(intent: Intent?): Opening? {
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        if (intent.getBooleanExtra(EXTRA_ALL_NOTEBOOKS, false)) return Opening.AllNotebooks
        intent.getStringExtra(EXTRA_LOCAL_ID)?.let { localId ->
            if (graph.git.loaded.value && graph.git.list.value.none { it.localId == localId }) return null
            return Opening.Notebook(localId, LauncherAction.named(intent.getStringExtra(EXTRA_ACTION)), intent.getStringExtra(EXTRA_NOTE))
        }
        // A launcher shortcut: only through the app's own shortcut alias.
        when (val action = LauncherShortcuts.actionOf(intent)) {
            null -> Unit
            is LauncherAction.OpenNote -> return noteOpening(action.id)
            else -> {
                // The Journal notebook's screens act on it; with no notebook, the first run shows.
                val journal = withContext(Dispatchers.IO) { attempt { graph.git.journal() }.getOrNull() } ?: return null
                return Opening.Notebook(journal, action)
            }
        }
        // `penmoss://capture` goes to the capture sheet's own activity (the manifest's filter there).
        // Anything else is ignored: a link is data from another app.
        val note = deepLinkOf(intent) as? DeepLink.Note ?: return null
        return noteOpening(note.id, note.fragment)
    }

    /**
     * [noteId] in the git notebook that holds it, else in the Journal notebook. A short reference
     * (PEN-69) opens the note it names, in the notebook it names, when this phone has it.
     */
    private suspend fun noteOpening(noteId: String, fragment: String? = null): Opening? {
        if (noteId.contains('-')) {
            val (notebook, id) = attempt { graph.git.noteOfRef(noteId) }.getOrNull() ?: return null
            return Opening.Notebook(notebook, note = id, fragment = fragment)
        }
        val notebook = attempt { graph.git.notebookOfNote(noteId) }.getOrNull() ?: return null
        return Opening.Notebook(notebook, note = noteId, fragment = fragment)
    }

    /**
     * Each notebook had a task of its own before PEN-293: those left in Recents go, so the app is
     * one card there. A tap on one before this ran still opens here ([GitNotebookActivity]).
     */
    private fun removeOldNotebookTasks() {
        runCatching {
            getSystemService(ActivityManager::class.java).appTasks
                .filter { it.taskInfo?.baseIntent?.component?.className == GitNotebookActivity::class.java.name }
                .forEach { it.finishAndRemoveTask() }
        }
    }
}

/**
 * A deep link of [intent] (T40 P7, PL5): `penmoss://note/<ULID>` or `penmoss://capture`, read as
 * the Mac app reads them; null for anything else.
 */
internal fun deepLinkOf(intent: Intent?): DeepLink? {
    if (intent?.action != Intent.ACTION_VIEW) return null
    return DeepLinks.parse(intent.data?.toString())
}
