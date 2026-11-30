package app.penmoss.ui.tags

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.notes.TagNode
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.roles
import kotlinx.coroutines.launch

/**
 * The Mac's Tags page words for Delete… and Merge Into… (PEN-216; `apps/web/src/tags/TagDialogs.tsx`
 * and `manage.ts`), worked out from each note's tags, so the phone says what the Mac says.
 */
internal object TagChangeWords {
    /** Whether [tag] is [wanted] or nested under it (core's `tagMatches`). */
    fun matches(tag: String, wanted: String): Boolean = tag == wanted || tag.startsWith("$wanted/")

    private fun hasAny(tags: List<String>, wanted: List<String>) = tags.any { tag -> wanted.any { matches(tag, it) } }

    /** The notes a delete of [tag] (and those nested under it) changes. */
    fun deleteCount(notes: List<List<String>>, tag: String): Int = notes.count { hasAny(it, listOf(tag)) }

    /** The tags nested under [tag], at every depth. */
    fun nested(notes: List<List<String>>, tag: String): Set<String> {
        val out = sortedSetOf<String>()
        for (tags in notes) for (each in tags) {
            if (!each.startsWith("$tag/")) continue
            // Each level between them is a tag the Mac's table lists too.
            val parts = each.substring(tag.length + 1).split('/')
            for (depth in parts.indices) out += "$tag/" + parts.subList(0, depth + 1).joinToString("/")
        }
        return out
    }

    /** Delete…'s body, as the Mac's: what goes, from how many notes, and that the notes stay. */
    fun deleteBody(tag: String, notes: List<List<String>>): String {
        val inside = nested(notes, tag).size
        val nestedText = if (inside > 0) " and the ${if (inside == 1) "tag" else "$inside tags"} inside it" else ""
        return "Removes #$tag$nestedText from ${noteCount(deleteCount(notes, tag))}. The notes stay, and a tag in a note’s text keeps its word, without the #."
    }

    /** What merging [from] into [target] does: notes retagged, and those that had the target already. */
    fun mergeCounts(notes: List<List<String>>, from: String, target: String): Pair<Int, Int> {
        var retagged = 0
        var had = 0
        for (tags in notes) {
            val source = hasAny(tags, listOf(from))
            val has = hasAny(tags, listOf(target))
            if (source && has) had++ else if (source) retagged++
        }
        return retagged to had
    }

    /** The tags [from] can merge into: any but itself and those inside it, matching [query]. */
    fun targets(tree: List<TagNode>, from: String, query: String): List<TagNode> {
        val key = query.trim().removePrefix("#").lowercase()
        fun all(nodes: List<TagNode>): List<TagNode> = nodes.flatMap { listOf(it) + all(it.children) }
        return all(tree).filter { !matches(it.tag, from) && (key.isEmpty() || it.tag.contains(key)) }.sortedBy { it.tag }
    }

    /** The Merge dialog's preview, as the Mac's: what changes, and where the description comes from. */
    fun mergePreview(from: String, target: String?, notes: List<List<String>>, descriptions: Map<String, String>): String {
        if (target == null) return "Pick the tag to merge #$from into."
        val (retagged, had) = mergeCounts(notes, from, target)
        val description = when {
            descriptions[target]?.isNotBlank() == true -> " The description of #$target is kept."
            descriptions[from]?.isNotBlank() == true -> " #$target has no description, so it takes the one from #$from."
            else -> ""
        }
        val already = if (had > 0) ", $had already had #$target" else ""
        return "#$from will be merged into #$target: ${noteCount(retagged)} retagged$already.$description #$from is gone."
    }

    /** What the snackbar says after a delete, a merge, and their Undo (the Mac's toast). */
    fun deleted(tag: String, notes: Int) = "Deleted #$tag from ${noteCount(notes)}."

    fun merged(from: String, target: String, notes: Int) = "Merged #$from into #$target in ${noteCount(notes)}."

    fun undone(notes: Int) = "Undone: ${if (notes == 1) "1 note is" else "$notes notes are"} as they were."

    /** Why a change did not go through: the notebook's own words for a refusal. */
    fun failed(error: Throwable): String = when (error) {
        is app.penmoss.engine.api.ApiException -> error.message ?: "Could not change the tag (HTTP ${error.status})"
        else -> "Could not change the tag: ${error.message ?: "the notebook didn’t answer"}"
    }

    /** Before a change: this phone's edits not handed to the notebook yet would bring the old tag back. */
    fun syncFirst(unsent: Int) = "Sync first: this phone has ${if (unsent == 1) "an edit" else "$unsent edits"} not sent yet."
}

/**
 * Delete… (PEN-216): the Mac's Delete dialog in the app's confirm style, naming what goes, with
 * its words and ids. While this phone holds edits not handed to the notebook ([unsent]), it asks
 * to sync first, as Rename does. [onDelete] answers null once done, or why it failed.
 */
