package app.penmoss.data

import app.penmoss.engine.sync.SyncStore

/**
 * The app's store over Room (A1735): it builds one part per concern, all on the same database and
 * each write one `db.withTransaction` as before. It is the sync engine's [SyncStore] ([sync]);
 * for anything else a caller names the part that holds it, `store.editor.note(id)` (T12 of
 * PEN-219: no forwarders).
 */
class NoteStore private constructor(
    db: PenmossDatabase,
    now: () -> Long,
    /** Where the lists show each note. */
    val placement: NotePlacement = NotePlacement(db),
    /** Folders and the folder-op queue. */
    val folders: FolderOps = FolderOps(db),
    /** The offline index's text and tags, the tag list, and links. */
    val index: NoteIndex = NoteIndex(db, now, folders),
    /** Synced settings, quick capture's destination and a git notebook's device map. */
    val settings: SettingsStore = SettingsStore(db),
    /** Trash, restores and notes deleted for good. */
    val trash: TrashOps = TrashOps(db, now, placement),
    /** The editor's content and edits, and the note lists. */
    val editor: EditorStore = EditorStore(db, now, settings),
    /** Wikilinks' new notes and daily and weekly notes. */
    val periodic: PeriodicNotes = PeriodicNotes(db, now, placement),
    /** Edits kept apart, and the conflict copies made of them. */
    val conflicts: ConflictCopies = ConflictCopies(db, now, placement),
    /** The Room side of sync, which the sync engine drives. */
    val sync: RoomSyncStore = RoomSyncStore(db, index, placement, folders, settings, trash),
) : SyncStore by sync {
    constructor(
        db: PenmossDatabase,
        now: () -> Long = System::currentTimeMillis,
    ) : this(db, now, NotePlacement(db))

    // The parts' own types, by the names callers already use.
    typealias EditorContent = EditorStore.EditorContent
    typealias Move = NotePlacement.Move
    typealias FolderMove = FolderOps.FolderMove
    typealias FolderDeleteSummary = FolderOps.FolderDeleteSummary
    typealias FolderDropReason = FolderOps.FolderDropReason
    typealias Restore = TrashOps.Restore
    typealias SettingsState = SettingsStore.SettingsState
    typealias SettingsRefusal = SettingsStore.SettingsRefusal
    typealias CopyTarget = ConflictCopies.CopyTarget
    typealias ConflictSet = ConflictCopies.ConflictSet
    typealias NoCopy = ConflictCopies.NoCopy
}
