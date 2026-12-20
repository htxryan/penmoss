package app.penmoss.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.git.COPY_TAGS_SETTING
import app.penmoss.ui.common.moveTitle
import app.penmoss.ui.folders.FolderPickerFor
import app.penmoss.ui.folders.FolderPickerForMove
import app.penmoss.ui.folders.TransferJob
import app.penmoss.ui.folders.TransferPickerFor
import app.penmoss.ui.note.TemplatePickerMode
import app.penmoss.ui.note.TemplatePickerSheet
import app.penmoss.ui.settings.SettingsRoutes
import app.penmoss.ui.tags.TagNotesDialog
import app.penmoss.ui.tags.TagNotesTarget
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonPrimitive

/** Marks no folder in the picker: the notes chosen are in several. */
private const val MIXED_FOLDERS = "\u0000several"

/** New Note from Template… picker host (PEN-363). */
@Composable
internal fun TemplatePickerHost(root: RootUi, pick: TemplatePick) {
    TemplatePickerSheet(
        root.graph,
        TemplatePickerMode.NEW,
        onPick = { template ->
            root.templatePick = null
            root.newNoteFromTemplate(pick.folderId, template.id)
        },
        onChooseFolder = {
            root.templatePick = null
            root.nav.open(SettingsRoutes.TEMPLATES)
        },
        onDismiss = { root.templatePick = null },
    )
}

/** Add Tag… and Remove Tag… dialog host (PEN-311 item 1). */
@Composable
internal fun TagNotesHost(root: RootUi, target: TagNotesTarget) {
    val graph = root.graph
    val carried by produceState(emptyMap<String, Int>(), target) { value = graph.store.index.tagCounts(target.ids) }
    val inUse by produceState(emptyMap<String, Int>(), target) {
        value = graph.store.index.observeNoteTags().first().flatMap { it.toSet() }.groupingBy { it }.eachCount()
    }
    TagNotesDialog(
        target,
        carried,
        inUse,
        onApply = { tag -> root.applyTag(target, tag) },
        onDismiss = { root.tagging = null },
    )
}

/** Move to Notebook… / Copy to Notebook… picker host (PEN-217). */
@Composable
internal fun TransferPickerHost(root: RootUi, job: TransferJob, others: List<GitNotebookView>?) {
    val graph = root.graph
    val settings by graph.device.settings.collectAsStateWithLifecycle()
    TransferPickerFor(
        others = others.orEmpty(),
        graphOf = { graph.device.git.graph(it) },
        job = job,
        copyTagsDefault = settings.settings.values[COPY_TAGS_SETTING] != JsonPrimitive(false),
        onPick = { localId, folder, tags ->
            root.transferring = null
            root.transfer(job, localId, folder, tags)
        },
        onDismiss = { root.transferring = null },
    )
}

/** Folder picker host for New Note In…, Move Note, Move Selected, and Move Folder (T38, T40 P4). */
@Composable
internal fun FolderPickerHost(root: RootUi, choice: Choosing) {
    val graph = root.graph
    when (choice) {
        is Choosing.NewNote -> FolderPickerFor(
            graph,
            title = "New Note In…",
            current = choice.current,
            onPick = { folder ->
                root.choosing = null
                root.newNote(folder)
            },
            onDismiss = { root.choosing = null },
        )
        is Choosing.Move -> FolderPickerFor(
            graph,
            title = "Move “${choice.title}” To…",
            current = choice.current,
            onPick = { folder ->
                root.choosing = null
                root.moveNote(choice.noteId, folder)
            },
            onDismiss = { root.choosing = null },
        )
        is Choosing.MoveMany -> FolderPickerFor(
            graph,
            title = moveTitle(choice.picked),
            // The folder they share is marked; notes from several folders mark none.
            current = if (choice.shared.size == 1) choice.shared.single() else MIXED_FOLDERS,
            onPick = { folder ->
                root.choosing = null
                root.selection.clear()
                root.moveNotes(choice.picked, folder)
            },
            onDismiss = { root.choosing = null },
        )
        is Choosing.MoveFolder -> {
            // The mark starts where the folder is (null: the top level).
            val parents by remember { graph.store.folders.observeFolders() }.collectAsStateWithLifecycle(emptyList())
            val current = remember(parents) { parents.firstOrNull { it.id == choice.folderId }?.parentId }
            FolderPickerForMove(
                graph,
                title = "Move “${choice.title}” To…",
                current = current,
                exclude = choice.folderId,
                onPick = { folder ->
                    root.choosing = null
                    root.moveFolder(choice.folderId, folder)
                },
                onDismiss = { root.choosing = null },
            )
        }
    }
}
