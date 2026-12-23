package app.penmoss.ui.note

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.ai.AiKeys
import app.penmoss.data.NoteEntity
import app.penmoss.editor.NoteCounts
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.notes.Tags
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.LocalNoteKeys
import app.penmoss.ui.folders.EditNoteKeyDialog
import app.penmoss.ui.folders.TagSheet
import app.penmoss.ui.folders.refreshTagList
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.json.JsonPrimitive

/** The notebook's name for the Notebook row, or null while it is the only one (as the Mac's). */
@Composable
internal fun notebookRow(graph: NotebookGraph): String? {
    val notebooks by graph.device.git.list.collectAsStateWithLifecycle()
    return graph.name.takeIf { notebooks.size > 1 }
}

/**
 * The Metadata of a note, or of a plugin's item (which has no [counts]): its tab of the note
 * panel when [embedded], a sheet of its own otherwise.
 */
@Composable
internal fun NoteDetailsSheet(
    details: NoteDetailsModel,
    info: FromEditor.NoteInfo?,
    tags: List<String>?,
    placed: NoteEntity?,
    crumbs: List<FolderItem>,
    editable: Boolean,
    ready: Boolean,
    counts: NoteCounts?,
    onDismiss: () -> Unit,
    embedded: Boolean = false,
    /** Whether its words are counted: not a plugin's item's. */
    counted: Boolean = true,
) {
    val graph = details.graph
    val noteId = details.noteId
    val allTags by remember(noteId) { graph.store.index.observeTagsOf(noteId) }.collectAsStateWithLifecycle(emptyList())
    LaunchedEffect(noteId, info?.ai, info?.description) { details.refreshAiStatus() }
    val keysOn = LocalNoteKeys.current
    val noteKey = placed?.noteKey?.takeIf { keysOn }
    InfoSheet(
        rows = infoRows(noteId, crumbs.map { it.name }, info, placed?.updatedAt, counts = counts, counted = counted),
        notebook = notebookRow(graph),
        kind = infoKind(info),
        key = if (keysOn) {
            InfoKey(
                noteKey,
                conflict = noteKey != null && noteKey in details.conflictingKeys,
                onCopy = details::copyKey,
                onEdit = { details.editingKey = true }.takeIf { editable },
            )
        } else {
            null
        },
        tags = tags,
        inline = remember(allTags, tags) { inlineTags(allTags, tags) },
        canTag = ready,
        description = info?.let { descriptionUi(details, it, editable) },
        properties = info?.let { propertiesUi(details, it, editable) },
        onTags = { details.tagging = true },
        onDismiss = onDismiss,
        embedded = embedded,
    )
}

@Composable
private fun descriptionUi(details: NoteDetailsModel, info: FromEditor.NoteInfo, editable: Boolean): DescriptionUi {
    val device = details.graph.device
    val settings by device.settings.collectAsStateWithLifecycle()
    val key by device.aiDescriptions.key.collectAsStateWithLifecycle()
    return DescriptionUi(
        text = info.description,
        by = info.descriptionBy,
        ai = info.ai,
        asks = info.descriptionAsks,
        ready = key.saved && !key.refused && device.aiDescriptions.provider == AiKeys.ANTHROPIC,
        global = (settings.settings.values[AiKeys.GLOBAL] as? JsonPrimitive)?.content == "true",
        editable = editable,
        onText = details.controller::setDescription,
        onAi = details.controller::setAiDescription,
        onAnswer = details.controller::answerDescription,
        effective = details.aiEffective,
        describing = details.describing,
        said = details.describeSaid,
        onDescribeNow = details::describeNow,
        aiOpen = details.aiOpen,
        onAiOpen = details::toggleAiOpen,
    )
}

private fun propertiesUi(details: NoteDetailsModel, info: FromEditor.NoteInfo, editable: Boolean) = PropertiesUi(
    properties = info.properties,
    editable = editable,
    known = details::knownPropertyNames,
    onSet = details::setProperty,
    onRename = details.controller::renameProperty,
    onRetype = details::retypeProperty,
    onRemove = details.controller::removeProperty,
    schema = details.propertySchema,
    notebook = details.graph.name,
    uses = details::propertyOptionUses,
    onCreateOption = details::createPropertyOption,
    onEditOptions = details::editPropertyOptions,
)

/** What the Metadata tab opens over itself: the tag sheet, and Edit Note Key. */
@Composable
internal fun NoteDetailsDialogs(details: NoteDetailsModel, tags: List<String>?, editable: Boolean, currentKey: String?) {
    if (details.editingKey) {
        EditNoteKeyDialog(
            currentKey = currentKey?.takeIf { LocalNoteKeys.current },
            busy = details.keyBusy,
            onSave = details::saveNoteKey,
            onDismiss = { details.editingKey = false },
        )
    }
    if (!details.tagging) return
    val index = details.graph.store.index
    val controller = details.controller
    val known by remember(details.noteId) {
        combine(index.observeTagCounts(), index.observeTagList(), index.observeTagsOf(details.noteId)) { indexed, listed, ownTags ->
            val own = ownTags.toSet()
            Tags.everyTag(indexed.map { it.tag to it.notes }, listed.map { it.name to it.notes }).filter { it.first !in own }
        }
    }.collectAsStateWithLifecycle(emptyList())
    LaunchedEffect(Unit) { refreshTagList(details.graph) }
    TagSheet(
        tags = tags,
        editable = editable,
        known = known,
        onAdd = { tag -> tagRefused(controller.setTag(tag, on = true))?.let(controller::notify) },
        onRemove = { tag -> tagRefused(controller.setTag(tag, on = false))?.let(controller::notify) },
        onDismiss = { details.tagging = false },
    )
}
