package app.penmoss.ui.note

import android.view.inputmethod.InputMethodManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.editor.EditorUiState
import app.penmoss.editor.NoteClipboard
import app.penmoss.editor.PickedPictures
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.search.SearchNavCore
import app.penmoss.engine.settings.Bookmark
import app.penmoss.engine.settings.Bookmarks
import app.penmoss.engine.settings.FontSettings
import app.penmoss.engine.settings.QuickAccess
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.readableTheme
import app.penmoss.ui.common.say
import app.penmoss.ui.settings.descriptionUnderTitle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Pictures one trip to the photo picker may bring. */
private const val MAX_PICKED = 10

/** The fonts until the settings are read: the theme's own, at the default size (A944). */
private val DEFAULT_FONTS = ToEditor.Fonts(
    FontSettings.THEME,
    FontSettings.THEME,
    FontSettings.PHONE_SIZE_DEFAULT,
)

/**
 * Pins [noteId] to Quick Access or unpins it (T51, A946), a note's or a base's; what to say.
 */
internal fun toggleQuickAccess(graph: NotebookGraph, noteId: String): Said {
    val now = graph.device.settings.value
    val next = Bookmarks.toggledNote(now.settings.bookmarks, noteId)
    return when {
        !now.known -> Said(QUICK_ACCESS_UNKNOWN, SnackbarTone.Error)
        next == null -> Said("Quick Access is full: it holds ${QuickAccess.MAX} bookmarks. Remove one to pin this note.", SnackbarTone.Error)
        else -> {
            graph.device.changeSettings(Bookmarks.settings(next))
            Said(if (noteId in Bookmarks.notes(next)) "Pinned to Quick Access." else "Unpinned from Quick Access.", SnackbarTone.Done)
        }
    }
}

private const val QUICK_ACCESS_UNKNOWN = "Quick Access can be changed once the phone has synced with Penmoss."

/**
 * Adds the heading above the caret to Quick Access (PEN-370), [heading] as the note shows it;
 * what to say.
 */
internal fun bookmarkHeading(graph: NotebookGraph, noteId: String, heading: String?): Said {
    val now = graph.device.settings.value
    if (!now.known) return Said(QUICK_ACCESS_UNKNOWN, SnackbarTone.Error)
    val text = heading?.trim().orEmpty()
    if (text.isEmpty()) return Said("Put the cursor under a heading to add it to Quick Access.", SnackbarTone.Info)
    val item = Bookmark.Heading(Bookmarks.newId("heading"), noteId, text.take(SearchNavCore.MAX_BOOKMARK_NAME))
    if (Bookmarks.find(now.settings.bookmarks, item) != null) return Said("“$text” is already in Quick Access.", SnackbarTone.Info)
    val ok = graph.device.changeBookmarks { Bookmarks.added(it, item) }
    return if (ok) {
        Said("Added “$text” to Quick Access.", SnackbarTone.Done)
    } else {
        Said("Quick Access is full: it holds ${QuickAccess.MAX} bookmarks. Remove one to add this heading.", SnackbarTone.Error)
    }
}

