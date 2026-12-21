package app.penmoss.engine.api

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.IOException

/**
 * What the app asks of a git notebook (A874, A1753): `GitNotebookApi` calls the engine page's
 * notebook by each method's name, in the shapes the Penmoss server used (T59: the server and its
 * sign-in are gone). The route a method names is where its shape came from, and what the tests'
 * scripted `HttpPenmossApi` answers; nothing on the phone speaks HTTP to the notebook.
 */
interface PenmossApi {
    suspend fun changes(since: Long): ChangesPage

    suspend fun batch(notes: List<BatchEntry>): BatchReply

    suspend fun tree(since: String?): SyncTree

    /**
     * Files a daily or weekly note in the Journal (`POST /api/daily`, T40 P5): `{ date?, period }`,
     * where `date` is an explicit day (a calendar tap) or null for today in the user's time
     * zone setting, and `period` is `daily` or `weekly`. The server files it under
     * `Journal/<year>/<month>` (or `/Weekly`) and creates or merges it with A144 semantics:
     * one note, one copy of the template; a daily note in Trash is restored.
     */
    suspend fun dailyNote(date: String?, period: String): DailyNoteRef

    /**
     * Every tag in the workspace with how many notes carry it (`GET /api/tags`, T18), from the
     * server's index: the suggestions the tag sheet offers (T38). Tags themselves live in each
     * note's document, which only the editor page reads.
     */
    suspend fun tags(): List<TagCount>

    /**
     * The properties the notebook's notes use, each with its usual type and how many notes have it
     * (PEN-208): Add Property…'s suggestions. A git notebook's page answers; none elsewhere.
     */
    suspend fun propertyNames(): List<PropertyName> = emptyList()

    /**
     * Renames a tag, or merges it into another, in every note that has it (`POST /api/tags/rename`,
     * T24; T40 P6, TG3): the server rewrites each note through its own document, in the background,
     * and the phone gets the changes by sync like any other edit. [noteIds]: the notes this phone
     * holds with the tag, so the rename covers them whatever the server's index says. Refused with
     * the server's message (400 an invalid tag or one moved inside itself, 422 too many notes,
     * 429 too many renames running).
     */
    suspend fun renameTag(from: String, to: String, noteIds: List<String>): TagRenameReply

    /**
     * Duplicate (PEN-217): a copy of the note just after it in its folder, titled "<title> (copy)",
     * with its tags, as the Mac's Duplicate (`POST /api/notes/:id/duplicate`, the engine page's).
     */
    suspend fun duplicateNote(noteId: String): DuplicatedNote = throw UnsupportedOperationException("duplicateNote")

    /** The notebook's templates (PEN-363), with their properties for folder templates. */
    suspend fun templates(): TemplateList = throw UnsupportedOperationException("templates")

    /** A template's title, markdown, tags and properties, for the note page to fill in (PEN-363). */
    suspend fun templateContent(templateId: String): TemplateContent =
        throw UnsupportedOperationException("templateContent")

    /**
     * Merge into Note… (PEN-373): [noteId]'s text at the end (or [start]) of [intoId]'s, its tags
     * and properties added, links to it pointed at [intoId], and it to Trash, as the Mac's.
     */
    suspend fun mergeNotes(noteId: String, intoId: String, start: Boolean = false): MergedNote =
        throw UnsupportedOperationException("mergeNotes")

    /** Open Random Note (PEN-373): any note but [except], or one in [folderId] or with [tag]. */
    suspend fun randomNote(except: String? = null, folderId: String? = null, tag: String? = null): RandomNote =
        throw UnsupportedOperationException("randomNote")

    /**
     * New Base (PEN-27): a base with one Table in [folderId] (null: the top level), filtered to
     * that folder's notes, as the Mac's New Base makes it; or, with [choice], the base Guided New
     * Base's steps chose, named [title] (PEN-274). Its id.
     */
    suspend fun createBase(folderId: String?, title: String? = null, choice: NewBaseChoice? = null): CreatedBase =
        throw UnsupportedOperationException("createBase")

