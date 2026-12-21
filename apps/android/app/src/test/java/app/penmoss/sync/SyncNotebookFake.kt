package app.penmoss.sync

import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.BatchEntry
import app.penmoss.engine.api.BatchFiled
import app.penmoss.engine.api.BatchNoteReply
import app.penmoss.engine.api.BatchReply
import app.penmoss.engine.api.CaptureReply
import app.penmoss.engine.api.CaptureRequest
import app.penmoss.engine.api.CaptureSetting
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.DailyNoteRef
import app.penmoss.engine.api.FakeNotebookApi
import app.penmoss.engine.api.FiledNote
import app.penmoss.engine.api.FolderPatch
import app.penmoss.engine.api.FolderRef
import app.penmoss.engine.api.InFolder
import app.penmoss.engine.api.NotePlace
import app.penmoss.engine.api.RestoredNote
import app.penmoss.engine.api.SettingsChange
import app.penmoss.engine.api.SettingsReply
import app.penmoss.engine.api.SyncTree
import app.penmoss.engine.api.TrashedNote
import app.penmoss.engine.api.TreeFolder
import app.penmoss.engine.api.TreeNote
import app.penmoss.engine.api.stringOrNull
import app.penmoss.engine.settings.SettingKeys
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.IOException
import java.time.LocalDate
import java.time.temporal.WeekFields
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger

/**
 * Pure in-process stateful [app.penmoss.engine.api.NotebookApi] test double (PEN-413): drives
 * `SyncCoordinator`, `SyncEngine`, `NoteFiler`, `FolderSender`, `TrashSender` and `SettingsSender`
 * directly against Room without HTTP or `MockWebServer`.
 */
class SyncNotebookFake : FakeNotebookApi() {
    private data class StoredNote(
        val id: String,
        var title: String = "",
        var excerpt: String = "",
        var text: String = "",
        var headings: String = "",
        var tags: List<String> = emptyList(),
        var updatedAt: Long = 0L,
        var clock: Long = 0L,
        var seq: Long = 0L,
        var deleted: Boolean = false,
        var deletedAt: Long = 0L,
        var deletedFrom: String? = null,
        var restoredSeq: Long = -1L,
        var restoredBy: String = "",
        var folderId: String? = null,
        var position: String = "",
        var kind: String? = null,
        var period: String? = null,
        var epoch: String = "e1",
        val updates: MutableList<String> = mutableListOf(),
    )

    private data class StoredFolder(
        val id: String,
        var name: String,
        var parentId: String? = null,
        var position: String = "",
        var sortMode: String = "manual",
    )

    private val lock = Any()
    private val notes = LinkedHashMap<String, StoredNote>()
    private val folders = LinkedHashMap<String, StoredFolder>()
    private var nextClock = 0L
    private var nextSeq = 0L
    private var treeVersion = 1L

    /** Airplane mode: every operation fails with an [IOException]. */
    @Volatile
    var online: Boolean = true

    /** Simulates a 403 refusal on every operation (A1040). */
    @Volatile
    var forbidding: Boolean = false

    /** Runs before each operation with its name; returning true throws [IOException] before applying. */
    @Volatile
    var onBeforeCall: ((String) -> Boolean)? = null

    /** Runs after an operation applies with its name; returning true throws [IOException] to simulate a lost reply. */
    @Volatile
    var onAfterCall: ((String) -> Boolean)? = null

    val readOnly: MutableSet<String> = Collections.synchronizedSet(mutableSetOf())

    @Volatile
    var filesOnUpload: Boolean = false

    @Volatile
    var textMissing: Boolean = false

    val textAsks = CopyOnWriteArrayList<Pair<String, String?>>()
    val batchEntries = CopyOnWriteArrayList<Pair<String, Boolean>>()
    val uploadFolders = CopyOnWriteArrayList<Pair<String, String?>>()

    @Volatile
    var batchGate: CountDownLatch? = null
    val batches = AtomicInteger(0)

    val folderCalls = CopyOnWriteArrayList<String>()

    @Volatile
    var rootSortMode: String = "manual"

    @Volatile
    var folderCreateAppliedThenFails: Boolean = false

