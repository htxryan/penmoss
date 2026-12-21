package app.penmoss.engine.api

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Serialization round-trips and domain helper checks for `:notebook-api` DTOs (`Models.kt`,
 * `Bases.kt`, `History.kt`, `Comments.kt`, `NotebookOps.kt`; PEN-414, PEN-417).
 */
class NotebookModelsTest {
    @Test
    fun baseViewHelpersAndFilterTreeWork() {
        val view = BaseViewSpec(
            id = "v1",
            type = "table",
            name = "All Notes",
            order = listOf("title", "status"),
            sort = listOf(BaseSortSpec("title", "DESC")),
            groupBy = BaseSortSpec("status"),
            groupOrder = JsonArray(listOf(JsonPrimitive("open"))),
            summaries = mapOf("title" to "count"),
            limit = 50,
            settings = buildJsonObject {
                put("rowHeight", "tall")
                put("cardSize", 240.0)
                put("showTitle", false)
                put("showIcon", true)
            },
        )
        assertEquals("tall", view.setting("rowHeight"))
        assertNull(view.setting("cardSize"))
        assertEquals(240.0, view.number("cardSize"))
        assertNull(view.number("rowHeight"))
        assertTrue(view.isOff("showTitle"))
        assertFalse(view.isOff("showIcon"))

        val tree = FilterNode.group(
            mode = "all",
            items = listOf(
                FilterNode.condition("status", "is", JsonPrimitive("open")),
                FilterNode.group(
                    mode = "any",
                    items = listOf(FilterNode(kind = "formula", text = "note.priority > 1")),
                ),
            ),
        )
        assertTrue(tree.isGroup)
        assertEquals(2, tree.count())

        val screen = BaseScreenReply(
            base = BaseQueryBase(id = "b1", title = "Backlog"),
            view = BaseQueryView(id = "v1", name = "All Notes", type = "table"),
            definition = BaseDefinitionSpec(views = listOf(view), newNotesIn = "/"),
            properties = listOf(
                BaseScreenProperty(id = "status", label = "Status", source = "note", type = "select"),
            ),
            filters = BaseFilters(all = tree, view = FilterNode.group(), allText = "status == 'open'"),
            lanes = listOf(BaseLane(key = JsonPrimitive("open"), label = "Open", count = 1, rows = listOf("n1"))),
            pictures = mapOf("n1" to BasePicture(kind = "colour", colour = "#336699")),
            folders = listOf(BaseFolder(id = "f1", path = "Work")),
            operators = mapOf("text" to listOf(BaseOperator(op = "is", label = "Is"))),
            newNote = BaseNewNotePlace(folderId = "f1", name = "Work", automatic = false),
        )
        val encoded = PenmossJson.encodeToString(BaseScreenReply.serializer(), screen)
        val decoded = PenmossJson.decodeFromString(BaseScreenReply.serializer(), encoded)
        assertEquals(view.id, decoded.shownView?.id)
        assertEquals("Status", decoded.property("note.status")?.label)
        assertEquals("Status", decoded.property("status")?.label)
        assertNull(decoded.property("missing"))
    }

