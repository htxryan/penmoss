package app.penmoss.ui.folders

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.Analytics
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.ui.common.FolderChoice
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.roles
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Move to Notebook…, Copy to Notebook… and Duplicate (PEN-217), as the Mac's folder tree has them
 * (`TreeTransfer.tsx`, `transfer.ts`): a note or folder that goes to another notebook there is a
 * new note or folder with new ids, its pictures and files copied, links between the notes that go
 * together pointing at the copies; a move then puts the originals in Trash where they were.
 */
internal object TransferWords {
    /** The menu items: "Move to Notebook…", or "Move 3 Notes to Notebook…" for several. */
    fun menu(move: Boolean, noun: String? = null): String {
        val verb = if (move) "Move" else "Copy"
        return if (noun == null) "$verb to Notebook…" else "$verb $noun to Notebook…"
    }

    /** The picker's title: what goes ("“Recipe”", "3 Notes") and which way. */
    fun pickerTitle(move: Boolean, what: String): String = "${if (move) "Move" else "Copy"} $what to Another Notebook"

    const val COPY_TAGS = "Copy Tags"

    const val DUPLICATE = "Duplicate"

    /** "3 notes and 2 folders", as the Mac's `itemsCount`. */
    fun itemsCount(notes: Int, folders: Int): String = when {
        folders == 0 -> counted(notes, "note")
        notes == 0 -> counted(folders, "folder")
        else -> "${counted(notes, "note")} and ${counted(folders, "folder")}"
    }

    /** What the snackbar says once it is done, as the Mac's toast. */
    fun done(move: Boolean, notes: Int, folders: Int, notebook: String, missingFiles: Int): String {
        val files = when (missingFiles) {
            0 -> ""
            1 -> " One file could not be copied."
            else -> " $missingFiles files could not be copied."
        }
        return "${if (move) "Moved" else "Copied"} ${itemsCount(notes, folders)} to “$notebook”.$files"
    }

    fun failed(move: Boolean, error: Throwable): String =
        "Couldn’t ${if (move) "move" else "copy"} to the other notebook: ${error.message?.trimEnd('.') ?: "it didn’t answer"}."

    fun duplicateFailed(error: Throwable): String =
        "Couldn’t duplicate the note: ${error.message?.trimEnd('.') ?: "the notebook didn’t answer"}."
}

/** What goes to another notebook, and which way (PEN-217). [what] names it in the picker's title. */
internal data class TransferJob(
    val notes: List<String>,
    val folders: List<String>,
    val move: Boolean,
    val what: String,
)

/** A choice in the picker: another notebook's top level or one of its folders, as one key. */
internal fun transferKey(localId: String, folderId: String?): String = "$localId\u0000${folderId.orEmpty()}"

private fun keyParts(key: String): Pair<String, String?> {
    val at = key.indexOf('\u0000')
    return key.substring(0, at) to key.substring(at + 1).ifEmpty { null }
}

/**
 * Another notebook's choices: its top level, named for the notebook, then its folders under it,
 * as the Mac's picker lists each other notebook's top level and folders.
 */
internal fun transferChoices(localId: String, name: String, folders: List<FolderChoice>): List<FolderChoice> =
    folders.map { choice ->
        if (choice.id == null) {
            FolderChoice(transferKey(localId, null), name, 0)
        } else {
            FolderChoice(transferKey(localId, choice.id), choice.name, choice.depth, choice.parent ?: name)
        }
    }