    @Volatile
    var foldersRouteMissing: Boolean = false

    val moves = CopyOnWriteArrayList<Pair<String, String?>>()
    val froms = CopyOnWriteArrayList<String?>()
    val places = CopyOnWriteArrayList<Pair<String?, String?>>()

    var dailyNoteId: (String?, String) -> String = { _, _ -> "daily" }
    val dailyCalls = CopyOnWriteArrayList<Pair<String?, String>>()
    val dailyBeforeContent = CopyOnWriteArrayList<String>()

    val trashCalls = CopyOnWriteArrayList<String>()
    val updatesWhenTrashed = ConcurrentHashMap<String, Int>()

    @Volatile
    var onTrashAnswered: ((String) -> Unit)? = null

    @Volatile
    var onRestoreAnswered: ((String) -> Unit)? = null

    @Volatile
    var failAfterApplying: Boolean = false

    @Volatile
    var untypedNotFound: Boolean = false

    val settings = ConcurrentHashMap<String, JsonElement>()
    val settingsChanges = CopyOnWriteArrayList<SettingsChange>()

    @Volatile
    var settingsDown: Boolean = false

    @Volatile
    var whileSettingsOut: (() -> Unit)? = null

    @Volatile
    var refuseSettings: ApiException? = null

    val captures = CopyOnWriteArrayList<CaptureRequest>()

    // --- Test state mutators ---

    fun write(id: String, title: String, body: String, tags: List<String> = emptyList(), headings: String = "") = synchronized(lock) {
        val note = notes.getOrPut(id) { StoredNote(id = id, position = nextNotePosition(null)) }
        note.title = title
        note.excerpt = body.take(80)
        note.text = body
        note.headings = headings
        note.tags = tags
        note.updates += "w${note.updates.size}"
        note.clock = ++nextClock
        note.seq = ++nextSeq
        note.updatedAt = note.clock * 1_000L
        treeVersion++
    }

    fun edit(id: String, update: String, title: String = "") = synchronized(lock) {
        val note = notes.getOrPut(id) { StoredNote(id = id, position = nextNotePosition(null)) }
        if (title.isNotEmpty()) note.title = title
        note.updates += update
        note.clock = ++nextClock
        note.seq = ++nextSeq
        note.updatedAt = note.clock * 1_000L
        treeVersion++
    }

    fun updates(id: String): List<String> = synchronized(lock) { notes[id]?.updates?.toList().orEmpty() }

    fun has(id: String): Boolean = synchronized(lock) { id in notes }

    fun inTree(id: String): Boolean = synchronized(lock) { notes[id]?.let { !it.deleted } == true }

    fun inTrash(id: String): Boolean = synchronized(lock) { notes[id]?.deleted == true }

    fun deletedFrom(id: String): String? = synchronized(lock) { notes[id]?.deletedFrom }

    fun folderOf(id: String): String? = synchronized(lock) { notes[id]?.folderId }

    fun forget(id: String) = synchronized(lock) {
        notes.remove(id)
        treeVersion++
    }

    fun folder(id: String, name: String = id, parentId: String? = null, position: String = "") = synchronized(lock) {
        val pos = position.ifEmpty { "f%04d".format(folders.size) }
        folders[id] = StoredFolder(id = id, name = name, parentId = parentId, position = pos)
        treeVersion++
    }

    fun renameFolderOnWeb(id: String, name: String) = synchronized(lock) {
        folders[id]?.name = name
        treeVersion++
    }

    fun moveFolderOnWeb(id: String, parentId: String?) = synchronized(lock) {
        folders[id]?.parentId = parentId
        treeVersion++
    }

    fun forgetFolder(id: String) = synchronized(lock) {
        folders.remove(id)
        treeVersion++
    }

    fun moveOnWeb(id: String, folderId: String?) = synchronized(lock) {
        val note = notes[id] ?: return@synchronized
        note.folderId = folderId
        note.position = nextNotePosition(folderId)
        treeVersion++
    }

    fun journal(id: String, kind: String, period: String) = synchronized(lock) {
        val note = notes[id] ?: return@synchronized
        note.kind = kind
        note.period = period
        note.clock = ++nextClock
        note.seq = ++nextSeq
        treeVersion++
    }

