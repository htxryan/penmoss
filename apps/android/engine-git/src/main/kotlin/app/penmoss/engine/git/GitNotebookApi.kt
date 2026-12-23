package app.penmoss.engine.git

import app.penmoss.engine.api.ActivityUndone
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.AgentActivityList
import app.penmoss.engine.api.AgentSessionList
import app.penmoss.engine.api.BaseChanged
import app.penmoss.engine.api.BaseExport
import app.penmoss.engine.api.BaseFormulaCheck
import app.penmoss.engine.api.BaseNoteMade
import app.penmoss.engine.api.BaseQueryReply
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.AiNoteStatus
import app.penmoss.engine.api.AiNowAnswer
import app.penmoss.engine.api.PropertyDeleted
import app.penmoss.engine.api.PropertyName
import app.penmoss.engine.api.PropertyNameList
import app.penmoss.engine.api.PropertyNote
import app.penmoss.engine.api.PropertyNoteList
import app.penmoss.engine.api.PropertyOption
import app.penmoss.engine.api.PropertyRenamed
import app.penmoss.engine.api.PropertyRow
import app.penmoss.engine.api.PropertyRowList
import app.penmoss.engine.api.PropertySchemaList
import app.penmoss.engine.api.PropertySchemaSet
import app.penmoss.engine.api.PropertyUndone
import app.penmoss.engine.api.SchemaProperty
import app.penmoss.engine.api.BacklinksReply
import app.penmoss.engine.api.BatchEntry
import app.penmoss.engine.api.BatchReply
import app.penmoss.engine.api.BatchRequest
import app.penmoss.engine.api.CaptureReply
import app.penmoss.engine.api.CaptureRequest
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.ClipComposeRequest
import app.penmoss.engine.api.ClipNote
import app.penmoss.engine.api.ClipRead
import app.penmoss.engine.api.DailyNoteRef
import app.penmoss.engine.api.DeviceSettingsReply
import app.penmoss.engine.api.CreatedBase
import app.penmoss.engine.api.PluginInstalled
import app.penmoss.engine.api.PluginPreview
import app.penmoss.engine.api.PluginsSummary
import app.penmoss.engine.api.NewBaseChoice
import app.penmoss.engine.api.NewBaseGuide
import app.penmoss.engine.api.GraphExtrasReply
import app.penmoss.engine.api.GraphMatchesReply
import app.penmoss.engine.api.NewBaseSource
import app.penmoss.engine.api.NoteSearchReply
import app.penmoss.engine.api.DuplicatedNote
import app.penmoss.engine.api.MergedNote
import app.penmoss.engine.api.RandomNote
import app.penmoss.engine.api.TemplateContent
import app.penmoss.engine.api.TemplateList
import app.penmoss.engine.api.FiledNote
import app.penmoss.engine.api.FolderPatch
import app.penmoss.engine.api.FolderRef
import app.penmoss.engine.api.FolderTrashList
import app.penmoss.engine.api.InFolder
import app.penmoss.engine.api.MigrateFolderKeysReply
import app.penmoss.engine.api.SetFolderKeysReply
import app.penmoss.engine.api.SetNoteKeyReply
import app.penmoss.engine.api.NoteHistory
import app.penmoss.engine.api.NotePlace
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.api.NotebookOps
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.RemovedItems
import app.penmoss.engine.api.RestoredFolder
import app.penmoss.engine.api.RestoredNote
import app.penmoss.engine.api.RestoredVersion
import app.penmoss.engine.api.RevertedVersion
import app.penmoss.engine.api.SampleNotesRef
import app.penmoss.engine.api.SettingsChange
import app.penmoss.engine.api.SettingsReply
import app.penmoss.engine.api.SyncTree
import app.penmoss.engine.api.TagChange
import app.penmoss.engine.api.TagChangeReply
import app.penmoss.engine.api.TagChanges
import app.penmoss.engine.api.TagList
import app.penmoss.engine.api.TagRenameReply
import app.penmoss.engine.api.TagsToDescribe
import app.penmoss.engine.api.TaskDueReply
import app.penmoss.engine.api.TaskListReply
import app.penmoss.engine.api.ToggleTaskReply
import app.penmoss.engine.api.TakenBundle
import app.penmoss.engine.api.TransferBundleReply
import app.penmoss.engine.api.TrashedNote
import app.penmoss.engine.api.TrashList
import app.penmoss.engine.api.VersionDetail
import app.penmoss.engine.api.AgentActivityEntry
import app.penmoss.engine.api.TrashListed
import app.penmoss.engine.api.TrashedFolderListed
import app.penmoss.engine.api.TagCount
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.io.IOException

