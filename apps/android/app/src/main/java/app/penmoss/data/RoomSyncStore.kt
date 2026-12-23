package app.penmoss.data

import androidx.room.withTransaction
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.InFolder
import app.penmoss.engine.api.SyncTree
import app.penmoss.engine.sync.ExchangeResult
import app.penmoss.engine.sync.NoteContent
import app.penmoss.engine.sync.StoredUpdate
import app.penmoss.engine.sync.SyncStore

/**
 * The Room side of sync (T32, A280): every method is one transaction, so a reply's update and its
 * cursor are saved together or not at all. The tree's folders, settings and Trash go through
 * their own parts, inside the same transaction.
 */
class RoomSyncStore(
    private val db: PenmossDatabase,
    private val index: NoteIndex,
    private val placement: NotePlacement,
    private val folders: FolderOps,
    private val syncedSettings: SettingsStore,
    private val trash: TrashOps,
) : SyncStore {
    private val notes = db.notes()
    private val updates = db.updates()
    private val settings = db.settings()

    override suspend fun changesClock(): Long = settings.get(CHANGES_CLOCK)?.toLongOrNull() ?: 0

    override suspend fun treeHash(): String? =
        if (settings.get(TREE_PLUGIN_KINDS) == null) null else settings.get(TREE_HASH)

    override suspend fun saveTree(tree: SyncTree) = db.withTransaction {
        // A note reordered here keeps its optimistic key until the engine files the reorder
        // (T40 P4): captured before the tree's placements overwrite it (see below).
        val reordered = notes.waitingToFile()
            .filter { it.filePlaceBefore != null || it.filePlaceAfter != null }
            .associate { it.id to it.position }
        db.folders().clear()
        db.folders().insertAll(
            tree.folders.map {
                FolderEntity(
                    it.id,
                    it.name,
                    it.parentId,
                    it.position,
                    it.sortMode,
                    it.keyPrefix,
                    it.keyFloor,
                    it.keyInherit,
                )
            },
        )
        // Only what differs is written: a note made or moved anywhere brings the whole tree again,
        // and writing 50,000 notes' places for it held the database for seconds.
        val held = notes.placements().associateByTo(HashMap()) { it.id }
        for (placement in tree.notes) {
            val was = held.remove(placement.id)
            // Filed before it was ever indexed: listed (untitled) until `changes` names it.
            if (was == null) notes.insertIgnore(NoteEntity(placement.id))
            if (was == null || was.folderId != placement.folderId || was.position != placement.position) {
                notes.place(placement.id, placement.folderId, placement.position)
            }
            if (was?.noteKey != placement.key) notes.updateNoteKey(placement.id, placement.key)
            // A daily or weekly note's identity from the tree (T40 P5), a base's (PEN-27) or a
            // plugin item's (PEN-296): a tree lists every note, so the calendar's marks and every
            // item's kind are complete; older engines send none of them.
            val kind = noteKind(placement.kind)
            val told = kind == BASE_KIND || isPluginKind(kind) || kind != "note" && placement.period != null
            if (told && (was?.kind != kind || was?.period != placement.period)) {
                notes.updateKindPeriod(placement.id, kind, placement.period)
            }
        }
        // Notes the tree does not have are in no folder.
        for (left in held.values) {
            if (left.folderId != null || left.position != "") notes.place(left.id, null, "")
        }
        // Notes moved or made on this phone and not filed yet show where they are going (T38),
        // or at the top level on this phone only while that folder has gone: the engine files
        // them in a safe place, never the default notebook's top level for another's (A757). A move
        // whose note the tree shows somewhere else than where it was moved from was overtaken
        // by a move made elsewhere: it is dropped and the tree's place stands (A359). A note
        // reordered here keeps its optimistic key until the engine files the reorder (T40 P4):
        // the tree still shows where it was.
        val folderIds = tree.folders.mapTo(HashSet()) { it.id }
        val placed = tree.notes.associate { it.id to it.folderId }
        for (waiting in notes.waitingToFile()) {
            if (waiting.checkFrom && waiting.id in placed && placed[waiting.id] != waiting.movedFrom) {
                notes.filed(waiting.id, waiting.fileIn)
                continue
            }
            val kept = reordered[waiting.id]
            if (kept != null && waiting.fileIn?.takeIf { it in folderIds } == waiting.fileIn) {
                notes.place(waiting.id, waiting.fileIn?.takeIf { it in folderIds }, kept)
            } else {
                placement.placeAtEnd(waiting.id, waiting.fileIn?.takeIf { it in folderIds })
            }
        }
        // Folder changes made here and not sent yet show on top of the tree (T40 P4, A443):
        // creates reappear, renames, moves, sorts and reorders apply again, and changes for
        // folders the tree no longer has are dropped with a notice (deleted elsewhere).
        // The top level's sort, which lives in settings rather than the folders table, is
        // re-applied after the tree's own (T40 P4, NT6).
        settings.put(SettingEntity(FolderOps.ROOT_SORT_MODE, tree.rootSortMode))
        folders.reapplyFolderOps(folderIds)
        // The settings the phone shows and changes, where captures go and a git notebook's device
        // map (A410, A411, A336, A1014): [SettingsStore.saveTreeSettings].
        syncedSettings.saveTreeSettings(tree)
        settings.put(SettingEntity(TREE_HASH, tree.hash))
        settings.put(SettingEntity(TREE_PLUGIN_KINDS, "1"))
    }

    override suspend fun saveChanges(page: ChangesPage) = db.withTransaction {
        // Asked for the whole page at once: a first sync asks this of every note there is, and one
        // note at a time these questions took longer than what is written.
        val heldRows = HashMap<String, HeldNoteRow>()
        val pendingHere = HashSet<String>()
        for (ids in page.notes.map { it.id }.chunked(MAX_IDS)) {
            notes.held(ids).associateByTo(heldRows) { it.id }
            pendingHere += updates.pendingAmong(ids)
        }
        for (changed in page.notes) {
            if (changed.purged) {
                // Deleted for good everywhere (T21): drop what the engine had, but never this
                // device's unsent edits, pending or kept apart as conflicts, nor the note they need.
                // What the engine had stays with them as the base of their conflict copy, pending
                // edits are kept apart at once (they can never upload), and the note leaves every
                // list (A306, A310).
                trash.dropPurged(changed.id)
                continue
            }
            val before = heldRows[changed.id]
            if (before == null) notes.insertIgnore(NoteEntity(changed.id))
            val untouched = before?.untouched ?: true
            // Nothing below changes its pending edits.
            val pending = changed.id in pendingHere
            // A row from an engine older than T40 P5 carries no kind: what Room holds stands, as
            // the tree's rule is (review N2). Identity never changes, so a row with one is right.
            val held = if (changed.kind == null) before else null
            val kind = if (held != null) held.kind else noteKind(changed.kind)
            val period = if (held != null) held.period else changed.period?.takeIf { kind != "note" }
            // The title this phone gave it stands while it has edits the engine lacks, as its tags
            // do (PEN-177): the open note's poll asks for changes before it sends the note's edits,
            // so a title typed straight after New Note met the page's older, empty one, and the
            // lists showed the note as Untitled until the next pass. The engine's comes once they
            // are sent.
            val ownTitle = if (pending) before?.title else null
            val landed = notes.updateMetadata(
                changed.id, ownTitle ?: changed.title, changed.excerpt, changed.updatedAt, changed.clock,
                changed.deleted, changed.seq, kind, period, changed.key,
            ) > 0
            // Its tags (T40 P6): only from the row that landed, never an older one, and never over
            // the page's own while this phone has edits the engine lacks (review S5).
            // Its property values (B5), on the same terms: a base shows the engine's once the
            // phone's own edits are in it.
            if (!pending && landed) {
                if (!untouched || changed.tags.isNotEmpty()) index.saveTags(changed.id, changed.tags, held = !untouched)
                if (!untouched || changed.properties.isNotEmpty()) index.saveProperties(changed.id, changed.properties, held = !untouched)
            }
            if (before?.asked == true) trash.settleTrashChange(changed.id, changed.deleted, changed.seq)
            // Which notes it links to (T40 P7, A473). A note with edits not sent yet keeps what the
            // page reported of it: the index has not seen those edits.
            if (!pending) index.replaceLinks(changed.id, changed.links, changed.unresolved, held = !untouched)
            // Moved to Trash elsewhere: a move made here is dropped, never applied on a restore (T38).
            // The query itself asks whether it is in Trash now.
            if (before?.asked == true) notes.dropMoveIfDeleted(changed.id)
        }
        // Two catch-ups may finish out of order (a pass and the open note's poll): never go back.
        if (page.clock > changesClock()) settings.put(SettingEntity(CHANGES_CLOCK, page.clock.toString()))
    }

    override suspend fun dueContent(limit: Int, prefetch: Boolean, skip: Set<String>): List<NoteContent> =
        contents(dueIds(limit, prefetch, skip))

    override suspend fun dueIds(limit: Int, prefetch: Boolean, skip: Set<String>): List<String> {
        val ids = LinkedHashSet<String>()
        val room = limit + skip.size
        // Ids only (PEN-299): a first sync asks for up to 2,000 rows a batch, 40 batches a pass,
        // and decoding whole rows to keep their ids took seconds.
        updates.notesWithPending(room).forEach { ids += it }
        if (ids.size < room) ids += notes.staleIds(room)
        if (prefetch && ids.size < room) ids += notes.missingIds(room)
        return ids.asSequence().filter { it !in skip }.take(limit).toList()
    }

    override suspend fun content(noteId: String): NoteContent = contents(listOf(noteId)).single()

    /** Three questions for them all, not three a note: a first sync reads every note through here. */
    override suspend fun contents(noteIds: List<String>): List<NoteContent> = db.withTransaction {
        val held = notes.notes(noteIds).associateBy { it.id }
        val synced = updates.ids(noteIds, UpdateEntity.SYNCED).groupBy({ it.noteId }, { it.id })
        val pending = updates.updates(noteIds, UpdateEntity.PENDING).groupBy { it.noteId }
        noteIds.map { contentOf(it, held[it], synced[it].orEmpty(), pending[it].orEmpty()) }
    }

    private fun contentOf(noteId: String, note: NoteEntity?, synced: List<Long>, pending: List<UpdateEntity>) = NoteContent(
        noteId = noteId,
        cursor = note?.cursor,
        epoch = note?.epoch,
        syncedIds = synced,
        pending = pending.map { StoredUpdate(it.id, it.update, it.epoch) },
        clock = note?.clock ?: 0,
        contentClock = note?.contentClock ?: -1,
        textHash = note?.textHash,
        // Made here, never uploaded nor filed (T43, fix c): its first upload names its folder.
        fileOnUpload = note?.takeIf { it.toFile && !it.checkFrom && it.fileKind == null && it.epoch == null && !it.deleted }
            ?.let { InFolder(it.fileIn) },
    )

    override suspend fun saveExchange(result: ExchangeResult) = saveExchanges(listOf(result))

    override suspend fun saveExchanges(results: List<ExchangeResult>) = db.withTransaction {
        val ids = results.map { it.noteId }
        val held = notes.notes(ids).associateBy { it.id }
        val withRows = updates.notesWithRows(ids).toHashSet()
        for (result in results) save(result, held[result.noteId], result.noteId in withRows)
    }

    /**
     * [row] is the note's row as it was before the reply (only `updates` changes until it is written
     * below): its epoch is the copy this phone held, the one its edits were made on. [hasRows] says
     * whether the phone held any update of it; most notes of a first sync have none.
     */
    private suspend fun save(result: ExchangeResult, row: NoteEntity?, hasRows: Boolean) {
        val id = result.noteId
        // The engine has no such note (a link to one deleted for good, or mistyped): a row for it
        // would stand on Home as an undated “Untitled”.
        if (row == null && result.nothingThere) return
        if (row == null) notes.insertIgnore(NoteEntity(id))
        val note = row ?: NoteEntity(id)
        val held = note.epoch
        if (result.replaceAllSynced && hasRows) {
            val replaced = result.kind == ExchangeResult.Kind.RESET || result.kind == ExchangeResult.Kind.GONE
            // A restore or a deletion replaced the copy this phone's edits were made on: what the
            // engine had of it stays as their base, so they can become a conflict copy (A306). Kept
            // even with no edits yet: an open editor may still send its last ones. The next sync
            // pass drops a base no edit needs.
            if (replaced) updates.keepAsBase(id, held) else updates.deleteSynced(id)
        }
        if (result.confirmPending.isNotEmpty()) updates.delete(result.confirmPending)
        if (result.conflictPending.isNotEmpty()) updates.markConflict(result.conflictPending, held)
        result.append?.let { updates.insert(UpdateEntity(noteId = id, state = UpdateEntity.SYNCED, update = it)) }
        // After a restore, edits made on the old copy since the request went out are kept apart too.
        if (hasRows) result.epoch?.let { updates.markStale(id, it) }
        notes.updateContentState(
            id,
            cursor = when {
                result.cursor != null -> result.cursor
                result.clearCursor -> null
                else -> note.cursor
            },
            epoch = if (result.epoch != null || result.gone) result.epoch else note.epoch,
            contentClock = result.contentClock ?: note.contentClock,
            gone = note.gone || result.gone,
        )
        // A copy withheld from the push (A886): what this reply kept apart joins it, never a
        // conflict copy of its own.
        if (hasRows && updates.count(id, UpdateEntity.WITHHELD) > 0) updates.withholdRest(id)
        // Filed by its first upload (T43, fix c), as the filer marks a move filed: a move made
        // meanwhile (another fileIn) is still to file, from where this one put it.
        val filed = result.filed
        if (filed != null) {
            notes.filed(id, filed.asked)
            notes.nowIn(id, filed.landed)
        }
    }

    private companion object {
        /** Ids in one question: under the 999 values older phones' SQLite takes. */
        const val MAX_IDS = 500
        const val CHANGES_CLOCK = "changesClock"
        const val TREE_HASH = "treeHash"
        /** Set once a build whose [saveTree] keeps plugin item kinds has saved the tree. */
        const val TREE_PLUGIN_KINDS = "treePluginKinds"
    }
}

/**
 * A `/sync` row's kind, as Room holds it: daily, weekly, base or a plugin's kind
 * (`app.penmoss.pages/page`, PEN-296), else `note` (T40 P5, PEN-27).
 */
internal fun noteKind(kind: String?): String =
    if (kind == "daily" || kind == "weekly" || kind == BASE_KIND || isPluginKind(kind)) kind!! else "note"

/** Whether [kind] is a plugin's, `<plugin id>/<kind id>`, as `packages/model/src/plugin-kind.ts` reads it. */
fun isPluginKind(kind: String?): Boolean =
    kind != null && kind.length <= 120 && PLUGIN_KIND.matches(kind)

private val PLUGIN_KIND = Regex("^[a-z0-9]+(?:[.-][a-z0-9]+)*/[a-z0-9]+(?:-[a-z0-9]+)*$")

/** A base's kind (PEN-27): its own row and icon, and no part of the note lists. */
const val BASE_KIND = "base"
