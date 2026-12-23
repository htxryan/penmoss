package app.penmoss.ui.tags

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.penmoss.NotebookGraph
import app.penmoss.data.NoteStore
import app.penmoss.ui.RootUi
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.collectKept
import app.penmoss.ui.common.say
import app.penmoss.ui.leave
import app.penmoss.ui.open
import app.penmoss.ui.settings.SettingsRoutes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

// Tags' routes: the tree and a tag's notes.
/** Tags' route (TG1, TG3; A1677): the tree and descriptions from Room, its menu and dialogs. */
@Composable
internal fun TagsRoute(graph: NotebookGraph, onBack: () -> Unit, onOpenTag: (String) -> Unit, onOpenAiSettings: () -> Unit) {
    val renamer = remember(graph) { GraphTagRenamer(graph) }
    val describer = remember(graph) { GraphTagDescriber(graph) }
    TagsRoute(graph.store, renamer, onBack, onOpenTag, describer, onOpenAiSettings)
}

@Composable
internal fun TagsRoute(
    store: NoteStore,
    renamer: TagRenamer,
    onBack: () -> Unit,
    onOpenTag: (String) -> Unit,
    describer: TagDescriber? = null,
    onOpenAiSettings: () -> Unit = {},
    /** How long Undo is offered; tests hold it open. */
    undoFor: Long = TAG_UNDO_MS,
) {
    // The work lives in a ViewModel (T10 of PEN-219): a rotation keeps it, leaving cancels it.
    val model = viewModel { TagsModel(store, renamer, describer) }
    val noteTags by model.noteTags.collectAsStateWithLifecycle()
    val tree by model.tree.collectAsStateWithLifecycle()
    val descriptions by model.descriptions.collectAsStateWithLifecycle()
    val unsent by model.unsent.collectAsStateWithLifecycle()
    val generating by model.generating.collectAsStateWithLifecycle()
    val askingAll by model.askingAll.collectAsStateWithLifecycle()
    val noProvider by model.noProvider.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    var menu by rememberSaveable { mutableStateOf<String?>(null) }
    var renaming by rememberSaveable { mutableStateOf<String?>(null) }
    var merging by rememberSaveable { mutableStateOf<String?>(null) }
    var deleting by rememberSaveable { mutableStateOf<String?>(null) }
    var describing by rememberSaveable { mutableStateOf<String?>(null) }

    // What a change said, as the Mac's tag toast; with Undo, offered for [undoFor], and what Undo
    // did. A snackbar still showing goes first.
    LaunchedEffect(model) {
        model.said.collect { said ->
            scope.launch {
                snackbar.currentSnackbarData?.dismiss()
                val undo = said.undo
                if (undo == null) {
                    snackbar.say(said.text, said.tone, duration = SnackbarDuration.Long)
                    return@launch
                }
                val undone = withTimeoutOrNull(undoFor) {
                    snackbar.say(said.text, said.tone, actionLabel = "Undo", duration = SnackbarDuration.Indefinite)
                } == SnackbarResult.ActionPerformed
                if (!undone) {
                    snackbar.currentSnackbarData?.dismiss()
                    return@launch
                }
                undo()?.let { snackbar.say(it, SnackbarTone.Done, duration = SnackbarDuration.Long) }
            }
        }
    }

    TagsScreen(
        tree,
        onBack,
        onOpenTag,
        onMenu = { menu = it },
        snackbar = snackbar,
        descriptions = descriptions,
        generating = generating,
        onGenerateAll = describer?.let { { model.askGenerateAll() } },
    )
    menu?.let { tag ->
        TagMenuSheet(
            tag = tag,
            described = descriptions[tag] != null,
            onRename = { menu = null; renaming = tag },
            onEditDescription = { menu = null; describing = tag },
            onGenerate = { menu = null; model.generate(tag) },
            onClear = { menu = null; model.clearDescription(tag) },
            onDismiss = { menu = null },
            onMerge = { menu = null; merging = tag },
            onDelete = { menu = null; deleting = tag },
        )
    }
    describing?.let { tag ->
        TagDescriptionDialog(
            tag = tag,
            initial = descriptions[tag] ?: "",
            onSave = { text ->
                describing = null
                model.saveDescription(tag, text)
            },
            onDismiss = { describing = null },
        )
    }
    askingAll?.let { covers ->
        GenerateAllTagsDialog(covers = covers, onGenerate = model::generateAll, onDismiss = model::dismissGenerateAll)
    }
    if (noProvider) {
        ChooseAiProviderDialog(onOpenSettings = { model.dismissNoProvider(); onOpenAiSettings() }, onDismiss = model::dismissNoProvider)
    }
    renaming?.let { from ->
        RenameTagDialog(
            from = from,
            known = noteTags.flatten().toSet(),
            unsent = unsent,
            onRename = { to, merge -> model.rename(from, to, merge).also { if (it == null) renaming = null } },
            onSyncNow = model::syncNow,
            onDone = { renaming = null },
        )
    }
    merging?.let { from ->
        MergeTagDialog(
            from = from,
            tree = tree.orEmpty(),
            notes = noteTags,
            descriptions = descriptions,
            unsent = unsent,
            onMerge = { target -> model.merge(from, target).also { if (it == null) merging = null } },
            onSyncNow = model::syncNow,
            onDismiss = { merging = null },
        )
    }
    deleting?.let { tag ->
        DeleteTagDialog(
            tag = tag,
            notes = noteTags,
            unsent = unsent,
            onDelete = { model.delete(tag).also { if (it == null) deleting = null } },
            onSyncNow = model::syncNow,
            onDismiss = { deleting = null },
        )
    }
}

/** How long a tag change's Undo is offered, as the Mac's tag toast (`TAG_DONE_MS`). */
internal const val TAG_UNDO_MS = 8_000L

/** A tag's notes' route (TG2). */
@Composable
internal fun TaggedRoute(graph: NotebookGraph, tag: String, onBack: () -> Unit, onOpen: (String) -> Unit, onNoteLongPress: (NoteItem) -> Unit) {
    val notes by collectKept("tagged", tag) {
        graph.store.index.observeTagged(tag).map { Items.notes(it, System.currentTimeMillis()) }.distinctUntilChanged().flowOn(Dispatchers.Default)
    }
    TaggedNotesScreen(tag, notes, onBack, onOpen, onNoteLongPress)
}

/** Tags (T40 P6, TG1–TG3): the tree, a tag's notes, rename and merge. */
internal fun NavGraphBuilder.tagRoutes(root: RootUi) {
    composable("tags") { entry ->
        TagsRoute(root.graph, onBack = { root.nav.leave(entry) }, onOpenTag = root::openTag, onOpenAiSettings = { root.nav.open(SettingsRoutes.AI) })
    }
    composable("tag/{tag}", arguments = listOf(navArgument("tag") { type = NavType.StringType })) { entry ->
        val tag = entry.arguments?.getString("tag") ?: return@composable
        TaggedRoute(root.graph, tag, onBack = { root.nav.leave(entry) }, onOpen = root::openNote, onNoteLongPress = root::startSelection)
    }
}
