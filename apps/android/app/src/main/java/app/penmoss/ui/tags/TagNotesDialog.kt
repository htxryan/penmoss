package app.penmoss.ui.tags

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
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
import app.penmoss.engine.notes.Tags
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.roles
import kotlinx.coroutines.launch

/** What Add Tag… and Remove Tag… act on (PEN-311 item 1): notes, or a folder's notes at any depth. */
data class TagNotesTarget(
    val add: Boolean,
    val ids: List<String>,
    /** The note's title, or the folder's name; null for several notes. */
    val name: String?,
    val folder: Boolean,
)

/** Shared Add Tag… and Remove Tag… wording from [TagNotesCore] (`packages/core/src/tag-notes.ts`, A1985). */
internal object TagNotesWords {
    fun title(target: TagNotesTarget): String {
        val what = if (target.name != null && !target.folder) "“${target.name}”" else counted(target.ids.size, "Note")
        val template = if (target.add) TagNotesCore.TITLE_ADD else TagNotesCore.TITLE_REMOVE
        return template.replace("{what}", what)
    }

    private fun subject(target: TagNotesTarget): String = when {
        target.folder -> TagNotesCore.SUBJECT_FOLDER
            .replace("{notes}", noteCount(target.ids.size))
            .replace("{name}", target.name.orEmpty())
        target.name != null -> "“${target.name}”"
        else -> noteCount(target.ids.size)
    }

    fun lead(target: TagNotesTarget, carried: Map<String, Int>): String = when {
        target.add -> TagNotesCore.LEAD_ADD.replace("{subject}", subject(target))
        carried.isEmpty() -> if (target.name != null && !target.folder) TagNotesCore.LEAD_EMPTY_ONE else TagNotesCore.LEAD_EMPTY_MANY
        else -> TagNotesCore.LEAD_REMOVE.replace("{subject}", subject(target))
    }

    /** How many notes the tag changes: those without it to add, those with it to remove. */
    fun changes(target: TagNotesTarget, tag: String, carried: Map<String, Int>): Int {
        val has = carried[tag] ?: 0
        return if (target.add) target.ids.size - has else has
    }

    fun preview(target: TagNotesTarget, tag: String?, carried: Map<String, Int>): String {
        tag ?: return ""
        val count = changes(target, tag, carried)
        if (count == 0) {
            val template = if (target.add) {
                if (target.ids.size == 1) TagNotesCore.PREVIEW_ALREADY_ONE else TagNotesCore.PREVIEW_ALREADY_MANY
            } else {
                TagNotesCore.PREVIEW_NONE_HAS
            }
            return template.replace("{tag}", tag)
        }
        val template = if (target.add) TagNotesCore.PREVIEW_WILL_ADD else TagNotesCore.PREVIEW_WILL_REMOVE
        return template.replace("{tag}", tag).replace("{notes}", noteCount(count))
    }

    fun said(add: Boolean, tag: String, count: Int): String {
        val template = if (add) TagNotesCore.SAID_ADDED else TagNotesCore.SAID_REMOVED
        return template.replace("{tag}", tag).replace("{notes}", noteCount(count))
    }
}

/**
 * Add Tag… and Remove Tag… (PEN-311 item 1), as the Mac's: Add picks a tag in use or a new one
 * typed; Remove picks one the notes carry. It says how many notes change before anything does.
 * [carried] is each tag on the target's notes and how many have it; [inUse] every tag in use.
 * [onApply] answers null once done, or why it failed.
 */
@Composable
fun TagNotesDialog(
    target: TagNotesTarget,
    carried: Map<String, Int>,
    inUse: Map<String, Int>,
    onApply: suspend (tag: String) -> String?,
    onDismiss: () -> Unit,
) {
    var query by rememberSaveable(target) { mutableStateOf("") }
    var picked by rememberSaveable(target) { mutableStateOf<String?>(null) }
    var busy by remember(target) { mutableStateOf(false) }
    var error by remember(target) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val tracked = rememberTrackedDialog("confirm")
    val pool = if (target.add) inUse else carried
    val find = query.trim().removePrefix("#").lowercase()
    val shown = pool.entries.filter { find.isEmpty() || it.key.lowercase().contains(find) }.sortedBy { it.key }
    // Add: a tag typed that no note has yet is offered first.
    val typed = if (target.add) Tags.normalise(query)?.takeIf { it !in pool } else null
    val invalid = target.add && query.isNotBlank() && Tags.normalise(query) == null
    val chosen = picked?.takeIf { it == typed || it in pool }
    PenmossDialog(
        onDismiss = onDismiss,
        busy = busy,
        title = TagNotesWords.title(target),
        content = {
            Column {
                Text(
                    if (invalid) TagNotesCore.INVALID else TagNotesWords.lead(target, carried),
                    style = MaterialTheme.roles.body,
                    color = if (invalid) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                )
                if (pool.isNotEmpty() || target.add) {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = { Text(if (target.add) TagNotesCore.ADD_PLACEHOLDER else TagNotesCore.REMOVE_PLACEHOLDER) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp).testTag("tagNotesFind").typedLength("confirm", "query", query),
                    )
                }
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 240.dp).testTag("tagNotesTags")) {
                    if (typed != null) {
                        item(key = "typed") { TagChoice(typed, TagNotesCore.NEW_TAG, picked == typed) { picked = typed } }
                    }
                    items(shown, key = { it.key }) { (tag, count) ->
                        val label = if (target.add) noteCount(count) else if (target.ids.size == 1) "" else "$count of ${target.ids.size}"
                        TagChoice(tag, label, picked == tag) { picked = tag }
                    }
                }
                Text(
                    TagNotesWords.preview(target, chosen, carried),
                    Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("tagNotesPreview"),
                    style = MaterialTheme.roles.body,
                )
                error?.let {
                    Text(it, Modifier.padding(top = 8.dp).testTag("tagNotesError"), color = MaterialTheme.colorScheme.error, style = MaterialTheme.roles.body)
                }
            }
        },
        confirm = {
            val ready = chosen != null && TagNotesWords.changes(target, chosen, carried) > 0
            DialogButton(
                if (target.add) TagNotesCore.ADD_ACTION else TagNotesCore.REMOVE_ACTION,
                event = if (target.add) "tags.notes.add" else "tags.notes.remove",
                onClick = {
                    val tag = chosen ?: return@DialogButton
                    busy = true
                    error = null
                    scope.launch {
                        val failed = onApply(tag)
                        busy = false
                        if (failed == null) tracked.done() else error = failed
                    }
                },
                enabled = ready && !busy,
                modifier = Modifier.testTag("tagNotesConfirm"),
            )
        },
        dismiss = {
            DialogButton("Cancel", event = "tags.notes.cancel", onClick = onDismiss, enabled = !busy, modifier = Modifier.testTag("tagNotesCancel"))
        },
    )
}

@Composable
private fun TagChoice(tag: String, count: String, selected: Boolean, onPick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth()
            .selectable(selected = selected, role = Role.RadioButton, onClick = trackedClick("tags.notes.tag", onPick))
            .padding(vertical = 4.dp)
            .testTag("tagNotesTag-$tag"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null)
        Text("#$tag", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (count.isNotEmpty()) Text(count, style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