    /**
     * New <Kind>… (PEN-296): an item of a plugin's [kind] (`app.penmoss.pages/page`), rendered
     * with [ext], from its first start, in [folderId] (null: the top level). Its id.
     */
    suspend fun createItem(
        folderId: String?,
        kind: String,
        ext: String,
        title: String? = null,
        /** What it should be (New Page…'s Describe It, A1874): a thread on it, sent to [target]. */
        describe: String? = null,
        target: app.penmoss.engine.bridge.CommentTarget? = null,
    ): CreatedBase =
        throw UnsupportedOperationException("createItem")

    /**
     * The notebook's plugins (PEN-296): the shipped ones and its `.penmoss/plugins` folders, with
     * this phone's [states] (the JSON it keeps for this notebook), in the web's words.
     */
    suspend fun plugins(states: String): PluginsSummary = throw UnsupportedOperationException("plugins")

    /**
     * A notebook plugin's files for its frames (PEN-296 T4): each path inside its folder and its
     * bytes as base64, as the engine page read them at the synced head. Kotlin passes them to the
     * plugin page unread.
     */
    suspend fun pluginBundle(folder: String): kotlinx.serialization.json.JsonArray =
        throw UnsupportedOperationException("pluginBundle")

    /**
     * Same Plugins in Every Notebook (PEN-338): the notebook's `.penmoss/plugins` folders as read
     * at its head (each `folder`, `manifest` and `origin`); which of another notebook's [sources]
     * this one lacks or holds otherwise; and a folder's [files] (as [pluginBundle] gives them) put
     * in this notebook, pushed at once.
     */
    suspend fun pluginSources(): kotlinx.serialization.json.JsonArray = throw UnsupportedOperationException("pluginSources")

    suspend fun pluginFoldersToCopy(sources: kotlinx.serialization.json.JsonArray): List<String> =
        throw UnsupportedOperationException("pluginFoldersToCopy")

    suspend fun putPluginFolder(folder: String, files: kotlinx.serialization.json.JsonArray): Unit =
        throw UnsupportedOperationException("putPluginFolder")

    /** Renames a plugin's item (PEN-296). */
    suspend fun renameItem(id: String, title: String): Unit = throw UnsupportedOperationException("renameItem")

    /** Sets, clears, or reassigns a note's sequential key. */
    suspend fun setNoteKey(id: String, key: String? = null, reassign: Boolean = false): SetNoteKeyReply =
        throw UnsupportedOperationException("setNoteKey")

    /** Configures or turns off a folder's auto-incrementing sequential key counter. */
    suspend fun setFolderKeys(
        folderId: String,
        prefix: String?,
        floor: Int? = null,
        inherit: Boolean? = null,
    ): SetFolderKeysReply = throw UnsupportedOperationException("setFolderKeys")

    /** Dry-run preview or opt-in migration of legacy `<PREFIX>-<n>: <title>` notes in a folder subtree. */
    suspend fun migrateFolderKeys(
        folderId: String,
        prefix: String? = null,
        apply: Boolean = false,
    ): MigrateFolderKeysReply = throw UnsupportedOperationException("migrateFolderKeys")

    /** Remove… (PEN-296): a plugin's [folder] out of the notebook, pushed at once. */
    suspend fun removePlugin(folder: String): Unit = throw UnsupportedOperationException("removePlugin")

    /**
     * Install from GitHub (PEN-296 T9): what [archive] (a release's zip, [kind] `zip`, or a
     * branch's tarball, `tar.gz`) adds and asks, read by the web's own code. [origin] is the
     * `penmoss-origin.json` it gets; [states] this phone's plugin states.
     */
    suspend fun pluginPreview(archive: ByteArray, kind: String, origin: String, states: String): PluginPreview =
        throw UnsupportedOperationException("pluginPreview")

    /**
     * Puts [archive]'s plugin in the notebook's `.penmoss/plugins`, pushed at once (PEN-296 T9):
     * the one [staged] names, as its preview kept it, else [archive] sent again.
     */
    suspend fun installPlugin(archive: ByteArray, kind: String, origin: String, states: String, staged: String? = null): PluginInstalled =
        throw UnsupportedOperationException("installPlugin")