    fun trash(id: String) = synchronized(lock) {
        val note = notes[id] ?: return@synchronized
        if (!note.deleted) {
            note.deleted = true
            note.deletedFrom = note.folderId
            note.deletedAt = ++nextClock * 1_000L
            note.clock = nextClock
            note.seq = ++nextSeq
            treeVersion++
        }
    }

    fun restoreFromTrash(id: String) = synchronized(lock) {
        val note = notes[id] ?: return@synchronized
        if (note.deleted) {
            note.deleted = false
            note.folderId = note.deletedFrom?.takeIf { it in folders }
            note.clock = ++nextClock
            note.seq = ++nextSeq
            note.restoredSeq = note.seq
            note.restoredBy = "web"
            treeVersion++
        }
    }

    fun setOnWeb(key: String, value: Any?) {
        val element: JsonElement? = when (value) {
            null -> null
            is JsonElement -> value
            is Boolean -> JsonPrimitive(value)
            is Number -> JsonPrimitive(value)
            else -> JsonPrimitive(value.toString())
        }
        if (element == null || element is JsonNull) settings.remove(key) else settings[key] = element
        synchronized(lock) { treeVersion++ }
    }

    // --- NotebookApi implementation ---

    private fun before(op: String) {
        if (!online) throw IOException("airplane mode")
        if (forbidding) throw ApiException("forbidden", "Forbidden")
        if (onBeforeCall?.invoke(op) == true) throw IOException("connection lost")
    }

    private fun after(op: String) {
        if (onAfterCall?.invoke(op) == true) throw IOException("connection reset")
    }

    override suspend fun tree(since: String?): SyncTree {
        before("tree")
        val reply = synchronized(lock) {
            val hash = "v$treeVersion"
            if (since == hash) {
                SyncTree(hash = hash, unchanged = true)
            } else {
                val settingsObj = JsonObject(settings.toMap())
                val captureDest = settings[SettingKeys.CAPTURE].stringOrNull ?: CaptureRequest.DAILY
                val captureTz = settings[SettingKeys.TIME_ZONE].stringOrNull
                SyncTree(
                    hash = hash,
                    unchanged = false,
                    rootSortMode = rootSortMode,
                    folders = folders.values.map {
                        TreeFolder(it.id, it.name, it.parentId, it.position, it.sortMode)
                    },
                    notes = notes.values.filter { !it.deleted }.map {
                        TreeNote(it.id, it.folderId, it.position, it.kind, it.period)
                    },
                    capture = CaptureSetting(captureDest, captureTz),
                    settings = settingsObj,
                )
            }
        }
        after("tree")
        return reply
    }

    override suspend fun changes(since: Long): ChangesPage {
        before("changes")
        val reply = synchronized(lock) {
            val changed = notes.values.filter { it.clock > since }.sortedBy { it.clock }.map { note ->
                ChangedNote(
                    id = note.id,
                    clock = note.clock,
                    title = note.title,
                    excerpt = note.excerpt,
                    updatedAt = note.updatedAt,
                    deleted = note.deleted,
                    seq = note.seq,
                    kind = note.kind,
                    period = note.period,
                    tags = if (textMissing || note.deleted) emptyList() else note.tags,
                )
            }
            ChangesPage(clock = nextClock, hasMore = false, notes = changed)
        }
        after("changes")
        return reply
    }

