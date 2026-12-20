package app.penmoss.ui.keys

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.git.LaunchPrefs
import app.penmoss.ui.DeepLinkInbox
import app.penmoss.ui.MainActivity

/**
 * What the app's commands do on any screen (T40 P9, PL9, A494): each opens its screen or does its
 * action, as the web's do. Lambdas, so the screens test without the app's graph.
 */
data class RootActions(
    val open: (route: String) -> Unit,
    val home: () -> Unit,
    val search: () -> Unit,
    /** Search with its actions listed first, the web's palette (T40 P6, FD6). */
    val palette: () -> Unit = search,
    val today: () -> Unit,
    val thisWeek: () -> Unit,
    val newNote: () -> Unit,
    val newFolder: () -> Unit,
    /** New Base (PEN-27): a base at the top level, opened, as the Mac's `base.new`. */
    val newBase: () -> Unit = {},
    /** New Page… (PEN-297): a page at the top level, opened, as the Mac's `page.new`. */
    val newPage: () -> Unit = {},
    /** New Note from Template… (PEN-363): the template picker, then the note at the top level. */
    val newFromTemplate: () -> Unit = {},
    /** Open Random Note (PEN-373): a note of the notebook, never the one in front. */
    val randomNote: () -> Unit = {},
    val sort: (mode: String) -> Unit,
    val capture: () -> Unit,
    val toggleDark: () -> Unit,
    val toggleFullWidth: () -> Unit,
    /** The graph of every note (T40 P7, LK7). */
    val graph: () -> Unit = {},
    /** Send feedback (T49): captures the screen in front, then opens the form over it. */
    val feedback: () -> Unit = {},
    /** Waits until the screen in front can open another (a launcher shortcut at a cold start). */
    val settled: suspend () -> Unit = {},
)

/** The routes the root's commands open (the screens' own route names). */
object CommandRoutes {
    const val SETTINGS = "settings"
    const val SHORTCUTS = "settings/shortcuts"
    const val APPEARANCE = "settings/appearance"
    const val DAILY = "settings/daily"
    const val DISPLAY = "settings/display"
    const val NOTE = "settings/note"
    const val SYMBOLS = "settings/symbols"

    /** Settings → Templates (PEN-363): the notebook's Templates folder. */
    const val TEMPLATES = "settings/templates"

    /** Settings → Git notebooks (T50 G7, A856). */
    const val GIT_NOTEBOOKS = "settings/git"
    /** Feedback still on the phone and the GitHub token (T59, A1046). */
    const val ABOUT = "settings/about"

    /** Settings → Privacy (PEN-137). */
    const val PRIVACY = "settings/privacy"
    const val TRASH = "trash"
    const val JOURNAL = "journal"

    /** Tags (T40 P6; A1677): the notebook's tags and what each means. */
    const val TAGS = "tags"

    /** Properties (PEN-377): every property, its type and notes; rename, retype or delete one. */
    const val PROPERTIES = "properties"
    /** Tasks across notes (PEN-214): open and completed checklist items. */
    const val TASKS = "tasks"
}

/**
 * The commands every screen has (T40 P9, A494), registered while the notes' screens are shown;
 * a screen in front registers its own over them (a folder's New note files there). Also acts on
 * a launcher shortcut's New note, Today or Search (PL3, A496) once these screens are up; its
 * note opens as a deep link's does, through the same [inbox].
 */