    /**
     * Guided New Base's steps for [source] (PEN-274): the notebook's folders and tags, and the
     * source's notes, properties, lanes, picture and name, worked out by the engine page as the
     * Mac's dialog does; with [choice], the Name step's summary words too.
     */
    suspend fun guideNewBase(source: NewBaseSource, choice: NewBaseChoice? = null): NewBaseGuide = throw UnsupportedOperationException("guideNewBase")

    /**
     * The types the notebook gives its properties (PEN-267, B6), each Select's and Multi-select's
     * options with how many notes hold each: Edit Options… reads it.
     */
    suspend fun propertySchema(): List<SchemaProperty> = emptyList()

    /** The Properties screen's rows (PEN-377): every property, its type, notes and options. */
    suspend fun listProperties(): List<PropertyRow> = emptyList()

    /** The notes that have property [name] (PEN-377), by title. */
    suspend fun propertyNotes(name: String): List<PropertyNote> = emptyList()

    /** Rename… (PEN-377): in every note that has it (Trash too) and every base that names it. */
    suspend fun renameProperty(from: String, to: String): PropertyRenamed =
        throw UnsupportedOperationException("renameProperty")

    /** Delete… (PEN-377): from every note that has it, Trash too. */
    suspend fun deleteProperty(name: String): PropertyDeleted = throw UnsupportedOperationException("deleteProperty")

    /** Undo of a rename or delete (B3), while the notebook's page is open. */
    suspend fun undoPropertyChange(undo: String): PropertyUndone = throw UnsupportedOperationException("undoPropertyChange")

    /**
     * A base's view (PEN-268, `/bases/:id/rows`): its rows, groups and summaries as the engine
     * page's query engine works them out, [limit] rows from [offset]. [view] is its name or id
     * (the first view when null); [thisId] the note the base is seen beside.
     */
    /**
     * One of a page's calls for the notebook's data (PEN-297 T7: `bases.query`, `notes.search`,
     * `notes.read`, `tags.list`), [params] and the answer as JSON, unread here.
     */
    suspend fun pageData(method: String, params: String): String =
        throw UnsupportedOperationException("Pages' data needs a git notebook's engine page")

    suspend fun queryBase(baseId: String, view: String? = null, offset: Int = 0, limit: Int? = null, thisId: String? = null): BaseQueryReply =
        throw UnsupportedOperationException("Bases need a git notebook's engine page")

    /**
     * A base's screen for one [view] (PEN-271): its definition, properties, filter trees, rows,
     * a Board's lanes and Cards' pictures, worked out by the engine page as the Mac's page does.
     */
    suspend fun baseScreen(baseId: String, view: String? = null, offset: Int = 0, limit: Int? = null): BaseScreenReply =
        throw UnsupportedOperationException("Bases need a git notebook's engine page")

    /**
     * A base in a note (PEN-375): `![[Name.base#View]]` ([target], [view]) or a ```base block
     * ([yaml]) in the note [thisId], as core's `BaseEmbed`, passed to the editor page as it is.
     * [layouts]: each plugin layout type that is on here, with its options, so a view of one comes
     * with its rows for the plugin's page (PEN-375 B6).
     */
    suspend fun baseEmbed(
        target: String?,
        yaml: String?,
        view: String?,
        thisId: String,
        layouts: Map<String, List<JsonObject>> = emptyMap(),
    ): JsonObject =
        throw UnsupportedOperationException("Bases need a git notebook's engine page")

    /**
     * A plugin's layout of base [baseId]'s view [view] (PEN-376): core's `LayoutState`, the
     * view's rows with the properties the layout's [options] name, passed to its frame as it is.
     */
    suspend fun baseLayout(baseId: String, view: String, options: List<JsonObject>): JsonObject =
        throw UnsupportedOperationException("Bases need a git notebook's engine page")

    /** One change to a base ([BaseChanges]); the id of the view it made or changed. */
    suspend fun changeBase(baseId: String, change: JsonObject): BaseChanged = throw UnsupportedOperationException("changeBase")