/**
 * A git notebook's API on the phone (A874, A1753): each `NotebookApi` method is one named call to
 * the notebook's engine page ([GitEngine.notebook]), with its arguments and answer as JSON. So
 * Room's sync, the Senders, the note screens and the editor work for a git notebook, and nothing
 * about it leaves the phone but through git (A828). [engine] is the notebook's page, opened when
 * the first call comes. Delete for good and History's restore go to the page, which asks the
 * owner through [GitNotebooks.confirmPurge] in the notebook's own words (A877).
 */
class GitNotebookApi(
    private val asks: OwnerAsks,
    private val limits: Limits = Limits(),
    private val engine: suspend () -> GitEngine,
) : NotebookApi {
    /**
     * How long a call may take (A887): [requestMs] of the notebook's own time; for one that asks
     * the person, the time they are asked does not count, up to [askedMs] in all; and once they
     * confirmed, [afterMs] more for the page to finish what they confirmed.
     */
    data class Limits(
        val requestMs: Long = GitEngine.NOTEBOOK_MS,
        val askedMs: Long = 10 * 60_000L,
        val afterMs: Long = GitEngine.NOTEBOOK_MS,
        val stepMs: Long = 250,
    )

    override suspend fun changes(since: Long): ChangesPage =
        read(NotebookOps.CHANGES, ChangesPage.serializer()) { put("since", since) }

    override suspend fun batch(notes: List<BatchEntry>): BatchReply =
        read(NotebookOps.BATCH, BatchReply.serializer(), encode(BatchRequest.serializer(), BatchRequest(notes)))

    override suspend fun tree(since: String?): SyncTree =
        read(NotebookOps.TREE, SyncTree.serializer()) { if (since != null) put("since", since) }

    override suspend fun dailyNote(date: String?, period: String): DailyNoteRef =
        read(NotebookOps.DAILY_NOTE, DailyNoteRef.serializer()) {
            if (date != null) put("date", date)
            put("period", period)
        }

    override suspend fun capture(request: CaptureRequest): CaptureReply =
        read(NotebookOps.CAPTURE, CaptureReply.serializer(), encode(CaptureRequest.serializer(), request))

    override suspend fun clipRead(url: String, contentType: String?, bytes: ByteArray): ClipRead {
        val args = buildJsonObject {
            put("url", url)
            if (contentType != null) put("contentType", contentType)
        }
        return decode(ClipRead.serializer(), call(NotebookOps.CLIP_READ, args, bytes))
    }

    override suspend fun clipCompose(request: ClipComposeRequest): ClipNote =
        read(NotebookOps.CLIP_COMPOSE, ClipNote.serializer(), encode(ClipComposeRequest.serializer(), request))

    override suspend fun sampleNotes(): String? = read(NotebookOps.SAMPLE_NOTES, SampleNotesRef.serializer()).id

    override suspend fun tags(): List<TagCount> = read(NotebookOps.TAGS, TagList.serializer()).tags

    override suspend fun propertyNames(): List<PropertyName> =
        read(NotebookOps.PROPERTY_NAMES, PropertyNameList.serializer()).properties

    override suspend fun listProperties(): List<PropertyRow> =
        read(NotebookOps.LIST_PROPERTIES, PropertyRowList.serializer()).properties

    override suspend fun propertyNotes(name: String): List<PropertyNote> =
        read(NotebookOps.PROPERTY_NOTES, PropertyNoteList.serializer()) { put("name", name) }.notes

    override suspend fun renameProperty(from: String, to: String): PropertyRenamed =
        read(NotebookOps.RENAME_PROPERTY, PropertyRenamed.serializer()) {
            put("from", from)
            put("to", to)
        }

    override suspend fun deleteProperty(name: String): PropertyDeleted =
        read(NotebookOps.DELETE_PROPERTY, PropertyDeleted.serializer()) { put("name", name) }

    override suspend fun undoPropertyChange(undo: String): PropertyUndone =
        read(NotebookOps.UNDO_PROPERTY_CHANGE, PropertyUndone.serializer()) { put("undo", undo) }

    override suspend fun renameTag(from: String, to: String, noteIds: List<String>): TagRenameReply =
        read(NotebookOps.RENAME_TAG, TagRenameReply.serializer()) {
            put("from", from)
            put("to", to)
            put("noteIds", JsonArray(noteIds.map(::JsonPrimitive)))
        }

    override suspend fun duplicateNote(noteId: String): DuplicatedNote =
        read(NotebookOps.DUPLICATE_NOTE, DuplicatedNote.serializer()) { put("id", noteId) }

    override suspend fun templates(): TemplateList = read(NotebookOps.TEMPLATES, TemplateList.serializer()) {}

    override suspend fun templateContent(templateId: String): TemplateContent =
        read(NotebookOps.TEMPLATE_CONTENT, TemplateContent.serializer()) { put("id", templateId) }

    override suspend fun mergeNotes(noteId: String, intoId: String, start: Boolean): MergedNote =
        read(NotebookOps.MERGE_NOTES, MergedNote.serializer()) {
            put("id", noteId)
            put("into", intoId)
            put("place", if (start) "start" else "end")
        }

    override suspend fun randomNote(except: String?, folderId: String?, tag: String?): RandomNote =
        read(NotebookOps.RANDOM_NOTE, RandomNote.serializer()) {
            except?.let { put("except", it) }
            folderId?.let { put("folderId", it) }
            tag?.let { put("tag", it) }
        }

    override suspend fun createBase(folderId: String?, title: String?, choice: NewBaseChoice?): CreatedBase =
        read(NotebookOps.CREATE_BASE, CreatedBase.serializer()) {
            put("folderId", folderId?.let(::JsonPrimitive) ?: JsonNull)
            title?.let { put("title", it) }
            choice?.let { put("choice", it.json) }
        }

    override suspend fun createItem(
        folderId: String?,
        kind: String,
        ext: String,
        title: String?,
        describe: String?,
        target: app.penmoss.engine.api.CommentTarget?,
    ): CreatedBase =
        read(NotebookOps.CREATE_ITEM, CreatedBase.serializer()) {
            put("folderId", folderId?.let(::JsonPrimitive) ?: JsonNull)
            put("kind", kind)
            put("ext", ext)
            title?.let { put("title", it) }
            describe?.takeIf { it.isNotBlank() }?.let { put("describe", it) }
            target?.let {
                put(
                    "target",
                    kotlinx.serialization.json.buildJsonObject {
                        put("writer", it.writer)
                        put("session", it.session)
                        put("label", it.label)
                    },
                )
            }
        }

    override suspend fun plugins(states: String): PluginsSummary =
        read(NotebookOps.PLUGINS, PluginsSummary.serializer()) { put("states", states) }

    override suspend fun pluginBundle(folder: String): JsonArray =
        (call(NotebookOps.PLUGIN_BUNDLE) { put("folder", folder) }.value as? JsonObject)?.get("files") as? JsonArray
            ?: JsonArray(emptyList())

    override suspend fun pluginSources(): JsonArray =
        (call(NotebookOps.PLUGIN_SOURCES, JsonObject(emptyMap())).value as? JsonObject)?.get("sources") as? JsonArray ?: JsonArray(emptyList())

    override suspend fun pluginFoldersToCopy(sources: JsonArray): List<String> =
        ((call(NotebookOps.PLUGIN_FOLDERS_TO_COPY) { put("sources", sources) }.value as? JsonObject)?.get("folders") as? JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
            .orEmpty()

    override suspend fun putPluginFolder(folder: String, files: JsonArray) {
        call(NotebookOps.PUT_PLUGIN_FOLDER) {
            put("folder", folder)
            put("files", files)
        }
    }

    override suspend fun renameItem(id: String, title: String) {
        call(NotebookOps.RENAME_ITEM) {
            put("id", id)
            put("title", title)
        }
    }

    override suspend fun setNoteKey(id: String, key: String?, reassign: Boolean): SetNoteKeyReply =
        read(NotebookOps.SET_NOTE_KEY, SetNoteKeyReply.serializer()) {
            put("id", id)
            if (reassign) put("reassign", true)
            else put("key", key?.let(::JsonPrimitive) ?: JsonNull)
        }

    override suspend fun setFolderKeys(
        folderId: String,
        prefix: String?,
        floor: Int?,
        inherit: Boolean?,
    ): SetFolderKeysReply =
        read(NotebookOps.SET_FOLDER_KEYS, SetFolderKeysReply.serializer()) {
            put("id", folderId)
            put("prefix", prefix?.let(::JsonPrimitive) ?: JsonNull)
            floor?.let { put("floor", it) }
            inherit?.let { put("inherit", it) }
        }

    override suspend fun migrateFolderKeys(
        folderId: String,
        prefix: String?,
        apply: Boolean,
    ): MigrateFolderKeysReply =
        read(NotebookOps.MIGRATE_FOLDER_KEYS, MigrateFolderKeysReply.serializer()) {
            put("id", folderId)
            prefix?.let { put("prefix", it) }
            put("apply", apply)
        }

    override suspend fun removePlugin(folder: String) {
        call(NotebookOps.REMOVE_PLUGIN) { put("folder", folder) }
    }

    override suspend fun pluginPreview(archive: ByteArray, kind: String, origin: String, states: String): PluginPreview =
        decode(PluginPreview.serializer(), call(NotebookOps.PLUGIN_PREVIEW, pluginArgs(kind, origin, states), archive))

    /**
     * Installs the preview the page kept, so the archive crosses once; if the page has not kept it
     * (it reloaded, or this is another preview's), sends the archive again.
     */
    override suspend fun installPlugin(archive: ByteArray, kind: String, origin: String, states: String, staged: String?): PluginInstalled {
        if (staged != null) {
            try {
                return read(NotebookOps.INSTALL_PLUGIN, PluginInstalled.serializer()) {
                    put("staged", staged)
                    put("states", states)
                }
            } catch (error: ApiException) {
                if (error.code != "plugin_preview_gone") throw error
            }
        }
        return decode(PluginInstalled.serializer(), call(NotebookOps.INSTALL_PLUGIN, pluginArgs(kind, origin, states), archive))
    }

    /** What the engine page needs beside an archive from GitHub, whose bytes go as the call's own. */
    private fun pluginArgs(kind: String, origin: String, states: String) = buildJsonObject {
        put("kind", kind)
        put("origin", origin)
        put("states", states)
    }

    override suspend fun guideNewBase(source: NewBaseSource, choice: NewBaseChoice?): NewBaseGuide =
        read(NotebookOps.GUIDE_NEW_BASE, NewBaseGuide.serializer()) {
            put("source", source.json)
            choice?.let { put("choice", it.json) }
        }

    override suspend fun propertySchema(): List<SchemaProperty> =
        read(NotebookOps.PROPERTY_SCHEMA, PropertySchemaList.serializer()).properties

    override suspend fun queryBase(baseId: String, view: String?, offset: Int, limit: Int?, thisId: String?): BaseQueryReply =
        read(NotebookOps.QUERY_BASE, BaseQueryReply.serializer()) {
            put("id", baseId)
            view?.let { put("view", it) }
            put("offset", offset)
            limit?.let { put("limit", it) }
            thisId?.let { put("thisId", it) }
        }

    override suspend fun pageData(method: String, params: String): String =
        call(NotebookOps.PAGE_DATA) {
            put("method", method)
            put("params", PenmossJson.parseToJsonElement(params))
        }.value.toString()

    override suspend fun baseScreen(baseId: String, view: String?, offset: Int, limit: Int?): BaseScreenReply =
        read(NotebookOps.BASE_SCREEN, BaseScreenReply.serializer()) {
            put("id", baseId)
            view?.let { put("view", it) }
            put("offset", offset)
            limit?.let { put("limit", it) }
        }

    override suspend fun baseLayout(baseId: String, view: String, options: List<JsonObject>): JsonObject =
        read(NotebookOps.BASE_LAYOUT, JsonObject.serializer()) {
            put("id", baseId)
            put("view", view)
            put("options", JsonArray(options))
        }

    override suspend fun baseEmbed(
        target: String?,
        yaml: String?,
        view: String?,
        thisId: String,
        layouts: Map<String, List<JsonObject>>,
    ): JsonObject =
        read(NotebookOps.BASE_EMBED, JsonObject.serializer()) {
            target?.let { put("target", it) }
            yaml?.let { put("yaml", it) }
            view?.let { put("view", it) }
            put("thisId", thisId)
            if (layouts.isNotEmpty()) put("layouts", JsonObject(layouts.mapValues { (_, options) -> JsonArray(options) }))
        }

    override suspend fun changeBase(baseId: String, change: JsonObject): BaseChanged =
        read(NotebookOps.CHANGE_BASE, BaseChanged.serializer()) {
            put("id", baseId)
            put("change", change)
        }

    override suspend fun baseThreads(baseId: String): JsonObject =
        read(NotebookOps.BASE_THREADS, JsonObject.serializer()) { put("id", baseId) }

    override suspend fun changeBaseComments(baseId: String, change: JsonObject): JsonObject =
        read(NotebookOps.CHANGE_BASE_COMMENTS, JsonObject.serializer()) {
            put("id", baseId)
            put("change", change)
        }

    override suspend fun checkBaseFormula(baseId: String, view: String?, name: String, expression: String): BaseFormulaCheck =
        read(NotebookOps.CHECK_BASE_FORMULA, BaseFormulaCheck.serializer()) {
            put("id", baseId)
            view?.let { put("view", it) }
            put("name", name)
            put("expression", expression)
        }

    override suspend fun exportBase(baseId: String, view: String?, format: String): BaseExport =
        read(NotebookOps.EXPORT_BASE, BaseExport.serializer()) {
            put("id", baseId)
            view?.let { put("view", it) }
            put("format", format)
        }

    override suspend fun newNoteInBase(baseId: String, view: String?, lane: JsonElement?): BaseNoteMade =
        read(NotebookOps.NEW_NOTE_IN_BASE, BaseNoteMade.serializer()) {
            put("id", baseId)
            view?.let { put("view", it) }
            lane?.let { put("lane", it) }
        }

    override suspend fun moveBaseCard(baseId: String, view: String?, noteId: String, lane: JsonElement) {
        call(NotebookOps.MOVE_BASE_CARD) {
            put("id", baseId)
            view?.let { put("view", it) }
            put("note", noteId)
            put("lane", lane)
        }
    }

    override suspend fun setBaseCell(noteId: String, name: String, value: JsonElement) {
        call(NotebookOps.SET_BASE_CELL) {
            put("note", noteId)
            put("name", name)
            put("value", value)
        }
    }

    override suspend fun setPropertySchema(
        name: String,
        type: String?,
        options: List<PropertyOption>?,
        renames: Map<String, String>,
    ): PropertySchemaSet = read(NotebookOps.SET_PROPERTY_SCHEMA, PropertySchemaSet.serializer()) {
        put("name", name)
        put("type", type?.let(::JsonPrimitive) ?: JsonNull)
        if (options != null) {
            put("options", JsonArray(options.map { JsonObject(mapOf("value" to JsonPrimitive(it.value), "colour" to JsonPrimitive(it.colour))) }))
        }
        if (renames.isNotEmpty()) put("renames", JsonObject(renames.mapValues { JsonPrimitive(it.value) }))
    }

    override suspend fun addPropertyOptions(name: String, values: List<String>) {
        call(NotebookOps.ADD_PROPERTY_OPTIONS, buildJsonObject {
            put("name", name)
            put("values", JsonArray(values.map(::JsonPrimitive)))
        })
    }

    override suspend fun transferBundle(notes: List<String>, folders: List<String>): JsonObject =
        read(NotebookOps.TRANSFER_BUNDLE, TransferBundleReply.serializer(), transferItems(notes, folders)).bundle

    override suspend fun transferTake(bundle: JsonObject, folderId: String?, tags: Boolean, moved: Boolean): TakenBundle =
        read(NotebookOps.TRANSFER_TAKE, TakenBundle.serializer()) {
            put("bundle", bundle)
            put("folderId", nullable(folderId))
            put("tags", tags)
            put("moved", moved)
        }

    override suspend fun transferRemove(notes: List<String>, folders: List<String>): RemovedItems =
        read(NotebookOps.TRANSFER_REMOVE, RemovedItems.serializer(), transferItems(notes, folders))

    private fun transferItems(notes: List<String>, folders: List<String>) = buildJsonObject {
        put("notes", JsonArray(notes.map(::JsonPrimitive)))
        put("folders", JsonArray(folders.map(::JsonPrimitive)))
    }

    override suspend fun putSettings(change: SettingsChange): SettingsReply =
        read(NotebookOps.PUT_SETTINGS, SettingsReply.serializer(), encode(SettingsChange.serializer(), change))

    override suspend fun deviceSettings(): DeviceSettingsReply = read(NotebookOps.DEVICE_SETTINGS, DeviceSettingsReply.serializer())

    override suspend fun changeDeviceSettings(set: JsonObject): DeviceSettingsReply =
        read(NotebookOps.CHANGE_DEVICE_SETTINGS, DeviceSettingsReply.serializer()) { put("set", set) }

    override suspend fun agentSessions(): AgentSessionList = read(NotebookOps.AGENT_SESSIONS, AgentSessionList.serializer())

    override suspend fun moveNote(noteId: String, folderId: String?, from: InFolder?, place: NotePlace?): FiledNote {
        // `folderId` is sent even when null, which files the note at the top level; so is
        // `fromFolderId` when there is one, null meaning the top level.
        val reply = call(NotebookOps.MOVE_NOTE) {
            put("id", noteId)
            put("folderId", nullable(folderId))
            if (from != null) put("fromFolderId", nullable(from.folderId))
            if (place != null) put("place", placeOf(place.before, place.after))
        }.value as? JsonObject
        // The folder the notebook filed it in (a gone folder's safe place, A757).
        val used = reply?.get("folderId") ?: return FiledNote(folderId)
        return FiledNote(if (used is JsonNull) null else used.jsonPrimitive.content)
    }

    override suspend fun createFolder(id: String, name: String, parentId: String?): FolderRef =
        read(NotebookOps.CREATE_FOLDER, FolderRef.serializer()) {
            put("id", id)
            put("name", name)
            put("parentId", nullable(parentId))
        }

    override suspend fun patchFolder(id: String, patch: FolderPatch): FolderRef {
        val from = buildJsonObject {
            if (patch.checkName) put("name", patch.fromName ?: "")
            if (patch.checkParent) put("parentId", nullable(patch.fromParentId))
        }
        return read(NotebookOps.PATCH_FOLDER, FolderRef.serializer()) {
            put("id", id)
            patch.name?.let { put("name", it) }
            if (patch.changeParent) put("parentId", nullable(patch.parentId))
            patch.sortMode?.let { put("sortMode", it) }
            if (from.isNotEmpty()) put("from", from)
            patch.place?.let { put("place", placeOf(it.before, it.after)) }
        }
    }

    override suspend fun setRootSortMode(sortMode: String) {
        call(NotebookOps.SET_ROOT_SORT_MODE) { put("sortMode", sortMode) }
    }

    override suspend fun aiSetting(folderId: String?): String =
        read(NotebookOps.AI_SETTING, AiValue.serializer()) { if (folderId != null) put("folderId", folderId) }.value

    override suspend fun setAiSetting(folderId: String?, value: String): String =
        read(NotebookOps.SET_AI_SETTING, AiValue.serializer()) {
            if (folderId != null) put("folderId", folderId)
            put("value", value)
        }.value

    override suspend fun aiNote(noteId: String): AiNoteStatus = read(NotebookOps.AI_NOTE, AiNoteStatus.serializer()) { put("id", noteId) }

    override suspend fun describeNow(noteId: String): AiNowAnswer =
        read(NotebookOps.DESCRIBE_NOW, AiNowAnswer.serializer()) { put("id", noteId) }

    override suspend fun describeAll(folderId: String?): Int =
        read(NotebookOps.DESCRIBE_ALL, AiCount.serializer()) { put("folderId", nullable(folderId)) }.count

    override suspend fun setTagDescription(tag: String, description: String): String? =
        read(NotebookOps.SET_TAG_DESCRIPTION, TagDescribed.serializer()) {
            put("tag", tag)
            put("description", description)
        }.description

    override suspend fun changeTags(changes: List<TagChange>): TagChangeReply =
        read(NotebookOps.CHANGE_TAGS, TagChangeReply.serializer(), encode(TagChanges.serializer(), TagChanges(changes)))

    override suspend fun undoTagChange(undo: String): TagChangeReply =
        read(NotebookOps.UNDO_TAG_CHANGE, TagChangeReply.serializer()) { put("undo", undo) }

    override suspend fun describeTag(tag: String): AiNowAnswer = read(NotebookOps.DESCRIBE_TAG, AiNowAnswer.serializer()) { put("tag", tag) }

    override suspend fun describeAllTags(replace: Boolean): Int =
        read(NotebookOps.DESCRIBE_ALL_TAGS, AiCount.serializer()) { put("replace", replace) }.count

    override suspend fun tagsToDescribe(): TagsToDescribe = read(NotebookOps.TAGS_TO_DESCRIBE, TagsToDescribe.serializer())

    override suspend fun mergeFolder(id: String, into: String): Boolean =
        read(NotebookOps.MERGE_FOLDER, FolderMerged.serializer()) {
            put("id", id)
            put("into", into)
        }.merged

    override suspend fun tagNotes(ids: List<String>, tag: String, add: Boolean): List<String> =
        read(NotebookOps.TAG_NOTES, TaggedNotes.serializer()) {
            put("ids", kotlinx.serialization.json.JsonArray(ids.map { kotlinx.serialization.json.JsonPrimitive(it) }))
            put("tag", tag)
            put("add", add)
        }.notes

    override suspend fun listTasks(status: String, query: String?, limit: Int?, sort: String): TaskListReply =
        read(NotebookOps.LIST_TASKS, TaskListReply.serializer()) {
            put("status", status)
            if (query != null) put("query", query)
            if (limit != null) put("limit", limit)
            put("sort", sort)
        }

    override suspend fun setTaskDue(noteId: String, index: Int, due: String?, expectedText: String?): TaskDueReply =
        read(NotebookOps.SET_TASK_DUE, TaskDueReply.serializer()) {
            put("id", noteId)
            put("index", index)
            put("due", due)
            if (expectedText != null) put("expectedText", expectedText)
        }

    override suspend fun toggleTask(noteId: String, index: Int, checked: Boolean?, expectedText: String?): ToggleTaskReply =
        read(NotebookOps.TOGGLE_TASK, ToggleTaskReply.serializer()) {
            put("id", noteId)
            put("index", index)
            if (checked != null) put("checked", checked)
            if (expectedText != null) put("expectedText", expectedText)
        }

    override suspend fun deleteFolder(id: String, trashNotes: List<String>): Boolean = read(NotebookOps.DELETE_FOLDER, FolderDeleted.serializer()) {
        put("id", id)
        if (trashNotes.isNotEmpty()) put("trashNotes", kotlinx.serialization.json.JsonArray(trashNotes.map { kotlinx.serialization.json.JsonPrimitive(it) }))
    }.deleted

    override suspend fun trashNote(noteId: String, knownSeq: Long): TrashedNote =
        read(NotebookOps.TRASH_NOTE, TrashedNote.serializer()) {
            put("id", noteId)
            put("knownSeq", knownSeq)
        }

    override suspend fun restoreNote(noteId: String): RestoredNote = read(NotebookOps.RESTORE_NOTE, RestoredNote.serializer()) { put("id", noteId) }

    override suspend fun trash(): List<TrashListed> = read(NotebookOps.TRASH, TrashList.serializer()).notes

    override suspend fun folderTrash(): List<TrashedFolderListed> = read(NotebookOps.FOLDER_TRASH, FolderTrashList.serializer()).folders

    override suspend fun restoreFolder(id: String): RestoredFolder = read(NotebookOps.RESTORE_FOLDER, RestoredFolder.serializer()) { put("id", id) }

    override suspend fun agentActivity(): List<AgentActivityEntry> = read(NotebookOps.AGENT_ACTIVITY, AgentActivityList.serializer()).entries

    override suspend fun undoAgentActivity(id: Long): ActivityUndone =
        read(NotebookOps.UNDO_AGENT_ACTIVITY, ActivityUndone.serializer()) { put("id", id) }

    override suspend fun history(noteId: String): NoteHistory = read(NotebookOps.HISTORY, NoteHistory.serializer()) { put("id", noteId) }

    override suspend fun versionList(noteId: String): NoteHistory =
        read(NotebookOps.HISTORY, NoteHistory.serializer()) {
            put("id", noteId)
            put("summaries", false)
        }

    override suspend fun versionSummaries(noteId: String, commits: List<String>): Map<String, String> =
        read(NotebookOps.VERSION_SUMMARIES, app.penmoss.engine.api.VersionSummaries.serializer()) {
            put("id", noteId)
            put("commits", kotlinx.serialization.json.JsonArray(commits.map(::JsonPrimitive)))
        }.summaries

    override suspend fun backlinks(noteId: String, title: String): BacklinksReply =
        read(NotebookOps.BACKLINKS, BacklinksReply.serializer()) { put("id", noteId) }

    override suspend fun searchNotes(
        query: String,
        matchCase: Boolean,
        folderId: String?,
        tag: String?,
        after: Long?,
        limit: Int,
    ): NoteSearchReply =
        read(NotebookOps.SEARCH_NOTES, NoteSearchReply.serializer()) {
            put("q", query)
            if (matchCase) put("matchCase", true)
            if (folderId != null) put("folderId", folderId)
            if (tag != null) put("tag", tag)
            if (after != null) put("after", after)
            put("limit", limit)
        }

    override suspend fun graphExtras(): GraphExtrasReply = read(NotebookOps.GRAPH_EXTRAS, GraphExtrasReply.serializer())

    override suspend fun graphMatches(queries: List<String>): GraphMatchesReply =
        read(NotebookOps.GRAPH_MATCHES, GraphMatchesReply.serializer()) {
            put("queries", JsonArray(queries.map(::JsonPrimitive)))
        }

    override suspend fun versionDetail(noteId: String, version: Long): VersionDetail =
        read(NotebookOps.VERSION_DETAIL, VersionDetail.serializer(), version(noteId, version))

    override suspend fun restoreVersion(noteId: String, version: Long): RestoredVersion =
        decode(RestoredVersion.serializer(), call(NotebookOps.RESTORE_VERSION, version(noteId, version), ask = OwnerAsks.restore(noteId, version)))

    override suspend fun revertVersion(noteId: String, version: Long): RevertedVersion =
        decode(RevertedVersion.serializer(), call(NotebookOps.REVERT_VERSION, version(noteId, version), ask = OwnerAsks.restore(noteId, version)))

    override suspend fun versionDetailAt(noteId: String, version: Long, commit: String): VersionDetail =
        read(NotebookOps.VERSION_DETAIL, VersionDetail.serializer(), version(noteId, version, commit))

    override suspend fun restoreVersionAt(noteId: String, version: Long, commit: String): RestoredVersion =
        decode(RestoredVersion.serializer(), call(NotebookOps.RESTORE_VERSION, version(noteId, version, commit), ask = OwnerAsks.restore(noteId, version)))

    override suspend fun revertVersionAt(noteId: String, version: Long, commit: String): RevertedVersion =
        decode(RevertedVersion.serializer(), call(NotebookOps.REVERT_VERSION, version(noteId, version, commit), ask = OwnerAsks.restore(noteId, version)))

    override suspend fun saveVersion(noteId: String) {
        call(NotebookOps.SAVE_VERSION) { put("id", noteId) }
    }

    override suspend fun purgeNote(noteId: String) {
        call(NotebookOps.PURGE_NOTE, buildJsonObject { put("id", noteId) }, ask = OwnerAsks.purge(noteId))
    }

    /** A version by its id, and by the [commit] that made it when known (a windowed list's, PEN-298). */
    private fun version(noteId: String, version: Long, commit: String = "") = buildJsonObject {
        put("id", noteId)
        put("version", version)
        if (commit.isNotEmpty()) put("commit", commit)
    }

    override suspend fun putAttachment(sha256: String, file: File, noteId: String?, ext: String?) {
        val args = buildJsonObject {
            put("sha256", sha256)
            if (noteId != null) put("note", noteId)
            if (ext != null) put("ext", ext)
        }
        call(NotebookOps.PUT_ATTACHMENT, args, file.readBytes())
    }

    override suspend fun attachmentSize(sha256: String): Long? =
        read(NotebookOps.ATTACHMENT_SIZE, AttachmentSize.serializer()) { put("sha256", sha256) }.size?.takeIf { it >= 0 }

    override suspend fun attachment(sha256: String): ByteArray =
        call(NotebookOps.ATTACHMENT) { put("sha256", sha256) }.bytes ?: ByteArray(0)

    private suspend fun <T> read(op: String, serializer: KSerializer<T>, args: JsonObject = EMPTY): T =
        decode(serializer, call(op, args))

    private suspend fun <T> read(
        op: String,
        serializer: KSerializer<T>,
        args: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit,
    ): T = read(op, serializer, buildJsonObject(args))

    private suspend fun call(op: String, args: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit): NotebookReply =
        call(op, buildJsonObject(args))

    private fun <T> decode(serializer: KSerializer<T>, reply: NotebookReply): T =
        PenmossJson.decodeFromJsonElement(serializer, reply.value)

    private fun <T> encode(serializer: KSerializer<T>, value: T): JsonObject =
        PenmossJson.encodeToJsonElement(serializer, value).jsonObject

    /**
     * One call to the page, within [Limits]. A refusal is the notebook's [ApiException]; a page
     * that can't answer (closed, not open, out of time) is an [IOException], as a network failure
     * was, so the sync tries again later. [ask]: the owner check the page may ask for while it runs.
     */
    private suspend fun call(op: String, args: JsonObject, bytes: ByteArray? = null, ask: String? = null): NotebookReply {
        val asked = ask?.let(asks::begin)
        try {
            return if (asked == null) {
                withTimeout(limits.requestMs) { engine().notebook(op, args, bytes) }
            } else {
                asking(asked) { engine().notebook(op, args, bytes, timeoutMs = null) }
            }
        } catch (error: TimeoutCancellationException) {
            throw IOException("The notebook did not answer in time", error)
        } catch (error: GitChannelException) {
            throw IOException("The notebook could not answer: ${error.message}", error)
        } catch (error: GitRefusal) {
            throw IOException("The notebook could not open: ${error.message}", error)
        } finally {
            asked?.let { asks.end(it) }
        }
    }

    /**
     * A call that may ask the person (A887): its own time runs only while they are not being
     * asked. Out of time before they confirmed: withdrawn, so a later confirmation does nothing,
     * and the app says it failed. Confirmed: it goes on, and the page has [Limits.afterMs] to
     * finish it; past that the app cannot tell, and says so.
     */
    private suspend fun <T> asking(ask: OwnerAsks.Ask, call: suspend () -> T): T = coroutineScope {
        val work = async { call() }
        val began = System.currentTimeMillis()
        var confirmedAt = -1L
        while (true) {
            val done = withTimeoutOrNull(limits.stepMs) { work.await() }
            if (done != null || work.isCompleted) return@coroutineScope done ?: work.await()
            val now = System.currentTimeMillis()
            if (ask.committed) {
                if (confirmedAt < 0) confirmedAt = now
                if (now - confirmedAt > limits.afterMs) {
                    work.cancel()
                    throw IOException("The notebook did not answer after you confirmed. It may have done it: check before trying again.")
                }
                continue
            }
            val own = now - began - ask.promptedMs()
            if ((own > limits.requestMs || now - began > limits.askedMs) && ask.withdraw()) {
                work.cancel()
                throw IOException("The notebook did not answer in time, so nothing was done.")
            }
        }
        @Suppress("UNREACHABLE_CODE")
        error("unreachable")
    }

    private fun nullable(value: String?): JsonElement = value?.let(::JsonPrimitive) ?: JsonNull

    private fun placeOf(before: String?, after: String?) = buildJsonObject {
        before?.let { put("before", it) }
        after?.let { put("after", it) }
    }

    @Serializable
    private data class TagDescribed(val tag: String = "", val description: String? = null)

    @Serializable
    private data class AiValue(val value: String)

    @Serializable
    private data class AiCount(val count: Int = 0)

    @Serializable
    private data class FolderDeleted(val deleted: Boolean = false)

    @Serializable
    private data class FolderMerged(val merged: Boolean = false)

    @Serializable
    private data class TaggedNotes(val notes: List<String> = emptyList())

    @Serializable
    private data class AttachmentSize(val size: Long? = null)

    private companion object {
        val EMPTY = JsonObject(emptyMap())
    }
}