@Composable
fun RootCommands(actions: RootActions, inbox: DeepLinkInbox) {
    RegisterCommand("app.palette") { actions.palette() }
    RegisterCommand("app.quickOpen") { actions.search() }
    RegisterCommand("app.search") { actions.search() }
    RegisterCommand("app.cheatsheet") { actions.open(CommandRoutes.SHORTCUTS) }
    RegisterCommand("app.shortcuts") { actions.open(CommandRoutes.SHORTCUTS) }
    RegisterCommand("app.settings") { actions.open(CommandRoutes.SETTINGS) }
    RegisterCommand("app.gitNotebooks") { actions.open(CommandRoutes.GIT_NOTEBOOKS) }
    RegisterCommand("app.status") { actions.open(CommandRoutes.ABOUT) }
    RegisterCommand("app.privacy") { actions.open(CommandRoutes.PRIVACY) }
    RegisterCommand("app.sendFeedback") { actions.feedback() }
    RegisterCommand("app.appearance") { actions.open(CommandRoutes.APPEARANCE) }
    RegisterCommand("app.display") { actions.open(CommandRoutes.DISPLAY) }
    RegisterCommand("app.symbols") { actions.open(CommandRoutes.SYMBOLS) }
    RegisterCommand("theme.switch") { actions.open(CommandRoutes.APPEARANCE) }
    RegisterCommand("journal.settings") { actions.open(CommandRoutes.DAILY) }
    RegisterCommand("journal.calendar") { actions.open(CommandRoutes.JOURNAL) }
    RegisterCommand("app.trash") { actions.open(CommandRoutes.TRASH) }
    RegisterCommand("app.home") { actions.home() }
    // Go to Homepage (PEN-372): the note Set as Homepage chose on this phone, in its notebook.
    val context = LocalContext.current
    // With none chosen yet, Settings → Note, where Launch says how to choose one.
    RegisterCommand("app.homepage") {
        val home = LaunchPrefs.homepage(context)
        if (home == null) actions.open(CommandRoutes.NOTE) else MainActivity.openNotebook(context, home.localId, note = home.noteId)
    }
    RegisterCommand("journal.today") { actions.today() }
    RegisterCommand("journal.thisWeek") { actions.thisWeek() }
    RegisterCommand("note.new") { actions.newNote() }
    RegisterCommand("folder.new") { actions.newFolder() }
    RegisterCommand("base.new") { actions.newBase() }
    RegisterCommand("page.new") { actions.newPage() }
    RegisterCommand("folder.sortManual") { actions.sort("manual") }
    RegisterCommand("folder.sortAlpha") { actions.sort("alpha") }
    RegisterCommand("folder.sortModified") { actions.sort("modified") }
    RegisterCommand("app.capture") { actions.capture() }
    RegisterCommand("theme.toggleDark") { actions.toggleDark() }
    RegisterCommand("note.fullWidth") { actions.toggleFullWidth() }
    RegisterCommand("app.graph") { actions.graph() }
    RegisterCommand("app.tags") { actions.open(CommandRoutes.TAGS) }
    RegisterCommand("app.properties") { actions.open(CommandRoutes.PROPERTIES) }
    // Templates (PEN-363) and Open Random Note (PEN-373).
    RegisterCommand("app.templates") { actions.open(CommandRoutes.TEMPLATES) }
    RegisterCommand("note.newFromTemplate") { actions.newFromTemplate() }
    RegisterCommand("note.random") { actions.randomNote() }
    RegisterCommand("app.tasks") { actions.open(CommandRoutes.TASKS) }

    val launched by inbox.action.collectAsStateWithLifecycle()
    LaunchedEffect(launched) {
        val action = launched ?: return@LaunchedEffect
        actions.settled()
        when (action) {
            LauncherAction.NewNote -> actions.newNote()
            LauncherAction.Today -> actions.today()
            LauncherAction.Search -> actions.search()
            LauncherAction.ThisWeek -> actions.thisWeek()
            // Offered as a link (MainActivity), so never here.
            is LauncherAction.OpenNote -> Unit
        }
        inbox.acted(action)
    }
}

/** What a folder's screen does with the folder commands (T40 P9): its own folder, not the top level. */
@Composable
fun FolderCommands(
    newNote: () -> Unit,
    newFolder: () -> Unit,
    sort: (String) -> Unit,
    newBase: () -> Unit = {},
    newPage: () -> Unit = {},
    /** New Note from Template… (PEN-363): the note goes in this folder. */
    newFromTemplate: (() -> Unit)? = null,
) {
    RegisterCommand("note.new") { newNote() }
    if (newFromTemplate != null) RegisterCommand("note.newFromTemplate") { newFromTemplate() }
    RegisterCommand("folder.new") { newFolder() }
    RegisterCommand("base.new") { newBase() }
    RegisterCommand("page.new") { newPage() }
    RegisterCommand("folder.sortManual") { sort("manual") }
    RegisterCommand("folder.sortAlpha") { sort("alpha") }
    RegisterCommand("folder.sortModified") { sort("modified") }
}
