package app.penmoss.ui.search

import androidx.compose.runtime.Immutable
import app.penmoss.ui.common.FolderChoice

/**
 * Search across every notebook on the phone (PEN-218), as the Mac's search dialog
 * (`apps/web/src/search/filter-options.ts`, A1127, A1290, A1352): a Notebook filter first when
 * there are several; under All Notebooks, Folder lists every notebook's folders under its name
 * and Tag every notebook's tags; with one chosen, that notebook's alone, and Folder offers All
 * Folders of this notebook or of all notebooks.
 */
@Immutable
data class NotebookFolders(
    val localId: String,
    val name: String,
    /** Its folders as the folder picker lists them (`Items.folderChoices`, the top level first). */
    val folders: List<FolderChoice>,
    /** Its tags, nested ones with their parents ([tagOptions]). */
    val tags: List<String>,
)

/** Folder's value for All Folders (All Notebooks): Notebook goes back to All Notebooks. */
internal const val ALL_NOTEBOOKS_FOLDERS = "*all-notebooks"

/** A notebook's row, or one of its folders, in Folder's list under All Notebooks. */
private fun groupedKey(localId: String, folderId: String?) = "$localId:${folderId.orEmpty()}"

/** Folder's list in the Mac's words: the scopes first, then the folders (PEN-218, A1352). */
internal fun searchFolderChoices(notebooks: List<NotebookFolders>, notebookId: String?): List<FolderChoice> {
    val chosen = notebooks.firstOrNull { it.localId == notebookId }
    val folders = { notebook: NotebookFolders -> notebook.folders.filter { it.id != null } }
    return when {
        notebooks.size <= 1 -> listOf(FolderChoice(null, "All Folders", 0)) + notebooks.flatMap(folders)
        chosen != null ->
            listOf(FolderChoice(null, "All Folders (This Notebook)", 0), FolderChoice(ALL_NOTEBOOKS_FOLDERS, "All Folders (All Notebooks)", 0)) +
                folders(chosen)
        else -> listOf(FolderChoice(null, "All Folders", 0)) + notebooks.flatMap { notebook ->
            listOf(FolderChoice(groupedKey(notebook.localId, null), notebook.name, 0)) +
                folders(notebook).map { it.copy(id = groupedKey(notebook.localId, it.id), parent = it.parent ?: notebook.name) }
        }
    }
}

/** Rows drawn as a top level in Folder's list: the scopes and, under All Notebooks, each notebook. */
internal fun isScopeRow(choice: FolderChoice): Boolean =
    choice.id == null || choice.id == ALL_NOTEBOOKS_FOLDERS || choice.id.endsWith(':')

/** Tag's list: the chosen notebook's tags, or every notebook's under All Notebooks, each once. */
internal fun searchTags(notebooks: List<NotebookFolders>, notebookId: String?): List<String> {
    val chosen = notebooks.firstOrNull { it.localId == notebookId }
    return tagOptions((if (chosen != null) listOf(chosen) else notebooks).flatMap { it.tags })
}

/**
 * Notebook changed (null: All Notebooks): Folder to All Folders, or [folderId] picked from the
 * notebook's group, and Tag to Any Tag if the notebook has no such tag, as the Mac's.
 */
internal fun chooseNotebook(
    filters: SearchFilterUi,
    notebooks: List<NotebookFolders>,
    notebookId: String?,
    folderId: String? = null,
): SearchFilterUi {
    val notebook = notebooks.firstOrNull { it.localId == notebookId }
    val tag = filters.tag?.takeIf { it in searchTags(notebooks, notebook?.localId) }
    return filters.copy(
        notebookId = notebook?.localId,
        notebookName = notebook?.name,
        folderId = folderId,
        folderName = folderId?.let { id -> notebook?.folders?.firstOrNull { it.id == id }?.name },
        tag = tag,
    )
}

/** A row picked in Folder's list ([searchFolderChoices]'s ids). */
internal fun pickFolder(filters: SearchFilterUi, notebooks: List<NotebookFolders>, key: String?): SearchFilterUi {
    val grouped = notebooks.size > 1 && notebooks.none { it.localId == filters.notebookId }
    return when {
        key == null -> filters.copy(folderId = null, folderName = null)
        key == ALL_NOTEBOOKS_FOLDERS -> chooseNotebook(filters, notebooks, null)
        grouped -> {
            // A notebook's row, or a folder from its group: Notebook switches to that notebook.
            val at = key.lastIndexOf(':')
            chooseNotebook(filters, notebooks, key.substring(0, at), key.substring(at + 1).ifEmpty { null })
        }
        else -> filters.copy(
            folderId = key,
            folderName = notebooks.flatMap { it.folders }.firstOrNull { it.id == key }?.name,
        )
    }
}
