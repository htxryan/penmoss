package app.penmoss.engine.api

import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.IOException

/**
 * Offline test double for [NotebookApi] (PEN-413): every abstract operation throws
 * `IOException("offline")` unless overridden.
 */
open class FakeNotebookApi : NotebookApi {
    protected open fun offline(op: String): Nothing = throw IOException("offline: $op")

    override suspend fun changes(since: Long): ChangesPage = offline("changes")
    override suspend fun batch(notes: List<BatchEntry>): BatchReply = offline("batch")
    override suspend fun tree(since: String?): SyncTree = offline("tree")
    override suspend fun dailyNote(date: String?, period: String): DailyNoteRef = offline("dailyNote")
    override suspend fun tags(): List<TagCount> = offline("tags")
    override suspend fun renameTag(from: String, to: String, noteIds: List<String>): TagRenameReply = offline("renameTag")
    override suspend fun moveNote(noteId: String, folderId: String?, from: InFolder?, place: NotePlace?): FiledNote = offline("moveNote")
    override suspend fun createFolder(id: String, name: String, parentId: String?): FolderRef = offline("createFolder")
    override suspend fun patchFolder(id: String, patch: FolderPatch): FolderRef = offline("patchFolder")
    override suspend fun setRootSortMode(sortMode: String): Unit = offline("setRootSortMode")
    override suspend fun deleteFolder(id: String, trashNotes: List<String>): Boolean = offline("deleteFolder")
    override suspend fun trashNote(noteId: String, knownSeq: Long): TrashedNote = offline("trashNote")
    override suspend fun restoreNote(noteId: String): RestoredNote = offline("restoreNote")
    override suspend fun trash(): List<TrashListed> = offline("trash")
    override suspend fun folderTrash(): List<TrashedFolderListed> = offline("folderTrash")
    override suspend fun restoreFolder(id: String): RestoredFolder = offline("restoreFolder")
    override suspend fun agentActivity(): List<AgentActivityEntry> = offline("agentActivity")
    override suspend fun undoAgentActivity(id: Long): ActivityUndone = offline("undoAgentActivity")
    override suspend fun history(noteId: String): NoteHistory = offline("history")
    override suspend fun versionDetail(noteId: String, version: Long): VersionDetail = offline("versionDetail")
    override suspend fun backlinks(noteId: String, title: String): BacklinksReply = offline("backlinks")
    override suspend fun restoreVersion(noteId: String, version: Long): RestoredVersion = offline("restoreVersion")
    override suspend fun revertVersion(noteId: String, version: Long): RevertedVersion = offline("revertVersion")
    override suspend fun saveVersion(noteId: String): Unit = offline("saveVersion")
    override suspend fun putAttachment(sha256: String, file: File, noteId: String?, ext: String?): Unit = offline("putAttachment")
    override suspend fun attachmentSize(sha256: String): Long? = offline("attachmentSize")
    override suspend fun attachment(sha256: String): ByteArray = offline("attachment")
    override suspend fun capture(request: CaptureRequest): CaptureReply = offline("capture")
    override suspend fun sampleNotes(): String? = offline("sampleNotes")
    override suspend fun putSettings(change: SettingsChange): SettingsReply = offline("putSettings")
    override suspend fun purgeNote(noteId: String): Unit = offline("purgeNote")
    override suspend fun agentSessions(): AgentSessionList = offline("agentSessions")
    override suspend fun deviceSettings(): DeviceSettingsReply = offline("deviceSettings")
    override suspend fun changeDeviceSettings(set: JsonObject): DeviceSettingsReply = offline("changeDeviceSettings")
}