    /** A base's comment threads (PEN-311 item 11), as the editor page lists a note's: `open` and `threads`. */
    suspend fun baseThreads(baseId: String): JsonObject = throw UnsupportedOperationException("baseThreads")

    /** A change to a base's threads (a comment change, as the MCP tools make), answered with its threads. */
    suspend fun changeBaseComments(baseId: String, change: JsonObject): JsonObject =
        throw UnsupportedOperationException("changeBaseComments")

    /** Add Formula…'s check as you type. */
    suspend fun checkBaseFormula(baseId: String, view: String?, name: String, expression: String): BaseFormulaCheck =
        throw UnsupportedOperationException("checkBaseFormula")

    /** A view's rows as a Markdown table (`markdown`) or CSV (`csv`). */
    suspend fun exportBase(baseId: String, view: String?, format: String): BaseExport = throw UnsupportedOperationException("exportBase")

    /** New Note in a view, or in a Board's lane ([lane]: its key). */
    suspend fun newNoteInBase(baseId: String, view: String?, lane: JsonElement? = null): BaseNoteMade =
        throw UnsupportedOperationException("newNoteInBase")

    /** A Board's card moved to the lane whose key is [lane]. */
    suspend fun moveBaseCard(baseId: String, view: String?, noteId: String, lane: JsonElement): Unit = throw UnsupportedOperationException("moveBaseCard")

    /** A base row's cell set ([value] null clears it). */
    suspend fun setBaseCell(noteId: String, name: String, value: JsonElement): Unit = throw UnsupportedOperationException("setBaseCell")

    /**
     * Gives property [name] a type for every note, or none ([type] null). For a Select or
     * Multi-select, [options] (in order) replace its options: one left out is cleared from its
     * notes, one in [renames] (old → new) renamed in them, as the Mac's Edit Options… does; without
     * [options] it keeps its own and gains the values its notes hold.
     */
    suspend fun setPropertySchema(
        name: String,
        type: String?,
        options: List<PropertyOption>? = null,
        renames: Map<String, String> = emptyMap(),
    ): PropertySchemaSet = throw UnsupportedOperationException("setPropertySchema")

    /** Makes each of [values] an option of [name]'s Select or Multi-select (a value set in the sheet). */
    suspend fun addPropertyOptions(name: String, values: List<String>) = Unit

    /**
     * Move to Notebook… and Copy to Notebook… (PEN-217), in three steps on two notebooks' engine
     * pages: what crosses from this notebook (`POST /api/transfer/bundle`: the notes, folders with
     * everything in them, and the files they show), passed as it is to the other's [transferTake].
     */
    suspend fun transferBundle(notes: List<String>, folders: List<String>): JsonObject = throw UnsupportedOperationException("transferBundle")

    /** Takes a bundle in, into [folderId] (null: the top level), as new notes and folders; [tags] false leaves the notes' tags behind. */
    suspend fun transferTake(bundle: JsonObject, folderId: String?, tags: Boolean): TakenBundle = throw UnsupportedOperationException("transferTake")

    /** After a move: the originals to Trash, each note, then each folder. */
    suspend fun transferRemove(notes: List<String>, folders: List<String>): RemovedItems = throw UnsupportedOperationException("transferRemove")

    /**
     * Files a note in a folder (null: the top level): a note made on the phone (a link's
     * new note, a conflict copy) joins the workspace's tree once it is uploaded (A303). With
     * [from], only if the note is still in that folder (or already in [folderId]): one moved
     * since is refused, 409 `note_moved` (A359). With [place] (T40 P4, NT7), the note also
     * takes its manual order from the server's live document; a missing anchor means the end.
     * A note in Trash is refused, 409 `in_trash`. A folder gone since (A757): the notes server
     * files it in the nearest folder above it and answers that folder ([FiledNote.folderId]); a
     * note already filed with no safe place is 422 `folder_not_found` and stays put.
     */
    suspend fun moveNote(
        noteId: String,
        folderId: String?,
        from: InFolder? = null,
        place: NotePlace? = null,
    ): FiledNote

