package app.penmoss.ui.bases

import app.penmoss.NotebookGraph

/**
 * New Base (PEN-27, B2): made by the notebook's engine page in [folderId] (null: the top level),
 * filtered to that folder, then a pass so it is here to open, as the Mac's New Base. Its id.
 */
internal suspend fun newBase(graph: NotebookGraph, folderId: String?): String {
    val made = graph.api.createBase(folderId)
    graph.sync.syncNow()
    return made.id
}

/** What a failed New Base says. */
internal fun newBaseFailed(error: Throwable): String =
    "Couldn’t make the base: ${error.message?.trimEnd('.') ?: "the notebook didn’t answer"}."
