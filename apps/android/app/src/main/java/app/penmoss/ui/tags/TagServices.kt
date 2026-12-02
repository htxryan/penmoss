package app.penmoss.ui.tags

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import app.penmoss.NotebookGraph
import app.penmoss.data.NoteStore
import app.penmoss.engine.api.AiNowAnswer
import app.penmoss.engine.api.TagChange
import app.penmoss.engine.api.TagChangeReply
import app.penmoss.engine.api.TagsToDescribe
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay

// What Tags asks of the notebook: renaming and changing tags, and their descriptions.
/** What Tags' route asks of the server and the sync (TG3): a fake in tests. */
internal interface TagRenamer {
    /** Renames [from] to [to] in every note; [noteIds] are those this phone holds. The notes renamed. */
    suspend fun rename(from: String, to: String, noteIds: List<String>): List<String>

    /** Sends this phone's edits now ("Sync now"). */
    fun syncNow()

    /** After a rename: a sync now, and one more a few seconds on, once the server has rewritten the notes (review S5). */
    fun syncAfterRename()

    /** Delete… and Merge Into… (PEN-216): the changes in every note, with an undo id. */
    suspend fun change(changes: List<TagChange>): TagChangeReply = throw UnsupportedOperationException("change")

    /** Their Undo, while the notebook's page is open. */
    suspend fun undo(undo: String): TagChangeReply = throw UnsupportedOperationException("undo")
}

internal class GraphTagRenamer(private val graph: NotebookGraph) : TagRenamer {
    override suspend fun rename(from: String, to: String, noteIds: List<String>): List<String> =
        graph.api.renameTag(from, to, noteIds).notes

    override suspend fun change(changes: List<TagChange>): TagChangeReply = graph.api.changeTags(changes)

    override suspend fun undo(undo: String): TagChangeReply = graph.api.undoTagChange(undo)

    override fun syncNow() {
        // Outlives the screen: a sync the person asked for.
        graph.device.launchReporting(Dispatchers.Main.immediate) { graph.sync.syncNow() }
    }

    override fun syncAfterRename() {
        graph.sync.requestSync()
        // Outlives the screen: the rename's second sync, once the server has rewritten the notes.
        graph.device.launchReporting(Dispatchers.Main.immediate) {
            delay(RENAME_RESYNC_MS)
            graph.sync.requestSync()
        }
    }
}

/** How long after a rename the second sync waits: the server rewrites the notes in the background (202). */
internal const val RENAME_RESYNC_MS = 5_000L

/**
 * What Tags' route asks of the notebook's engine page for descriptions (A1677): a fake in
 * tests. The page writes the notebook's WorkspaceDoc (Kotlin never does, A11); each answer is
 * shown at once ([NoteStore.setTagDescriptionLocally]) and the next pass brings the same.
 */
internal interface TagDescriber {
    /** Whether this phone has an AI provider it can call (Settings → AI Descriptions). */
    val ready: Boolean

    /** Writes what [tag] means (blank clears it); the description as kept, or null. */
    suspend fun setDescription(tag: String, description: String): String?

    /** Generate AI Description: what came of it, written when it worked. */
    suspend fun generate(tag: String): AiNowAnswer

    /** What Generate All covers, by core's set on the engine page: asked before its dialog shows. */
    suspend fun toDescribe(): TagsToDescribe

    /** Generate All: how many tags go, described in the background. */
    suspend fun generateAll(replace: Boolean): Int

    /** A sync now, so a description written here reaches the notebook's repository. */
    fun synced()
}

internal class GraphTagDescriber(private val graph: NotebookGraph) : TagDescriber {
    override val ready: Boolean get() = graph.device.aiDescriptions.ready

    override suspend fun setDescription(tag: String, description: String): String? = graph.api.setTagDescription(tag, description)

    override suspend fun generate(tag: String): AiNowAnswer = graph.api.describeTag(tag)

    override suspend fun toDescribe(): TagsToDescribe = graph.api.tagsToDescribe()

    override suspend fun generateAll(replace: Boolean): Int = graph.api.describeAllTags(replace)

    override fun synced() = graph.sync.requestSync()
}