    /**
     * Makes a folder (`POST /api/folders`, T40 P4, NT2): [id] is this phone's ULID, so a retry
     * answers the folder it made. A parent gone since is 422 `folder_not_found`, and the phone
     * drops it.
     */
    suspend fun createFolder(id: String, name: String, parentId: String?): FolderRef

    /**
     * Renames, moves, sorts and reorders a folder (`PATCH /api/folders/:id`, T40 P4, NT3–NT7).
     * A change overtaken elsewhere is refused (409 `folder_changed` or `folder_moved`), and a
     * move into the folder itself or a subfolder is 422 `folder_cycle`. A move into a parent
     * gone since is 422 `folder_not_found`: the folder stays.
     */
    suspend fun patchFolder(id: String, patch: FolderPatch): FolderRef

    /** The top level's sort mode (`PATCH /api/folders/root`, T40 P4, NT6). */
    suspend fun setRootSortMode(sortMode: String)

    /**
     * AI Descriptions (PEN-161): a folder's setting, or the notebook's when [folderId] is null
     * (`GET /api/ai/folders/:id`, `GET /api/ai/notebook`): `inherit`, `on` or `off`.
     */
    suspend fun aiSetting(folderId: String?): String = throw UnsupportedOperationException("aiSetting")

    /** Sets a folder's AI Descriptions, or the notebook's when [folderId] is null; the value now. */
    suspend fun setAiSetting(folderId: String?, value: String): String = throw UnsupportedOperationException("setAiSetting")

    /** Whether this phone can describe, and what the note's setting comes to and from where. */
    suspend fun aiNote(noteId: String): AiNoteStatus = throw UnsupportedOperationException("aiNote")

    /** Describe Now (`POST /api/ai/notes/:id/describe`): what came of it, in plain words. */
    suspend fun describeNow(noteId: String): AiNowAnswer = throw UnsupportedOperationException("describeNow")

    /** Describe Notes Now, in a folder (null: the whole notebook): how many notes go. */
    suspend fun describeAll(folderId: String?): Int = throw UnsupportedOperationException("describeAll")

    /**
     * What a tag means (PEN-68, A1677; `PUT /api/tags/description`): written into the notebook's
     * WorkspaceDoc by its engine page; blank text clears it. The description as kept, or null.
     */
    suspend fun setTagDescription(tag: String, description: String): String? = throw UnsupportedOperationException("setTagDescription")

    /**
     * Delete… and Merge Into… on the Tags screen (PEN-216; `POST /api/tags/change`): each change
     * (a [TagChange.to] of null deletes) in every note that has the tag, the descriptions moved as
     * the Mac's, with an undo id for [undoTagChange] while the notebook's page stays open.
     */
    suspend fun changeTags(changes: List<TagChange>): TagChangeReply = throw UnsupportedOperationException("changeTags")

    /**
     * Add Tag… and Remove Tag… on notes or a folder's notes (PEN-311 item 1): [tag] added to each
     * of [ids] without it, or removed from each with it, where it is written too. The notes changed.
     */
    suspend fun tagNotes(ids: List<String>, tag: String, add: Boolean): List<String> = throw UnsupportedOperationException("tagNotes")

    /** Lists tasks (checklist items and checkbox line symbols) across notes in this notebook (PEN-214). */
    suspend fun listTasks(status: String = "open", query: String? = null, limit: Int? = null): TaskListReply =
        throw UnsupportedOperationException("listTasks")

    /** Toggles one task in place in [noteId] without rewriting the rest of the note (PEN-214). */
    suspend fun toggleTask(noteId: String, index: Int, checked: Boolean? = null, expectedText: String? = null): ToggleTaskReply =
        throw UnsupportedOperationException("toggleTask")

    /** The Undo of a [changeTags] (`POST /api/tags/undo`): the notes and descriptions put back. */
    suspend fun undoTagChange(undo: String): TagChangeReply = throw UnsupportedOperationException("undoTagChange")

    /** Generate AI Description for a tag (`POST /api/ai/tags/describe`): what came of it, written when it worked. */
    suspend fun describeTag(tag: String): AiNowAnswer = throw UnsupportedOperationException("describeTag")