    @Test
    fun baseChangesBuildersAndSmallRepliesWork() {
        val tree = FilterNode.group(
            mode = "all",
            items = listOf(FilterNode.condition("status", "is", JsonPrimitive("open"))),
        )
        assertEquals("addView", BaseChanges.addView("Board", "board").string("op"))
        assertEquals("duplicateView", BaseChanges.duplicateView("v1").string("op"))
        assertEquals("renameView", BaseChanges.renameView("v1", "Renamed").string("op"))
        assertEquals("deleteView", BaseChanges.deleteView("v1").string("op"))
        assertEquals("moveView", BaseChanges.moveView("v1", null).string("op"))
        assertEquals("setView", BaseChanges.setView("v1", "limit", JsonPrimitive(20)).string("op"))
        assertEquals("setSetting", BaseChanges.setSetting("v1", "rowHeight", JsonPrimitive("short")).string("op"))
        assertEquals("sortColumn", BaseChanges.sortColumn("v1", "title").string("op"))
        assertEquals("setFilter", BaseChanges.setFilter("view", "v1", tree).string("op"))
        assertEquals("setFilter", BaseChanges.setFilterText("all", "v1", "true").string("op"))
        assertEquals("setFormula", BaseChanges.setFormula("score", "1 + 1").string("op"))
        assertEquals("setFormula", BaseChanges.setFormula("score", null).string("op"))
        assertEquals("setDisplayName", BaseChanges.setDisplayName("status", "State").string("op"))
        assertEquals("setDisplayName", BaseChanges.setDisplayName("status", null).string("op"))
        assertEquals("setNewNotesIn", BaseChanges.setNewNotesIn("f1").string("op"))
        assertEquals("setNewNotesIn", BaseChanges.setNewNotesIn(null).string("op"))
        assertEquals("renameBase", BaseChanges.renameBase("Tasks").string("op"))
        assertEquals(1, (BaseChanges.sorts(listOf(BaseSortSpec("title"))) as JsonArray).size)
        assertEquals(2, (BaseChanges.strings(listOf("a", "b")) as JsonArray).size)

        assertEquals("v1", PenmossJson.decodeFromString(BaseChanged.serializer(), """{"view":"v1"}""").view)
        assertTrue(PenmossJson.decodeFromString(BaseFormulaCheck.serializer(), """{"ok":true,"message":""}""").ok)
        assertEquals("csv", PenmossJson.decodeFromString(BaseExport.serializer(), """{"text":"csv"}""").text)
        assertEquals("n2", PenmossJson.decodeFromString(BaseNoteMade.serializer(), """{"id":"n2"}""").id)
    }

    @Test
    fun historyAndCommentModelsRoundTrip() {
        val history = NoteHistory(
            versions = listOf(
                NoteVersion(
                    id = 2,
                    commit = "a".repeat(40),
                    createdAt = 1000L,
                    reason = "agent",
                    summary = "+2 lines",
                    authors = listOf(HistoryAuthor(id = "a1", kind = "agent", label = "Claude")),
                ),
            ),
            unversioned = UnversionedChanges(
                authors = listOf(HistoryAuthor(id = "d1", label = "Pixel")),
                since = 900L,
            ),
        )
        val decodedHistory = PenmossJson.decodeFromString(
            NoteHistory.serializer(),
            PenmossJson.encodeToString(NoteHistory.serializer(), history),
        )
        assertEquals(1, decodedHistory.versions.size)
        assertNotNull(decodedHistory.unversioned)

        val detail = VersionDetail(
            id = 2,
            previousId = 1,
            markdown = "# Hi",
            diff = listOf(DiffOp(op = "add", line = "# Hi")),
        )
        assertEquals(detail, PenmossJson.decodeFromString(VersionDetail.serializer(), PenmossJson.encodeToString(VersionDetail.serializer(), detail)))

        val summaries = VersionSummaries(summaries = mapOf("abc" to "Edited"))
        assertEquals(summaries, PenmossJson.decodeFromString(VersionSummaries.serializer(), PenmossJson.encodeToString(VersionSummaries.serializer(), summaries)))

        val restored = RestoredVersion(changed = true)
        assertTrue(PenmossJson.decodeFromString(RestoredVersion.serializer(), PenmossJson.encodeToString(RestoredVersion.serializer(), restored)).changed)

        val reverted = RevertedVersion(
            changed = true,
            conflicts = listOf(RevertConflict(part = "body", ours = listOf("a"), theirs = listOf("b"))),
        )
        assertEquals(reverted, PenmossJson.decodeFromString(RevertedVersion.serializer(), PenmossJson.encodeToString(RevertedVersion.serializer(), reverted)))

        val sessions = AgentSessionList(
            now = 2000L,
            synced = true,
            sessions = listOf(
                AgentSession(key = "k1", writer = "w1", label = "Claude", name = "s1", host = "mac", startedAt = 100L, lastSeen = 1900L, active = true, offered = true),
                AgentSession(key = "k2", writer = "w2", offered = false),
            ),
        )
        val decodedSessions = PenmossJson.decodeFromString(
            AgentSessionList.serializer(),
            PenmossJson.encodeToString(AgentSessionList.serializer(), sessions),
        )
        assertEquals(listOf("k1"), decodedSessions.offered.map { it.key })
        assertEquals("Claude", CommentTarget("w1", "k1", "Claude").label)
    }

