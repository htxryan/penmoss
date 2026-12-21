package app.penmoss.git

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import app.penmoss.git.firstrun.ConsentGate
import app.penmoss.git.firstrun.NotebookSteps
import app.penmoss.git.firstrun.rememberFirstRunDeps
import app.penmoss.ui.PenmossNavHost
import app.penmoss.ui.common.openUrl
import app.penmoss.ui.open
import app.penmoss.ui.settings.LocalPrimaryNotebookName
import app.penmoss.ui.settings.SettingsHost
import app.penmoss.ui.settings.SettingsRoutes
import app.penmoss.ui.settings.rememberPrimaryName
import app.penmoss.ui.settings.settingsRoutes

/**
 * All Notebooks (T50 G7, A828; T59, A1040; PEN-146; PEN-293): the git notebooks on this phone, each
 * bringing its screens to the front, with Add and a gear to Settings, which opens here too (not only from inside a
 * notebook). With none yet, the first run asks to add or create one; there is no sign-in and no
 * personal notes.
 */
@Composable
fun NotebooksHome(
    graph: app.penmoss.DeviceGraph,
    onBack: () -> Unit,
    /** Brings a notebook's screens to the front, on a note (the first run's guide, PEN-211) or its notes list. */
    onOpen: (localId: String, note: String?) -> Unit,
    /**
     * Shown as the app opened, until the usage question was answered (PEN-137): once it is, open
     * where the app opens ([onLand], A1608, A1624). All Notebooks in the drawer shows it without.
     */
    land: Boolean = false,
    onLand: () -> Unit = {},
) {
    val context = LocalContext.current
    val nav = rememberNavController()
    // Settings' (i) names the primary notebook on every Settings screen (A1560).
    CompositionLocalProvider(
        LocalPrimaryNotebookName provides rememberPrimaryName(graph),
    ) {
        PenmossNavHost(nav, startDestination = HOME_ROUTE) {
            composable(HOME_ROUTE) {
                val views by graph.git.list.collectAsStateWithLifecycle()
                val loaded by graph.git.loaded.collectAsStateWithLifecycle()
                // A notebook being set up keeps the first run on screen until its first sync (A1406).
                var held by rememberSaveable { mutableStateOf(false) }
                when {
                    // Until the list is read, an empty one says nothing: no first run flashes past.
                    !loaded -> Box(
                        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
                    )
                    views.isEmpty() || held -> NotebookSteps(
                        rememberFirstRunDeps(graph),
                        firstRun = true,
                        onHold = { held = it },
                        onDone = { localId, guide ->
                            held = false
                            // A notebook the first run made opens on its sample guide (PEN-211).
                            if (localId != null) onOpen(localId, guide)
                        },
                    )
                    // A phone with notebooks from before the usage question is asked it once, before Home (PEN-137, AC9).
                    else -> ConsentGate(graph.analytics, openUrl = context::openUrl) { when {
                    land -> {
                        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background))
                        LaunchedEffect(Unit) { onLand() }
                    }
                    else -> GitNotebooksRoute(
                        graph.git,
                        onOpen = { onOpen(it, null) },
                        onBack = onBack,
                        home = true,
                        onSettings = { nav.open(SettingsRoutes.HOME) },
                        onAddNotebook = { nav.open(SettingsRoutes.addNotebook(home = true)) },
                    )
                    } }
                }
            }
            settingsRoutes(SettingsHost(graph, nav, context))
        }
    }
}

/** The app's home's own route, under the Settings routes it shares with a notebook's screens. */
internal const val HOME_ROUTE = "notebooks"

/**
 * Rendered files someone edited by hand in the repository: the sync overwrote them from the
 * notes, which are the source, as the Mac's Settings and the CLI say. They said "read back", which
 * told Ryan his edits were kept when they were replaced (git's history still has them) (T39 pass 3, A893).
 */
internal fun handEditsText(paths: List<String>): String {
    val shown = paths.take(5).joinToString(", ") + if (paths.size > 5) "…" else ""
    return "Edited by hand: Penmoss wrote ${if (paths.size == 1) "it" else "these"} again from the notes (edit them in Penmoss): $shown"
}