    /**
     * Generate All (`POST /api/ai/tags/describe-all`): the notebook's tags with no description, or
     * every tag when [replace], described in the background. How many go.
     */
    suspend fun describeAllTags(replace: Boolean): Int = throw UnsupportedOperationException("describeAllTags")

    /**
     * What Generate All covers (`GET /api/ai/tags/to-describe`), asked before its dialog shows:
     * how many tags have no description, and how many there are, by core's set on the engine page.
     */
    suspend fun tagsToDescribe(): TagsToDescribe = throw UnsupportedOperationException("tagsToDescribe")

    /**
     * Deletes a folder and its subfolders (`DELETE /api/folders/:id`, T40 P4, NT4): their notes
     * move up. Idempotent: a missing folder answers false. [trashNotes] (Move to Trash, PEN-311
     * item 5) go to Trash with it, and restoring the folder brings them back.
     */
    suspend fun deleteFolder(id: String, trashNotes: List<String> = emptyList()): Boolean

    /**
     * Merge Them on a folder name clash (PEN-311 item 10): [id]'s notes and folders go into [into],
     * a folder of the same name merged in turn, and [id] goes. False when either is gone.
     */
    suspend fun mergeFolder(id: String, into: String): Boolean = throw UnsupportedOperationException("mergeFolder")

    /**
     * Moves a note to Trash (`POST /api/notes/:id/trash`, T40 P3a, NT12): the server records
     * the deletion in the note's document as a device's own would, and takes the note out of the
     * tree; the content stays on the server. [knownSeq] is the newest index seq this phone has
     * seen for the note: a restore made elsewhere after it wins, 409 `restored_since`. No clock
     * is sent. Idempotent.
     */
    suspend fun trashNote(noteId: String, knownSeq: Long): TrashedNote

    /**
     * Takes a note out of Trash (`POST /api/notes/:id/restore`, T21): the folder it was deleted
     * from, which the phone files it back in (null: the top level, or not recorded), whether it
     * was in Trash, and the index seq the restore was made after.
     */
    suspend fun restoreNote(noteId: String): RestoredNote

    /** Notes in Trash, newest deletion first (`GET /api/trash`, T21). */
    suspend fun trash(): List<TrashListed>

    /** Deleted folders in Trash, newest first (`GET /api/folders/trash`, T40 P9, NT25). */
    suspend fun folderTrash(): List<TrashedFolderListed>

    /**
     * Restores a folder from Trash with its subfolders and notes (`POST /api/folders/:id/restore`).
     * Its parent gone, it comes back in the nearest folder above that still exists (A757).
     */
    suspend fun restoreFolder(id: String): RestoredFolder

    /** What agent tokens changed in the last 30 days, newest first (`GET /api/agent-activity`, AC11). */
    suspend fun agentActivity(): List<AgentActivityEntry>

    /**
     * Undoes an agent's change as this person's (`POST /api/agent-activity/:id/undo`, AC11); a
     * 409 `changed_since` [ApiException] says what changed since, and nothing was changed.
     */
    suspend fun undoAgentActivity(id: Long): ActivityUndone

    /**
     * A note's versions, newest first (`GET /api/notes/:id/versions`, T21; T40 P3b, NT16):
     * each with its time, authors (device or agent) and summary. Read scope.
     */
    suspend fun history(noteId: String): NoteHistory

    /**
     * [history] from the log alone, its summaries empty, for [versionSummaries] to fill a few at a
     * time (PEN-292): a note of 10,000 versions took seconds to list with every summary. Only the
     * rows shown are listed, so its ids are its own: name a version by its commit as well
     * ([versionDetailAt], PEN-298). Where there is no such split, [history] itself.
     */
    suspend fun versionList(noteId: String): NoteHistory = history(noteId)

    /** What each of the note's versions at [commits] changed, by commit (after [versionList]). */
    suspend fun versionSummaries(noteId: String, commits: List<String>): Map<String, String> =
        history(noteId).versions.filter { it.commit in commits }.associate { it.commit to it.summary }