    override suspend fun batch(notes: List<BatchEntry>): BatchReply {
        before("batch")
        batches.incrementAndGet()
        batchGate?.let { gate ->
            batchGate = null
            gate.await()
        }
        val reply = synchronized(lock) {
            BatchReply(
                notes.map { entry ->
                    batchEntries += entry.id to (entry.text == true)
                    if (entry.text == true) textAsks += entry.id to entry.textHash
                    val incoming = entry.update.orEmpty()
                    val existing = this.notes[entry.id]
                    val note = existing ?: StoredNote(id = entry.id, position = nextNotePosition(null)).also {
                        this.notes[entry.id] = it
                    }
                    if (incoming.isNotEmpty() && entry.id in readOnly) {
                        val sv = "sv-${note.updates.size}"
                        val sendUpdate = if (entry.stateVector == sv) "" else note.updates.lastOrNull().orEmpty()
                        return@map BatchNoteReply(
                            id = entry.id,
                            epoch = note.epoch,
                            update = sendUpdate,
                            stateVector = sv,
                            error = "Read-only",
                            applied = 0,
                        )
                    }
                    var filed: BatchFiled? = null
                    if (entry.folderId != null) {
                        val requested = entry.folderId.stringOrNull
                        uploadFolders += entry.id to requested
                        if (filesOnUpload && existing == null) {
                            val landed = nearestFolder(requested)
                            note.folderId = landed
                            note.position = nextNotePosition(landed)
                            treeVersion++
                            filed = BatchFiled(landed)
                        }
                    }
                    if (incoming.isNotEmpty()) {
                        note.updates.addAll(incoming)
                        note.clock = ++nextClock
                        note.seq = ++nextSeq
                        note.updatedAt = note.clock * 1_000L
                    }
                    val sv = "sv-${note.updates.size}"
                    val sendUpdate = if (entry.stateVector == sv) "" else note.updates.lastOrNull().orEmpty()
                    var outText: String? = null
                    var outHeadings: String? = null
                    var outHash: String? = null
                    if (entry.text == true && !textMissing) {
                        val hash = sha256Text(note.text, note.headings)
                        outHash = hash
                        if (entry.textHash != hash) {
                            outText = note.text
                            outHeadings = note.headings
                        }
                    }
                    BatchNoteReply(
                        id = entry.id,
                        epoch = note.epoch,
                        update = sendUpdate,
                        stateVector = sv,
                        applied = if (incoming.isNotEmpty()) incoming.size else null,
                        text = outText,
                        headings = outHeadings,
                        textHash = outHash,
                        filed = filed,
                    )
                },
            )
        }
        after("batch")
        return reply
    }

    override suspend fun moveNote(
        noteId: String,
        folderId: String?,
        from: InFolder?,
        place: NotePlace?,
    ): FiledNote {
        before("move")
        moves += noteId to folderId
        if (from != null) froms += (from.folderId ?: "")
        if (place != null) places += (place.before to place.after)
        val reply = synchronized(lock) {
            val note = notes[noteId] ?: throw ApiException(ApiException.NOTE_NOT_FOUND, ApiException.NO_SUCH_NOTE)
            if (note.deleted) throw ApiException("in_trash", "Note is in Trash")
            if (from != null && note.folderId != from.folderId && note.folderId != folderId) {
                throw ApiException("note_moved", "Note moved elsewhere")
            }
            val landed = nearestFolder(folderId)
            note.folderId = landed
            if (place != null) {
                reorderNoteInFolder(note, landed, place)
            } else {
                note.position = nextNotePosition(landed)
            }
            treeVersion++
            FiledNote(landed)
        }
        after("move")
        return reply
    }

    override suspend fun dailyNote(date: String?, period: String): DailyNoteRef {
        before("daily")
        val id = dailyNoteId(date, period)
        val reply = synchronized(lock) {
            val existing = notes[id]
            if (existing == null || existing.updates.isEmpty()) {
                dailyBeforeContent += "$period:$date"
            }
            dailyCalls += (date to period)
            val day = LocalDate.parse(date ?: "2026-10-21")
            val year = "%04d".format(day.year)
            val month = "%02d".format(day.monthValue)
            ensureFolder("Journal", "Journal", null)
            ensureFolder("Journal/$year", year, "Journal")
            val targetFolder = if (period == "weekly") {
                ensureFolder("Journal/$year/Weekly", "Weekly", "Journal/$year")
                "Journal/$year/Weekly"
            } else {
                ensureFolder("Journal/$year/$month", month, "Journal/$year")
                "Journal/$year/$month"
            }
            val periodLabel = if (period == "weekly") {
                val wf = WeekFields.ISO
                "%04d-W%02d".format(day.get(wf.weekBasedYear()), day.get(wf.weekOfWeekBasedYear()))
            } else {
                day.toString()
            }
            val note = existing ?: StoredNote(id = id, title = periodLabel).also { notes[id] = it }
            if (note.deleted) {
                note.deleted = false
                note.clock = ++nextClock
                note.seq = ++nextSeq
                note.restoredSeq = note.seq
            }
            note.folderId = targetFolder
            note.kind = period
            note.period = periodLabel
            note.clock = ++nextClock
            note.seq = ++nextSeq
            treeVersion++
            DailyNoteRef(id = id, created = existing == null)
        }
        after("daily")
        return reply
    }

