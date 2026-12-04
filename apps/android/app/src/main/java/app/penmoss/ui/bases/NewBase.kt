package app.penmoss.ui.bases

import app.penmoss.NotebookGraph
import app.penmoss.data.FolderEntity
import app.penmoss.engine.api.NewBaseChoice

/**
 * New Base (PEN-27, B2): made by the notebook's engine page in [folderId] (null: the top level),
 * filtered to that folder, then a pass so it is here to open, as the Mac's New Base; with
 * [choice], the base Guided New Base's steps chose, named [title] (PEN-274). Its id.
 */
internal suspend fun newBase(graph: NotebookGraph, folderId: String?, title: String? = null, choice: NewBaseChoice? = null): String {
    val made = graph.api.createBase(folderId, title, choice)
    graph.sync.syncNow()
    return made.id
}

/** What a failed New Base says. */
internal fun newBaseFailed(error: Throwable): String =
    "Couldn’t make the base: ${error.message?.trimEnd('.') ?: "the notebook didn’t answer"}."

/** A folder's path as the engine page names it (its folders' names from the top, by `/`); null at the top level. */
internal fun folderPathOf(folders: List<FolderEntity>, folderId: String?): String? {
    folderId ?: return null
    val byId = folders.associateBy { it.id }
    val names = mutableListOf<String>()
    val seen = HashSet<String>()
    var current: String? = folderId
    while (current != null && seen.add(current)) {
        val folder = byId[current] ?: break
        names += folder.name
        current = folder.parentId
    }
    return names.asReversed().joinToString("/").ifEmpty { null }
}