    /** One version's markdown and its line diff against the version before it (NT17). Read scope. */
    suspend fun versionDetail(noteId: String, version: Long): VersionDetail

    /**
     * [versionDetail], the version named by the [commit] that made it as well: a [versionList]'s
     * ids can be its own (only the rows shown listed, PEN-298). Where commits aren't known, [versionDetail].
     */
    suspend fun versionDetailAt(noteId: String, version: Long, commit: String): VersionDetail = versionDetail(noteId, version)

    /**
     * The notes linking to a note and those mentioning [title] without a link
     * (`GET /api/notes/:id/backlinks`, T16; T40 P7, LK5, LK6). [title] is the title as the phone
     * has it, which can be newer than the index. Read scope.
     */
    suspend fun backlinks(noteId: String, title: String): BacklinksReply

    /**
     * Searches with operators, Match Case and aliases (PEN-378, PEN-365), read by the engine
     * page's search as every client reads them; a notebook without one finds nothing. Read scope.
     */
    suspend fun searchNotes(
        query: String,
        matchCase: Boolean = false,
        folderId: String? = null,
        tag: String? = null,
        after: Long? = null,
        limit: Int = 50,
    ): NoteSearchReply = NoteSearchReply()

    /** Unresolved links and attachments for the graph (PEN-379); none without an engine page. Read scope. */
    suspend fun graphExtras(): GraphExtrasReply = GraphExtrasReply()

    /** Every note each of [queries] finds, for the graph's Filter and colour groups (PEN-379). Read scope. */
    suspend fun graphMatches(queries: List<String>): GraphMatchesReply = GraphMatchesReply()

    /**
     * Brings a version's content back as a new change (`POST …/versions/:version/restore`, NT18;
     * the epoch stays, so pending edits merge as usual). Write scope.
     */
    suspend fun restoreVersion(noteId: String, version: Long): RestoredVersion

    /** [restoreVersion], named by its [commit] as well (as [versionDetailAt]). */
    suspend fun restoreVersionAt(noteId: String, version: Long, commit: String): RestoredVersion = restoreVersion(noteId, version)

    /**
     * Undoes what a version changed (`POST …/versions/:version/revert`, NT19): a three-way merge
     * keeping later edits, reporting overlaps. Write scope.
     */
    suspend fun revertVersion(noteId: String, version: Long): RevertedVersion

    /** [revertVersion], named by its [commit] as well (as [versionDetailAt]). */
    suspend fun revertVersionAt(noteId: String, version: Long, commit: String): RevertedVersion = revertVersion(noteId, version)

    /**
     * Saves the note's current state as a version now (`POST …/versions`, NT20). Answers 201.
     * Write scope.
     */
    suspend fun saveVersion(noteId: String)

    /**
     * Uploads a picture or a file (`PUT /api/attachments/:sha256`, A304, T13). The server checks
     * the bytes against the hash and sniffs the type; `noteId` records where it was first used,
     * and `ext` the extension of a file that is not a picture or a PDF (T40 P8, ED12). The file
     * is streamed, never read whole (review PS2). A failure once its bytes had started going out
     * is [UploadInterrupted]: the upload was tried, not the phone offline.
     */
    suspend fun putAttachment(sha256: String, file: File, noteId: String?, ext: String? = null)

    /**
     * A stored file's size (`HEAD /api/attachments/:sha256`, no bytes), as the web's chips ask
     * for a file added elsewhere (review PS3); null when the server has no such file.
     */
    suspend fun attachmentSize(sha256: String): Long?

    /** A picture's bytes (`GET /api/attachments/:sha256`), for the editor to show. */
    suspend fun attachment(sha256: String): ByteArray

    /**
     * Saves a quick capture the phone stored, possibly while offline (`POST /api/capture`,
     * T34, A335): the server adds it to the day's note or a new Inbox note as the apps do. A
     * retry with the same id adds nothing.
     */
    suspend fun capture(request: CaptureRequest): CaptureReply