    override suspend fun createFolder(id: String, name: String, parentId: String?): FolderRef {
        before("folder")
        if (foldersRouteMissing) throw ApiException(ApiException.NOT_FOUND, "Not found")
        folderCalls += "CREATE"
        val ref = synchronized(lock) {
            val landedParent = nearestFolder(parentId)
            val folder = folders.getOrPut(id) {
                StoredFolder(id = id, name = name, parentId = landedParent, position = "f%04d".format(folders.size))
            }
            treeVersion++
            FolderRef(folder.id, folder.name, folder.parentId, folder.sortMode)
        }
        if (folderCreateAppliedThenFails) {
            folderCreateAppliedThenFails = false
            throw ApiException("internal", "Failed after applying")
        }
        after("folder")
        return ref
    }

    override suspend fun patchFolder(id: String, patch: FolderPatch): FolderRef {
        before("folder")
        if (foldersRouteMissing) throw ApiException(ApiException.NOT_FOUND, "Not found")
        folderCalls += "PATCH $id"
        val ref = synchronized(lock) {
            val folder = folders[id] ?: throw ApiException(ApiException.FOLDER_NOT_FOUND, "Folder not found")
            if (patch.checkName && patch.name != null && folder.name != patch.fromName && folder.name != patch.name) {
                throw ApiException("folder_changed", "Folder renamed elsewhere")
            }
            if (patch.checkParent && patch.changeParent && folder.parentId != patch.fromParentId && folder.parentId != patch.parentId) {
                throw ApiException("folder_moved", "Folder moved elsewhere")
            }
            patch.name?.let { folder.name = it }
            if (patch.changeParent) {
                folder.parentId = nearestFolder(patch.parentId)
            }
            patch.sortMode?.let { folder.sortMode = it }
            treeVersion++
            FolderRef(folder.id, folder.name, folder.parentId, folder.sortMode)
        }
        after("folder")
        return ref
    }

    override suspend fun setRootSortMode(sortMode: String) {
        before("folder")
        if (foldersRouteMissing) throw ApiException(ApiException.NOT_FOUND, "Not found")
        folderCalls += "ROOT"
        synchronized(lock) {
            rootSortMode = sortMode
            treeVersion++
        }
        after("folder")
    }

    override suspend fun deleteFolder(id: String, trashNotes: List<String>): Boolean {
        before("folder")
        if (foldersRouteMissing) throw ApiException(ApiException.NOT_FOUND, "Not found")
        folderCalls += "DELETE $id"
        val removed = synchronized(lock) {
            val gone = folders.remove(id) != null
            if (gone) treeVersion++
            gone
        }
        after("folder")
        return removed
    }

    override suspend fun trashNote(noteId: String, knownSeq: Long): TrashedNote {
        before("trash")
        if (untypedNotFound) {
            untypedNotFound = false
            trashCalls += "trash:$noteId (untyped not_found)"
            throw ApiException(ApiException.NOT_FOUND, "Not found")
        }
        trashCalls += "trash:$noteId"
        val reply = synchronized(lock) {
            val note = notes[noteId] ?: throw ApiException(ApiException.NOTE_NOT_FOUND, ApiException.NO_SUCH_NOTE)
            if (note.restoredSeq >= 0 && note.restoredBy != "phone" && knownSeq <= note.restoredSeq) {
                throw ApiException("restored_since", "Restored on another device")
            }
            updatesWhenTrashed[noteId] = note.updates.size
            val beforeSeq = note.seq
            if (!note.deleted) {
                note.deleted = true
                note.deletedFrom = note.folderId
                note.clock = ++nextClock
                note.deletedAt = note.clock * 1_000L
                note.seq = ++nextSeq
                treeVersion++
            }
            TrashedNote(folderId = note.deletedFrom, deletedAt = note.deletedAt, seq = beforeSeq)
        }
        if (failAfterApplying) {
            failAfterApplying = false
            throw ApiException("internal", "Failed after applying")
        }
        onTrashAnswered?.invoke(noteId)
        after("trash")
        return reply
    }