@Composable
fun DeleteTagDialog(
    tag: String,
    notes: List<List<String>>,
    unsent: Int,
    onDelete: suspend () -> String?,
    onSyncNow: () -> Unit,
    onDismiss: () -> Unit,
) {
    var busy by remember(tag) { mutableStateOf(false) }
    var error by remember(tag) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val tracked = rememberTrackedDialog("confirm")
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Delete #$tag?") },
        text = {
            Column {
                Text(TagChangeWords.deleteBody(tag, notes), Modifier.testTag("tagDeleteBody"), style = MaterialTheme.roles.body)
                if (unsent > 0) {
                    Text(TagChangeWords.syncFirst(unsent), Modifier.padding(top = 8.dp).testTag("tagChangeSyncFirst"), style = MaterialTheme.roles.body)
                }
                ChangeError(error)
            }
        },
        confirmButton = {
            if (unsent > 0) {
                TextButton(onClick = trackedClick("tags.delete.sync-now", onSyncNow), modifier = Modifier.testTag("tagChangeSync")) { Text("Sync Now") }
            } else {
                TextButton(
                    onClick = trackedClick("tags.delete.confirm") {
                        busy = true
                        error = null
                        scope.launch {
                            val failed = onDelete()
                            busy = false
                            if (failed == null) tracked.done() else error = failed
                        }
                    },
                    enabled = !busy,
                    modifier = Modifier.testTag("tagDeleteConfirm"),
                ) { Text(if (busy) "Deleting…" else "Delete Tag", color = if (busy) Color.Unspecified else MaterialTheme.colorScheme.error) }
            }
        },
        dismissButton = {
            TextButton(onClick = trackedClick("tags.delete.cancel", onDismiss), enabled = !busy, modifier = Modifier.testTag("tagDeleteCancel")) { Text("Cancel") }
        },
    )
}

/**
 * Merge Into… (PEN-216): the Mac's Merge dialog for one tag. A search over the other tags with
 * their note counts (not the tag itself or those inside it), and a preview of what changes before
 * anything does. [onMerge] answers null once done, or why it failed.
 */
@Composable
fun MergeTagDialog(
    from: String,
    tree: List<TagNode>,
    notes: List<List<String>>,
    descriptions: Map<String, String>,
    unsent: Int,
    onMerge: suspend (target: String) -> String?,
    onSyncNow: () -> Unit,
    onDismiss: () -> Unit,
) {
    var query by rememberSaveable(from) { mutableStateOf("") }
    var picked by rememberSaveable(from) { mutableStateOf<String?>(null) }
    var busy by remember(from) { mutableStateOf(false) }
    var error by remember(from) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val tracked = rememberTrackedDialog("confirm")
    val targets = TagChangeWords.targets(tree, from, query)
    val count = TagChangeWords.deleteCount(notes, from)
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Merge #$from Into…") },
        text = {
            Column {
                Text("Every note tagged #$from gets the tag you pick instead.", style = MaterialTheme.roles.body)
                Text("From #$from · ${noteCount(count)}", Modifier.padding(top = 8.dp), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = { Text("Find a tag") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp).testTag("tagMergeFind").typedLength("confirm", "query", query),
                )
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 240.dp).testTag("tagMergeTargets")) {
                    items(targets, key = { it.tag }) { node ->
                        Row(
                            Modifier.fillMaxWidth()
                                .selectable(selected = picked == node.tag, role = Role.RadioButton, onClick = trackedClick("tags.merge.target") { picked = node.tag })
                                .padding(vertical = 4.dp)
                                .testTag("tagMergeTarget-${node.tag}"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = picked == node.tag, onClick = null)
                            Text("#${node.tag}", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(noteCount(node.count), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
                if (targets.isEmpty()) {
                    Text("No tag matches. Rename #$from instead to give it a new name.", Modifier.padding(top = 8.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Text(
                    TagChangeWords.mergePreview(from, picked, notes, descriptions),
                    Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("tagMergePreview"),
                    style = MaterialTheme.roles.body,
                )
                if (unsent > 0) {
                    Text(TagChangeWords.syncFirst(unsent), Modifier.padding(top = 8.dp).testTag("tagChangeSyncFirst"), style = MaterialTheme.roles.body)
                }
                ChangeError(error)
            }
        },
        confirmButton = {
            if (unsent > 0) {
                TextButton(onClick = trackedClick("tags.merge.sync-now", onSyncNow), modifier = Modifier.testTag("tagChangeSync")) { Text("Sync Now") }
            } else {
                TextButton(
                    onClick = trackedClick("tags.merge.submit") {
                        val target = picked ?: return@trackedClick
                        busy = true
                        error = null
                        scope.launch {
                            val failed = onMerge(target)
                            busy = false
                            if (failed == null) tracked.done() else error = failed
                        }
                    },
                    enabled = picked != null && !busy,
                    modifier = Modifier.testTag("tagMergeConfirm"),
                ) { Text(if (busy) "Merging…" else "Merge Tags") }
            }
        },
        dismissButton = {
            TextButton(onClick = trackedClick("tags.merge.cancel", onDismiss), enabled = !busy, modifier = Modifier.testTag("tagMergeCancel")) { Text("Cancel") }
        },
    )
}

/** Why a change did not go through, read out as it shows. */
@Composable
private fun ChangeError(error: String?) {
    error?.let {
        Text(
            it,
            Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("tagChangeError"),
            color = MaterialTheme.colorScheme.error,
            style = MaterialTheme.roles.body,
        )
    }
}
