package app.penmoss.ui.search

import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.ui.graph.graphRoute
import app.penmoss.ui.open
import app.penmoss.ui.settings.SettingsRoutes
import app.penmoss.ui.trash.TrashRoutes

/**
 * What Search's actions reach (T40 P6, FD6): the screens and the app's own handlers, as the
 * web's commands reach theirs (`CommandsRoot.tsx`).
 */
internal class ActionTargets(
    /** Opens a screen by its route. */
    val open: (String) -> Unit,
    /** Back to Home, closing what is open (the web's `app.home`, "Close the note"). */
    val home: () -> Unit,
    /** New note, asking which folder (Home's +, NT9). */
    val newNote: () -> Unit,
    /** New folder at the top level (NT2). */
    val newFolder: () -> Unit,
    /** New Note from Template… (PEN-363) and Open Random Note (PEN-373). */
    val newFromTemplate: () -> Unit = {},
    val randomNote: () -> Unit = {},
    /** The quick-capture sheet (T34), as the tile and widget open it. */
    val capture: () -> Unit,
    /** Today's or this week's note, made from the template offline too (JR1, JR2). */
    val periodic: (PeriodKind) -> Unit,
    /** Light if dark is shown, dark otherwise, as the web's `toggleDarkMode` (ST3). */
    val toggleDark: () -> Unit,
    /** Send feedback (T49, D41): the screen behind is captured, then the form opens. */
    val feedback: () -> Unit = {},
    /** A plugin's block, in the note Search opened over (PEN-296 T5): Search closes first. */
    val insertBlock: (noteId: String, item: String) -> Unit = { _, _ -> },
)

/** A plugin block's action's id: `block:<note id>:<slash item>` (PEN-296 T5). */
internal fun blockActionId(noteId: String, item: String) = "$BLOCK_ACTION$noteId:$item"

private const val BLOCK_ACTION = "block:"

/** Runs the Search action [id] (a `{"search": true}` command of `commands-v1.json`); false when unknown. */
internal fun runSearchAction(id: String, to: ActionTargets): Boolean {
    if (id.startsWith(BLOCK_ACTION)) {
        val rest = id.removePrefix(BLOCK_ACTION)
        val at = rest.lastIndexOf(':')
        if (at <= 0) return false
        to.insertBlock(rest.substring(0, at), rest.substring(at + 1))
        return true
    }
    when (id) {
        // Settings → Keyboard shortcuts lists the keys and changes them (T40 P9, ST8, FD8).
        "app.cheatsheet", "app.shortcuts" -> to.open(app.penmoss.ui.keys.CommandRoutes.SHORTCUTS)
        "app.settings" -> to.open(SettingsRoutes.HOME)
        "app.gitNotebooks" -> to.open(app.penmoss.ui.keys.CommandRoutes.GIT_NOTEBOOKS)
        "app.status" -> to.open(app.penmoss.ui.keys.CommandRoutes.ABOUT)
        "app.privacy" -> to.open(SettingsRoutes.PRIVACY)
        "app.sendFeedback" -> to.feedback()
        "app.home" -> to.home()
        // Every note's graph, as Home's ⋮ → Graph opens it (T40 P7, LK7).
        "app.graph" -> to.open(graphRoute(null))
        // The notebook's tags, as Home's Tags opens them (A1677).
        "app.tags" -> to.open(app.penmoss.ui.keys.CommandRoutes.TAGS)
        // Every property, as the Mac's Properties page (PEN-377).
        "app.properties" -> to.open(app.penmoss.ui.keys.CommandRoutes.PROPERTIES)
        "app.tasks" -> to.open(app.penmoss.ui.keys.CommandRoutes.TASKS)
        "note.new" -> to.newNote()
        "app.capture" -> to.capture()
        "app.trash" -> to.open(TrashRoutes.TRASH)
        "journal.today" -> to.periodic(PeriodKind.DAILY)
        "journal.thisWeek" -> to.periodic(PeriodKind.WEEKLY)
        "journal.calendar" -> to.open("journal")
        "journal.settings" -> to.open(SettingsRoutes.DAILY)
        "folder.new" -> to.newFolder()
        "note.newFromTemplate" -> to.newFromTemplate()
        "note.random" -> to.randomNote()
        "app.templates" -> to.open(SettingsRoutes.TEMPLATES)
        "app.appearance", "theme.switch" -> to.open(SettingsRoutes.APPEARANCE)
        // Home's shortcuts, as the web's sidebar's (T42 on Android, ST12, A650).
        "app.display" -> to.open(SettingsRoutes.DISPLAY)
        // The line symbols (T44, ST13, A747).
        "app.symbols" -> to.open(SettingsRoutes.SYMBOLS)
        "theme.toggleDark" -> to.toggleDark()
        else -> return false
    }
    return true
}