    override suspend fun restoreNote(noteId: String): RestoredNote {
        before("restore")
        if (untypedNotFound) {
            untypedNotFound = false
            trashCalls += "restore:$noteId (untyped not_found)"
            throw ApiException(ApiException.NOT_FOUND, "Not found")
        }
        trashCalls += "restore:$noteId"
        val reply = synchronized(lock) {
            val note = notes[noteId] ?: throw ApiException(ApiException.NOTE_NOT_FOUND, ApiException.NO_SUCH_NOTE)
            val wasTrashed = note.deleted
            val beforeSeq = note.seq
            val folder = note.deletedFrom?.takeIf { it in folders }
            if (wasTrashed) {
                note.deleted = false
                note.folderId = folder
                note.clock = ++nextClock
                note.seq = ++nextSeq
                note.restoredSeq = note.seq
                note.restoredBy = "phone"
                treeVersion++
            }
            RestoredNote(folderId = folder, restored = wasTrashed, seq = beforeSeq)
        }
        onRestoreAnswered?.invoke(noteId)
        after("restore")
        return reply
    }

    override suspend fun putSettings(change: SettingsChange): SettingsReply {
        before("settings")
        settingsChanges += change
        if (settingsDown) throw ApiException("unavailable", "Settings unavailable")
        refuseSettings?.let { error ->
            refuseSettings = null
            throw error
        }
        val reply = synchronized(lock) {
            val conflicts = mutableListOf<String>()
            for ((key, baseValue) in change.base) {
                val current = settings[key] ?: JsonNull
                if (current != baseValue) conflicts += key
            }
            if (conflicts.isNotEmpty()) {
                throw ApiException(
                    code = "setting_changed",
                    message = "Setting changed elsewhere",
                    keys = conflicts,
                    settings = JsonObject(settings.toMap()),
                )
            }
            for ((key, value) in change.set) {
                if (value is JsonNull) settings.remove(key) else settings[key] = value
            }
            treeVersion++
            SettingsReply(settings = JsonObject(settings.toMap()), changed = true)
        }
        whileSettingsOut?.invoke()
        after("settings")
        return reply
    }

    override suspend fun capture(request: CaptureRequest): CaptureReply {
        before("capture")
        captures += request
        val reply = CaptureReply(
            id = request.id,
            noteId = "capture-${request.id}",
            destination = request.destination,
            changed = true,
        )
        after("capture")
        return reply
    }

    // --- Internal helpers ---

    private fun nearestFolder(id: String?): String? = id?.takeIf { it in folders }

    private fun sha256Text(text: String, headings: String = ""): String =
        java.security.MessageDigest.getInstance("SHA-256")
            .digest("$text\u0000$headings".toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    private fun ensureFolder(id: String, name: String, parentId: String?) {
        if (id !in folders) {
            folders[id] = StoredFolder(id = id, name = name, parentId = parentId, position = "f%04d".format(folders.size))
        }
    }

    private fun nextNotePosition(folderId: String?): String {
        val count = notes.values.count { !it.deleted && it.folderId == folderId }
        return "n%04d".format(count)
    }

    private fun reorderNoteInFolder(note: StoredNote, folderId: String?, place: NotePlace) {
        val siblings = notes.values
            .filter { !it.deleted && it.folderId == folderId && it.id != note.id }
            .sortedBy { it.position }
            .toMutableList()
        val index = when {
            place.before != null -> siblings.indexOfFirst { it.id == place.before }.takeIf { it >= 0 } ?: siblings.size
            place.after != null -> siblings.indexOfFirst { it.id == place.after }.takeIf { it >= 0 }?.plus(1) ?: siblings.size
            else -> siblings.size
        }
        siblings.add(index, note)
        siblings.forEachIndexed { idx, item -> item.position = "n%04d".format(idx) }
    }
}
