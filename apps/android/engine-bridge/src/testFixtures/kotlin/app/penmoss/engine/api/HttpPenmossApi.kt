package app.penmoss.engine.api

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resumeWithException
import okio.BufferedSink
import okio.source


/**
 * The notes API over HTTP, for tests that script a notebook's answers on a MockWebServer: the
 * Senders', the sync's and the screens' tests. The app itself calls a git notebook through
 * `GitNotebookApi` (engine-git, A1753), never HTTP.
 */
class HttpPenmossApi(
    private val apiOrigin: HttpUrl,
    private val client: OkHttpClient,
) : NotebookApi {
    constructor(apiOrigin: String, client: OkHttpClient) : this(apiOrigin.toHttpUrl(), client)

    private suspend fun sendEmpty(request: Request) = call(request) { response ->
        if (!response.isSuccessful) throw errorOf(response, response.body.string())
    }

    override suspend fun changes(since: Long): ChangesPage =
        get(url("sync/changes") { addQueryParameter("since", since.toString()) }, ChangesPage.serializer())

    override suspend fun batch(notes: List<BatchEntry>): BatchReply =
        send("POST", url("sync/batch"), json(BatchRequest.serializer(), BatchRequest(notes)), BatchReply.serializer())

    override suspend fun tree(since: String?): SyncTree =
        get(url("sync/tree") { if (since != null) addQueryParameter("since", since) }, SyncTree.serializer())

    override suspend fun dailyNote(date: String?, period: String): DailyNoteRef =
        send(
            "POST",
            url("api/daily"),
            buildJsonObject {
                if (date != null) put("date", date)
                put("period", period)
            }.toString().toRequestBody(JSON_TYPE),
            DailyNoteRef.serializer(),
        )

    override suspend fun capture(request: CaptureRequest): CaptureReply =
        send("POST", url("api/capture"), json(CaptureRequest.serializer(), request), CaptureReply.serializer())

    override suspend fun sampleNotes(): String? =
        send("POST", url("api/sample-notes"), "{}".toRequestBody(JSON_TYPE), SampleNotesRef.serializer()).id

    override suspend fun tags(): List<TagCount> = get(url("api/tags"), TagList.serializer()).tags

    override suspend fun renameTag(from: String, to: String, noteIds: List<String>): TagRenameReply {
        val body = buildJsonObject {
            put("from", from)
            put("to", to)
            put("noteIds", JsonArray(noteIds.map(::JsonPrimitive)))
        }
        return send("POST", url("api/tags/rename"), body.toString().toRequestBody(JSON_TYPE), TagRenameReply.serializer())
    }

    override suspend fun duplicateNote(noteId: String): DuplicatedNote =
        send("POST", url("api/notes/$noteId/duplicate"), "{}".toRequestBody(JSON_TYPE), DuplicatedNote.serializer())

    override suspend fun transferBundle(notes: List<String>, folders: List<String>): JsonObject =
        send("POST", url("api/transfer/bundle"), transferItems(notes, folders).toString().toRequestBody(JSON_TYPE), TransferBundleReply.serializer()).bundle

    override suspend fun transferTake(bundle: JsonObject, folderId: String?, tags: Boolean): TakenBundle {
        val body = buildJsonObject {
            put("bundle", bundle)
            put("folderId", folderId?.let(::JsonPrimitive) ?: JsonNull)
            put("tags", tags)
        }
        return send("POST", url("api/transfer/take"), body.toString().toRequestBody(JSON_TYPE), TakenBundle.serializer())
    }

    override suspend fun transferRemove(notes: List<String>, folders: List<String>): RemovedItems =
        send("POST", url("api/transfer/remove"), transferItems(notes, folders).toString().toRequestBody(JSON_TYPE), RemovedItems.serializer())

    private fun transferItems(notes: List<String>, folders: List<String>) = buildJsonObject {
        put("notes", JsonArray(notes.map(::JsonPrimitive)))
        put("folders", JsonArray(folders.map(::JsonPrimitive)))
    }

    override suspend fun putSettings(change: SettingsChange): SettingsReply =
        send("PUT", url("api/settings"), json(SettingsChange.serializer(), change), SettingsReply.serializer())

    /**
     * A git notebook's device map (A1014): `GET /android/device-settings` on its notes server in
     * the engine page, never the Penmoss server. The device's settings when it is the Journal
     * notebook and there is no account.
     */
    override suspend fun deviceSettings(): DeviceSettingsReply = get(url("android/device-settings"), DeviceSettingsReply.serializer())

    /**
     * Changes the device's settings in a git notebook's device map (A1014): `PUT
     * /android/device-settings` `{ set }`, a null removing one. Answers the map after the change.
     */
    override suspend fun changeDeviceSettings(set: JsonObject): DeviceSettingsReply =
        send("PUT", url("android/device-settings"), JsonObject(mapOf("set" to set)).toString().toRequestBody(JSON_TYPE), DeviceSettingsReply.serializer())

    /**
     * Send to…'s sessions (T60, A1076): `GET /android/agent-sessions` on the notebook's notes
     * server in the engine page, read from the notebook's WorkspaceDoc.
     */
    override suspend fun agentSessions(): AgentSessionList = get(url("android/agent-sessions"), AgentSessionList.serializer())

    override suspend fun moveNote(noteId: String, folderId: String?, from: InFolder?, place: NotePlace?): FiledNote {
        // `folderId` is sent even when null, which files the note at the top level; so is
        // `fromFolderId` when there is one, null meaning the top level.
        val body = buildJsonObject {
            put("folderId", folderId?.let(::JsonPrimitive) ?: JsonNull)
            if (from != null) put("fromFolderId", from.folderId?.let(::JsonPrimitive) ?: JsonNull)
            if (place != null) {
                put("place", buildJsonObject {
                    place.before?.let { put("before", it) }
                    place.after?.let { put("after", it) }
                })
            }
        }
        val reply = send("POST", url("api/notes/$noteId/move"), body.toString().toRequestBody(JSON_TYPE), JsonObject.serializer())
        // The folder the server filed it in (a gone folder's safe place, A757); an older
        // server does not say, and filed it where asked.
        val used = reply["folderId"] ?: return FiledNote(folderId)
        return FiledNote(if (used is JsonNull) null else used.jsonPrimitive.content)
    }

    override suspend fun createFolder(id: String, name: String, parentId: String?): FolderRef {
        val body = buildJsonObject {
            put("id", id)
            put("name", name)
            put("parentId", parentId?.let(::JsonPrimitive) ?: JsonNull)
        }
        return send("POST", url("api/folders"), body.toString().toRequestBody(JSON_TYPE), FolderRef.serializer())
    }

    override suspend fun patchFolder(id: String, patch: FolderPatch): FolderRef {
        val from = buildJsonObject {
            if (patch.checkName) put("name", patch.fromName ?: "")
            if (patch.checkParent) put("parentId", patch.fromParentId?.let(::JsonPrimitive) ?: JsonNull)
        }
        val body = buildJsonObject {
            patch.name?.let { put("name", it) }
            if (patch.changeParent) put("parentId", patch.parentId?.let(::JsonPrimitive) ?: JsonNull)
            patch.sortMode?.let { put("sortMode", it) }
            if (from.isNotEmpty()) put("from", from)
            patch.place?.let { place ->
                put("place", buildJsonObject {
                    place.before?.let { put("before", it) }
                    place.after?.let { put("after", it) }
                })
            }
        }
        return send("PATCH", url("api/folders/$id"), body.toString().toRequestBody(JSON_TYPE), FolderRef.serializer())
    }

    override suspend fun setRootSortMode(sortMode: String) {
        val body = buildJsonObject { put("sortMode", sortMode) }
        sendEmpty(request(url("api/folders/root")).method("PATCH", body.toString().toRequestBody(JSON_TYPE)).build())
    }

    override suspend fun aiSetting(folderId: String?): String =
        get(url(if (folderId == null) "api/ai/notebook" else "api/ai/folders/$folderId"), AiValue.serializer()).value

    override suspend fun setAiSetting(folderId: String?, value: String): String =
        send(
            "PATCH",
            url(if (folderId == null) "api/ai/notebook" else "api/ai/folders/$folderId"),
            json(AiValue.serializer(), AiValue(value)),
            AiValue.serializer(),
        ).value

    override suspend fun aiNote(noteId: String): AiNoteStatus = get(url("api/ai/notes/$noteId"), AiNoteStatus.serializer())

    override suspend fun describeNow(noteId: String): AiNowAnswer =
        send("POST", url("api/ai/notes/$noteId/describe"), "{}".toRequestBody(JSON_TYPE), AiNowAnswer.serializer())

    override suspend fun describeAll(folderId: String?): Int {
        val body = buildJsonObject { put("folderId", folderId?.let(::JsonPrimitive) ?: JsonNull) }
        return send("POST", url("api/ai/describe-all"), body.toString().toRequestBody(JSON_TYPE), AiCount.serializer()).count
    }

    override suspend fun setTagDescription(tag: String, description: String): String? {
        val body = buildJsonObject {
            put("tag", tag)
            put("description", description)
        }
        return send("PUT", url("api/tags/description"), body.toString().toRequestBody(JSON_TYPE), TagDescribed.serializer()).description
    }

    override suspend fun changeTags(changes: List<TagChange>): TagChangeReply =
        send("POST", url("api/tags/change"), json(TagChanges.serializer(), TagChanges(changes)), TagChangeReply.serializer())

    override suspend fun undoTagChange(undo: String): TagChangeReply {
        val body = buildJsonObject { put("undo", undo) }
        return send("POST", url("api/tags/undo"), body.toString().toRequestBody(JSON_TYPE), TagChangeReply.serializer())
    }

    override suspend fun describeTag(tag: String): AiNowAnswer {
        val body = buildJsonObject { put("tag", tag) }
        return send("POST", url("api/ai/tags/describe"), body.toString().toRequestBody(JSON_TYPE), AiNowAnswer.serializer())
    }

    override suspend fun describeAllTags(replace: Boolean): Int {
        val body = buildJsonObject { put("replace", replace) }
        return send("POST", url("api/ai/tags/describe-all"), body.toString().toRequestBody(JSON_TYPE), AiCount.serializer()).count
    }

    override suspend fun tagsToDescribe(): TagsToDescribe = get(url("api/ai/tags/to-describe"), TagsToDescribe.serializer())

    @Serializable
    private data class TagDescribed(val tag: String = "", val description: String? = null)

    @Serializable
    private data class AiValue(val value: String)

    @Serializable
    private data class AiCount(val count: Int = 0)

    override suspend fun deleteFolder(id: String, trashNotes: List<String>): Boolean {
        val reply = send("DELETE", url("api/folders/$id"), "{}".toRequestBody(JSON_TYPE), FolderDeleted.serializer())
        return reply.deleted
    }

    @Serializable
    private data class FolderDeleted(val deleted: Boolean = false)

    override suspend fun trashNote(noteId: String, knownSeq: Long): TrashedNote =
        send("POST", url("api/notes/$noteId/trash"), json(TrashRequest.serializer(), TrashRequest(knownSeq)), TrashedNote.serializer())

    override suspend fun restoreNote(noteId: String): RestoredNote =
        send("POST", url("api/notes/$noteId/restore"), "{}".toRequestBody(JSON_TYPE), RestoredNote.serializer())

    override suspend fun trash(): List<TrashListed> = get(url("api/trash"), TrashList.serializer()).notes

    override suspend fun folderTrash(): List<TrashedFolderListed> =
        get(url("api/folders/trash"), FolderTrashList.serializer()).folders

    override suspend fun restoreFolder(id: String): RestoredFolder =
        send("POST", url("api/folders/$id/restore"), "{}".toRequestBody(JSON_TYPE), RestoredFolder.serializer())

    override suspend fun agentActivity(): List<AgentActivityEntry> =
        get(url("api/agent-activity"), AgentActivityList.serializer()).entries

    override suspend fun undoAgentActivity(id: Long): ActivityUndone =
        send("POST", url("api/agent-activity/$id/undo"), "{}".toRequestBody(JSON_TYPE), ActivityUndone.serializer())

    override suspend fun history(noteId: String): NoteHistory =
        get(url("api/notes/$noteId/versions"), NoteHistory.serializer())

    override suspend fun backlinks(noteId: String, title: String): BacklinksReply =
        get(
            url("api/notes/$noteId/backlinks") { addQueryParameter("title", title) },
            BacklinksReply.serializer(),
        )

    override suspend fun versionDetail(noteId: String, version: Long): VersionDetail =
        get(url("api/notes/$noteId/versions/$version"), VersionDetail.serializer())

    override suspend fun restoreVersion(noteId: String, version: Long): RestoredVersion =
        send("POST", url("api/notes/$noteId/versions/$version/restore"), "{}".toRequestBody(JSON_TYPE), RestoredVersion.serializer())

    override suspend fun revertVersion(noteId: String, version: Long): RevertedVersion =
        send("POST", url("api/notes/$noteId/versions/$version/revert"), "{}".toRequestBody(JSON_TYPE), RevertedVersion.serializer())

    override suspend fun saveVersion(noteId: String) {
        sendEmpty(request(url("api/notes/$noteId/versions")).post("{}".toRequestBody(JSON_TYPE)).build())
    }

    override suspend fun purgeNote(noteId: String) {
        sendEmpty(request(url("api/notes/$noteId")).delete().build())
    }

    @Serializable
    private data class TrashRequest(val knownSeq: Long)

    override suspend fun putAttachment(sha256: String, file: File, noteId: String?, ext: String?) {
        val target = url("api/attachments/$sha256") {
            if (noteId != null) addQueryParameter("note", noteId)
            if (ext != null) addQueryParameter("ext", ext)
        }
        val started = AtomicBoolean(false)
        // Streamed from the file (review PS2), with its length, which the server checks.
        val body = object : RequestBody() {
            override fun contentType() = OCTET_STREAM

            override fun contentLength() = file.length()

            override fun writeTo(sink: BufferedSink) {
                started.set(true)
                file.source().use { sink.writeAll(it) }
            }
        }
        val request = request(target).put(body).build()
        try {
            call(request) { response ->
                if (!response.isSuccessful) throw errorOf(response, response.body.string())
            }
        } catch (error: ApiException) {
            throw error
        } catch (error: IOException) {
            throw if (started.get()) UploadInterrupted(error) else error
        }
    }

    override suspend fun attachmentSize(sha256: String): Long? {
        val request = request(url("api/attachments/$sha256")).head().build()
        return call(request) { response ->
            when {
                response.code == 404 -> null
                !response.isSuccessful -> throw errorOf(response, "")
                else -> response.header("Content-Length")?.toLongOrNull()?.takeIf { it >= 0 }
            }
        }
    }

    override suspend fun attachment(sha256: String): ByteArray {
        val request = request(url("api/attachments/$sha256")).header("Accept", "*/*").get().build()
        return call(request) { response ->
            if (!response.isSuccessful) throw errorOf(response, response.body.string())
            response.body.bytes()
        }
    }

    private fun url(path: String, query: HttpUrl.Builder.() -> Unit = {}): HttpUrl =
        apiOrigin.newBuilder().addPathSegments(path).apply(query).build()

    private fun request(url: HttpUrl): Request.Builder = Request.Builder().url(url).header("Accept", "application/json")

    private fun <T> json(serializer: KSerializer<T>, value: T): RequestBody =
        PenmossJson.encodeToString(serializer, value).toRequestBody(JSON_TYPE)

    private suspend fun <T> get(url: HttpUrl, serializer: KSerializer<T>): T =
        execute(request(url).get().build(), serializer)

    private suspend fun <T> send(
        method: String,
        url: HttpUrl,
        body: RequestBody,
        serializer: KSerializer<T>,
    ): T = execute(request(url).method(method, body).build(), serializer)

    private suspend fun <T> execute(request: Request, serializer: KSerializer<T>): T =
        call(request) { response ->
            val text = response.body.string()
            if (!response.isSuccessful) throw errorOf(response, text)
            PenmossJson.decodeFromString(serializer, text)
        }

    /**
     * Runs [request], reading its response with [read] on OkHttp's thread. Cancelling the
     * coroutine cancels the call at once (A329): a background run WorkManager stops does not
     * wait for a slow request to end.
     */
    private suspend fun <R> call(request: Request, read: (Response) -> R): R =
        suspendCancellableCoroutine { continuation ->
            val call = client.newCall(request)
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(
                object : Callback {
                    override fun onFailure(call: Call, e: IOException) = continuation.resumeWithException(e)

                    override fun onResponse(call: Call, response: Response) =
                        continuation.resumeWith(runCatching { response.use(read) })
                },
            )
        }

    private fun errorOf(response: Response, text: String): ApiException {
        val status = response.code
        val body = runCatching { PenmossJson.parseToJsonElement(text).jsonObject }.getOrNull()
        val error = runCatching { body?.get("error")?.jsonObject }.getOrNull()
        val rawCode = error?.get("code")?.jsonPrimitive?.content
        val code = when {
            status == 422 && rawCode == ApiException.FOLDER_NOT_FOUND -> ApiException.PARENT_NOT_FOUND
            rawCode != null -> rawCode
            status == 401 -> ApiException.UNAUTHORIZED
            status == 413 -> ApiException.TOO_LARGE
            status == 400 -> ApiException.INVALID_REQUEST
            status == 404 -> ApiException.NOT_FOUND
            status >= 500 -> "error"
            else -> "http_$status"
        }
        val message = error?.get("message")?.jsonPrimitive?.content ?: "HTTP $status"
        val keys = runCatching { error?.get("keys")?.jsonArray?.map { it.jsonPrimitive.content } }.getOrNull().orEmpty()
        val settings = body?.get("settings") as? JsonObject
        return ApiException(code, message, keys, settings)
    }

    private companion object {
        val JSON_TYPE = "application/json".toMediaType()
        val OCTET_STREAM = "application/octet-stream".toMediaType()
    }
}