    @Test
    fun syncAndNotebookOpsModelsRoundTrip() {
        assertTrue(NotebookOps.ALL.contains(NotebookOps.SEARCH_NOTES))
        assertTrue(NotebookOps.ALL.contains(NotebookOps.TREE))

        val page = ChangesPage(
            clock = 7,
            hasMore = true,
            notes = listOf(
                ChangedNote(
                    id = "n1",
                    clock = 7,
                    title = "Hello",
                    excerpt = "World",
                    updatedAt = 5000L,
                    seq = 3,
                    kind = "daily",
                    period = "2026-12-21",
                    links = listOf("n2"),
                    tags = listOf("work"),
                    properties = buildJsonObject { put("status", "open") },
                    key = "PEN-417",
                ),
            ),
        )
        assertEquals(page, PenmossJson.decodeFromString(ChangesPage.serializer(), PenmossJson.encodeToString(ChangesPage.serializer(), page)))

        val batchReq = BatchRequest(
            notes = listOf(
                BatchEntry(
                    id = "n1",
                    stateVector = "AA==",
                    update = listOf("AQ=="),
                    epoch = "e1",
                    text = true,
                    textHash = "h1",
                    folderId = JsonPrimitive("f1"),
                ),
            ),
        )
        assertEquals(batchReq, PenmossJson.decodeFromString(BatchRequest.serializer(), PenmossJson.encodeToString(BatchRequest.serializer(), batchReq)))

        val batchReply = BatchReply(
            notes = listOf(
                BatchNoteReply(
                    id = "n1",
                    epoch = "e1",
                    update = "AQ==",
                    stateVector = "AA==",
                    applied = 1,
                    text = "Hello",
                    headings = "Intro",
                    textHash = "h1",
                    filed = BatchFiled(folderId = "f1"),
                ),
            ),
        )
        assertEquals(batchReply, PenmossJson.decodeFromString(BatchReply.serializer(), PenmossJson.encodeToString(BatchReply.serializer(), batchReply)))

        val tree = SyncTree(
            hash = "abc",
            unchanged = false,
            rootSortMode = "alpha",
            settings = buildJsonObject { put("theme.mode", "dark") },
            device = buildJsonObject { put("theme.mode", "dark") },
            tagDescriptions = buildJsonObject { put("work", "Work notes") },
            propertySchema = buildJsonObject { put("status", JsonObject(emptyMap())) },
        )
        assertEquals(tree, PenmossJson.decodeFromString(SyncTree.serializer(), PenmossJson.encodeToString(SyncTree.serializer(), tree)))

        val devSettings = DeviceSettingsReply(device = buildJsonObject { put("a", "b") }, changed = true)
        assertEquals(devSettings, PenmossJson.decodeFromString(DeviceSettingsReply.serializer(), PenmossJson.encodeToString(DeviceSettingsReply.serializer(), devSettings)))

        val settingsChange = SettingsChange(
            set = buildJsonObject { put("a", "b") },
            base = buildJsonObject { put("a", JsonNull) },
        )
        assertEquals(settingsChange, PenmossJson.decodeFromString(SettingsChange.serializer(), PenmossJson.encodeToString(SettingsChange.serializer(), settingsChange)))
    }
}