    /**
     * Reads a fetched web page (PEN-213) as the Mac does (`@penmoss/editor/clip`): its title,
     * credit, article and the pictures it shows. The phone fetches; the engine page reads.
     */
    suspend fun clipRead(url: String, contentType: String?, bytes: ByteArray): ClipRead =
        throw UnsupportedOperationException("clipRead")

    /** Puts a web clip's note together (PEN-213), as every client does. */
    suspend fun clipCompose(request: ClipComposeRequest): ClipNote = throw UnsupportedOperationException("clipCompose")

    /**
     * The sample notes the first run's new git notebook starts with (`POST /api/sample-notes`,
     * PEN-211): the notebook page writes them as the Mac does. The guide's id, or null when the
     * notebook had notes already and nothing was written.
     */
    suspend fun sampleNotes(): String?

    /**
     * Changes the user's synced settings (`PUT /api/settings`, T40 P1, A410), as the web's
     * Settings does in the WorkspaceDoc. Refused with 409 `setting_changed` when one was
     * changed elsewhere since its base, naming those in [ApiException.keys].
     */
    suspend fun putSettings(change: SettingsChange): SettingsReply
}

/**
 * Deletes a note in Trash for good (`DELETE /api/notes/:id`, T40 P3a, NT15; A83). In a git
 * notebook the engine page asks the person first, in the notebook's own words (A877).
 */
interface PenmossPurgeApi {
    suspend fun purgeNote(noteId: String)
}

/** An upload cut short after its bytes had started going out (a slow uplink's timeout): an attempt, not offline (review PS2). */
class UploadInterrupted(cause: IOException) : IOException("The upload was cut short", cause)

/**
 * A refusal from the notebook RPC: the machine-readable [code], the human-readable [message],
 * and any settings `keys` / current [settings] sent with a refused settings change (A410, A1984).
 */
class ApiException(
    val code: String,
    message: String,
    val keys: List<String> = emptyList(),
    /** The settings as the notebook holds them, sent with a refused settings change (A410). */
    val settings: JsonObject? = null,
) : IOException(message) {
    /** A refusal that may clear on a later pass (not a permanent rejection of the caller's request). */
    val isTransient: Boolean get() = code in TRANSIENT_CODES

    /** An unauthorized refusal: the sync stops its pass and tries again later. */
    val unauthorized: Boolean get() = code == UNAUTHORIZED

    /**
     * The notebook says the note itself is not there (deleted for good, or never there): only a
     * positive match (`note_not_found`, or `not_found` with "No such note").
     */
    val noSuchNote: Boolean
        get() = code == NOTE_NOT_FOUND || (code == NOT_FOUND && message == NO_SUCH_NOTE)

    companion object {
        /** What the notebook says for a note it does not have. */
        const val NO_SUCH_NOTE = "No such note"

        /** The Trash operations' code for a note the notebook does not have (T40 P3a, A431). */
        const val NOTE_NOT_FOUND = "note_not_found"

        const val NOT_FOUND = "not_found"

        /** The target parent folder is gone (A1984: distinct from [FOLDER_NOT_FOUND] for the folder itself). */
        const val PARENT_NOT_FOUND = "parent_not_found"

        const val FOLDER_NOT_FOUND = "folder_not_found"
        const val UNAUTHORIZED = "unauthorized"
        const val TOO_LARGE = "too_large"
        const val INVALID_REQUEST = "invalid_request"

        val TRANSIENT_CODES = setOf("error", "internal", "unavailable", "starting", "rate_limited", "timeout")
    }
}

/**
 * Everything the app asks of a git notebook (A1753): the notes API, Delete for good, Send to…'s
 * sessions, and the device's settings in the notebook's device map (A1014). [GitNotebookApi] in
 * engine-git answers it through the notebook's engine page.
 */
interface NotebookApi : PenmossApi, PenmossPurgeApi, PenmossCommentsApi {
    /** The device's settings in the notebook's device map (A1014). */
    suspend fun deviceSettings(): DeviceSettingsReply

    /** Changes the device's settings in the device map (A1014), a null removing one; the map after. */
    suspend fun changeDeviceSettings(set: JsonObject): DeviceSettingsReply
}