/**
 * Where in another notebook (PEN-217): every other notebook's top level and folders, and for a
 * copy the Mac's Copy Tags, ticked as Settings → All Notebooks says (A1353). A move always takes
 * the tags: the notes leave this notebook.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TransferPickerSheet(
    job: TransferJob,
    choices: List<FolderChoice>,
    copyTagsDefault: Boolean,
    onPick: (localId: String, folderId: String?, tags: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("folderPicker")
    var tags by rememberSaveable { mutableStateOf(copyTagsDefault) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            SheetTitle(TransferWords.pickerTitle(job.move, job.what))
            LazyColumn(
                Modifier.fillMaxWidth().weight(1f, fill = false).testTag("transferPicker"),
                contentPadding = PaddingValues(bottom = 8.dp),
            ) {
                for (choice in choices) {
                    item(key = choice.id ?: "", contentType = "choice") {
                        FolderChoiceRow(
                            choice,
                            chosen = false,
                            top = choice.id?.endsWith('\u0000') == true,
                            onPick = { key ->
                                tracked.done()
                                val (localId, folderId) = keyParts(key ?: return@FolderChoiceRow)
                                onPick(localId, folderId, job.move || tags)
                            },
                        )
                    }
                }
            }
            if (!job.move) {
                HorizontalDivider()
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .toggleable(value = tags, role = Role.Checkbox, onValueChange = {
                            Analytics.click("tree.transfer.copy-tags")
                            tags = it
                        })
                        .padding(horizontal = 24.dp, vertical = 8.dp)
                        .testTag("copyTags"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = tags, onCheckedChange = null)
                    Text(TransferWords.COPY_TAGS, Modifier.padding(start = 12.dp), style = MaterialTheme.roles.rowLabel)
                }
            }
        }
    }
}

/** The picker over the other notebooks on this phone, read from each one's Room, offline too. */
@OptIn(ExperimentalCoroutinesApi::class)
@Composable
internal fun TransferPickerFor(
    others: List<GitNotebookView>,
    graphOf: (String) -> NotebookGraph,
    job: TransferJob,
    copyTagsDefault: Boolean,
    onPick: (localId: String, folderId: String?, tags: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val choices by remember(others) {
        if (others.isEmpty()) {
            flowOf(emptyList())
        } else {
            combine(
                others.map { view ->
                    // Opening another notebook's graph reads its database: never on the main thread.
                    flow { emit(graphOf(view.localId)) }.flowOn(Dispatchers.IO).flatMapLatest { graph ->
                        combine(graph.store.folders.observeFolders(), graph.store.folders.observeRootSortMode()) { folders, mode ->
                            transferChoices(view.localId, view.name, Items.folderChoices(mode, folders))
                        }
                    }
                },
            ) { lists -> lists.toList().flatten() }.flowOn(Dispatchers.Default)
        }
    }.collectAsStateWithLifecycle(others.map { FolderChoice(transferKey(it.localId, null), it.name, 0) })
    TransferPickerSheet(job, choices, copyTagsDefault, onPick, onDismiss)
}

/** The notes and the top folders a bundle carries: what a move then puts in Trash. */
internal fun bundleItems(bundle: JsonObject): Pair<List<String>, List<String>> {
    val notes = bundle["notes"]?.jsonArray.orEmpty().mapNotNull { it.jsonObject["id"]?.jsonPrimitive?.content }
    val folders = bundle["folders"]?.jsonArray.orEmpty()
        .map { it.jsonObject }
        .filter { (it["parent"] as? JsonPrimitive)?.isString != true }
        .mapNotNull { it["id"]?.jsonPrimitive?.content }
    return notes to folders
}

/**
 * Moves or copies [job] from [from] to [to]'s [folderId] (null: its top level), as the Mac's
 * `transfer` (PEN-217): this phone's edits reach [from]'s notebook first, then its engine page
 * gives the bundle, [to]'s takes it in, and for a move [from]'s puts the originals in Trash. Each
 * notebook's next pass brings the change into Room. Returns what to tell the person.
 */
internal suspend fun transferAndSay(
    from: NotebookGraph,
    to: NotebookGraph,
    toName: String,
    job: TransferJob,
    folderId: String?,
    tags: Boolean,
): Said = try {
    from.sync.syncNow()
    val bundle = from.api.transferBundle(job.notes, job.folders)
    val taken = to.api.transferTake(bundle, folderId, tags = job.move || tags, moved = job.move)
    to.sync.requestSync()
    if (job.move) {
        val (notes, folders) = bundleItems(bundle)
        from.api.transferRemove(notes, folders)
        from.sync.requestSync()
    }
    Said(TransferWords.done(job.move, taken.notes.size, taken.folders.size, toName, taken.missingFiles), SnackbarTone.Done)
} catch (error: Exception) {
    if (error is CancellationException) throw error
    Said(TransferWords.failed(job.move, error), SnackbarTone.Error)
}

/**
 * Duplicate (PEN-217): the note's edits on this phone sent first, then the copy made by the
 * notebook's engine page just after it, "(copy)", and a pass so it is here to open. The copy's id.
 */
internal suspend fun duplicateNote(graph: NotebookGraph, noteId: String): String {
    graph.sync.syncNote(noteId)
    val copy = graph.api.duplicateNote(noteId)
    graph.sync.syncNow()
    return copy.id
}