/**
 * Creates [NoteScreenModel] and wires lifecycle, theme/font/symbol/IME sync, activity pickers,
 * snackbar notices, and new-note keyboard/template/title focus (A6, PEN-412).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun rememberNoteScreenModel(
    graph: NotebookGraph,
    noteId: String,
    nav: NoteNav,
    launch: NoteLaunch,
): NoteScreenModel {
    val context = LocalContext.current
    val screenScope = rememberCoroutineScope()
    val note = remember(noteId) { NoteScreenModel(graph, noteId, context, screenScope, nav, launch) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(MAX_PICKED)) { uris ->
        if (uris.isEmpty()) {
            note.controller.refocus()
            return@rememberLauncherForActivityResult
        }
        graph.device.launchReporting(Dispatchers.Main.immediate) {
            val pictures = withContext(Dispatchers.IO) { uris.map { PickedPictures.read(context.contentResolver, it) } }
            if (pictures.any { it == null }) note.controller.notify("A picture could not be read, or is over 50 MB.")
            note.holder[0]?.requestFocus()
            note.controller.insertPictures(pictures.filterNotNull())
        }
    }
    val pickFiles = rememberNoteFiles(note.controller.files, graph.device.scope, note.snackbar, onRefocus = note::focusPage)
    note.pickPictures = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    note.pickFiles = pickFiles

    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(noteId, lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) note.controller.flush()
            when (event) {
                Lifecycle.Event.ON_RESUME -> note.controller.screenShown(true)
                Lifecycle.Event.ON_PAUSE -> note.controller.screenShown(false)
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            note.dispose()
        }
    }

    val appearance by graph.device.appearance.collectAsStateWithLifecycle()
    val dark = appearance.isDark(isSystemInDarkTheme())
    LaunchedEffect(note.services, appearance.theme, dark) {
        appearance.theme?.let { note.services.setTheme(ToEditor.Theme(readableTheme(it), if (dark) "dark" else "light")) }
    }
    val fullWidth by remember { graph.device.settings.map { it.settings.fullWidth }.distinctUntilChanged() }.collectAsStateWithLifecycle(false)
    LaunchedEffect(note.services, fullWidth) { note.services.setWidth(ToEditor.Width(fullWidth)) }
    val underTitle by remember {
        graph.device.settings.map { descriptionUnderTitle(it.settings.values) }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(false)
    LaunchedEffect(note.services, underTitle) { note.services.setUnderTitle(ToEditor.UnderTitle(underTitle)) }
    val fonts by remember {
        graph.device.settings.map { ToEditor.Fonts(it.settings.interfaceFont, it.settings.noteFont, it.settings.noteFontSize) }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(DEFAULT_FONTS)
    LaunchedEffect(note.services, fonts) { note.services.setFonts(fonts) }
    LaunchedEffect(note.services, note.symbols) { note.services.setSymbols(ToEditor.Symbols(note.symbols)) }

    val imeVisible = WindowInsets.isImeVisible
    val configuration = LocalConfiguration.current
    val typing = imeVisible || hasHardwareKeyboard(configuration)
    LaunchedEffect(note.services, typing) { note.services.setIme(ToEditor.Ime(typing)) }

    LaunchedEffect(note.controller) { note.controller.notices.collect { note.say(Said(it, SnackbarTone.Info)) } }
    LaunchedEffect(note.services) {
        note.copies.collect { (copy, merged) ->
            val shown = note.snackbar.showSnackbar(
                if (merged) "More edits this phone could not sync were added to “${copy.title}”."
                else "Edits this phone could not sync are kept in “${copy.title}”.",
                actionLabel = "Open",
                duration = SnackbarDuration.Long,
            )
            if (shown == SnackbarResult.ActionPerformed) nav.onOpenNote(copy.id)
        }
    }
    val recentLinkers by remember { graph.store.index.observeRecentLinkers() }.collectAsStateWithLifecycle(emptySet())
    LaunchedEffect(note.backlinks, note.linkingHere, recentLinkers) { note.backlinks.localChanged(note.linkingHere, recentLinkers) }

    val initialCreate = remember(noteId) { launch.create }
    val isNew = initialCreate != null
    var keyboardRaised by rememberSaveable(noteId) { mutableStateOf(false) }
    LaunchedEffect(note.editor.phase) {
        if (!isNew || keyboardRaised || note.editor.phase != EditorUiState.Phase.READY || note.editor.readOnly) return@LaunchedEffect
        val view = note.holder[0] ?: return@LaunchedEffect
        keyboardRaised = true
        view.requestFocus()
        view.context.getSystemService(InputMethodManager::class.java)?.showSoftInput(view, 0)
    }
    var templateStarted by rememberSaveable(noteId) { mutableStateOf(false) }
    LaunchedEffect(note.editor.phase) {
        val asked = initialCreate ?: return@LaunchedEffect
        if (templateStarted || note.editor.phase != EditorUiState.Phase.READY || note.editor.readOnly) return@LaunchedEffect
        templateStarted = true
        note.applyNewNoteTemplate(asked)
    }
    var titleFocused by rememberSaveable(noteId) { mutableStateOf(false) }
    LaunchedEffect(note.editor.phase, launch.focusTitle) {
        if (!launch.focusTitle || titleFocused || note.editor.phase != EditorUiState.Phase.READY || note.editor.readOnly) return@LaunchedEffect
        titleFocused = true
        note.controller.focusTitle()
    }

    LaunchedEffect(note.tools) {
        note.tools.clips.collect { clip -> NoteClipboard.write(context, clip)?.let { note.say(Said(it, SnackbarTone.Error)) } }
    }
    LaunchedEffect(note.tools) {
        note.tools.deleted.collect { label ->
            launch {
                val shown = note.snackbar.say("$label deleted", SnackbarTone.Done, actionLabel = "Undo", duration = SnackbarDuration.Long)
                if (shown == SnackbarResult.ActionPerformed) note.tools.undoDelete()
            }
        }
    }
    PicturesFailedNotice(note.picturesFailed, note.snackbar, onRetry = note::retryPictures)
    LaunchedEffect(note.comments) { note.comments.requests.collect { note.openPanel(PanelTab.COMMENTS) } }
    return note
}
