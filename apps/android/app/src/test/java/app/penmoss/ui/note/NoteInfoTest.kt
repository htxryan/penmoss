package app.penmoss.ui.note

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import app.penmoss.FakeApi
import app.penmoss.data.BacklinkSource
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.editor.NoteCounts
import app.penmoss.engine.api.BacklinksReply
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.InfoField
import app.penmoss.engine.notes.BacklinkLists
import app.penmoss.engine.notes.ContextPart
import app.penmoss.engine.notes.LinkRef
import app.penmoss.engine.notes.LinkedNote
import app.penmoss.engine.notes.Mention
import app.penmoss.engine.notes.SnippetPart
import app.penmoss.engine.notes.UnlinkedNote
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.common.shortWhen
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/**
 * The note's Info sheet (T40 P7, NT23, LK5, LK6; A474, A475): the web's Info panel's details
 * and Backlinks panel's lists in its words, online from the server and cached, offline from the
 * phone's own links.
 */
@RunWith(RobolectricTestRunner::class)
class NoteInfoTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
    private val store = NoteStore(db, now = { NOW - 3_600_000 })

    @After
    fun close() {
        // The models' loads stop before the database closes (a later test's runTest would get
        // a query that failed on it).
        runBlocking { scope.coroutineContext.job.cancelAndJoin() }
        db.close()
    }

    private val noteId = "01JD3A0000000000000000LNK1"
    private val info = FromEditor.NoteInfo(
        noteId,
        "2026-10-23T10:00:00-05:00",
        "daily",
        "2026-10-23",
        listOf(InfoField("id", noteId), InfoField("tags", "[garden, plans]"), InfoField("type", "daily")),
        emptyList(),
        emptyList(),
    )

    @Test
    fun theDetailsReadAsTheWebsInfoPanel() {
        val rows = infoRows(noteId, listOf("Projects", "Garden"), info, editedAt = NOW - 60_000, now = NOW)
        // No Kind row since T42 (A572, A653): a periodic note's label is at the top instead.
        assertEquals(listOf("Folder", "Created", "Edited", "Words", "Characters", "Reading Time", "ID"), rows.map { it.label })
        assertEquals("Projects / Garden", rows[0].value)
        assertEquals(shortWhen(ZonedDateTime.parse("2026-10-23T10:00:00-05:00").toInstant().toEpochMilli(), NOW), rows[1].value)
        assertEquals(InfoKind("Daily note", "2026-10-23"), infoKind(info))
        assertEquals(InfoKind("Weekly note", "2026-W43"), infoKind(info.copy(kind = "weekly", period = "2026-W43")))
        // An ordinary note, or a kind the phone does not know, carries no label.
        assertEquals(null, infoKind(info.copy(kind = "note", period = null)))
        assertEquals(null, infoKind(info.copy(kind = "meeting")))
        assertEquals(null, infoKind(null))
        val plain = infoRows(noteId, emptyList(), info.copy(kind = "note", period = null, created = null), editedAt = null, now = NOW)
        // Before the page has counted, ellipses, as the web's.
        assertEquals(listOf("Top Level", "Unknown", "—", "…", "…", "…", noteId), plain.map { it.value })
        val counted = infoRows(
            noteId, emptyList(), info, NOW, NOW,
            counts = NoteCounts(words = 1204, characters = 6780, minutes = 5, selection = null),
        )
        // One row for each count, as the Mac's; under a minute reads as a dash.
        assertEquals(listOf("1,204", "6,780", "5 min"), counted.subList(3, 6).map { it.value })
        val short = infoRows(noteId, emptyList(), info, NOW, NOW, counts = NoteCounts(1, 5, 0, null))
        assertEquals("—", short[5].value)
        // A plugin's item has no text of its own to count.
        assertEquals(listOf("Folder", "Created", "Edited", "ID"), infoRows(noteId, emptyList(), info, NOW, NOW, counted = false).map { it.label })
        // A plugin's note facts (Token Count's, PEN-389) follow the counts, each under its own label.
        val tokens = infoRows(
            noteId, emptyList(), info, NOW, NOW,
            counts = NoteCounts(1, 5, 0, null, listOf(app.penmoss.engine.bridge.NoteFieldValue("Token Count", "2"))),
        )
        assertEquals(InfoRow("Token Count", "2"), tokens[tokens.size - 2])
        assertEquals(counted.size + 1, tokens.size)
        // A date the phone cannot read is shown as written; before the page says, an ellipsis.
        assertEquals("yesterday-ish", createdLabel("yesterday-ish", NOW))
        // A daily note's `created` has no time: its own day, whichever zone the phone is in.
        for (zone in listOf("America/Chicago", "UTC", "Asia/Tokyo")) {
            assertEquals("Oct 25", createdLabel("2026-10-25", NOW, ZoneId.of(zone)))
            assertEquals("Oct 25, 2025", createdLabel("2025-10-25", NOW, ZoneId.of(zone)))
        }
        assertEquals("…", infoRows(noteId, emptyList(), null, null, NOW)[1].value)
    }

    @Test
    fun inlineTagsAreTheNotesTagsItsFrontmatterDoesNotHave() {
        assertEquals(listOf("t51test"), inlineTags(listOf("t51test"), emptyList()))
        assertEquals(listOf("idea", "zz"), inlineTags(listOf("zz", "garden", "idea", "idea"), listOf("garden", "plans")))
        // Before the page says which are frontmatter: none.
        assertEquals(emptyList<String>(), inlineTags(listOf("t51test"), null))
        assertEquals("In the text: #idea #zz", inlineTagsLine(listOf("idea", "zz")))
        assertNull(inlineTagsLine(emptyList()))
    }

    /**
     * Large text in a narrow panel puts each label over its value, so "Notebook" never breaks
     * into "Noteboo" and "k" (T53 pass); with room, they stay side by side.
     */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun labelsGoOverTheirValuesWhenTheyWouldBreakMidWord() {
        var fontScale by mutableStateOf(2f)
        var width by mutableStateOf(300.dp)
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                PenmossTheme {
                    Box(Modifier.width(width)) {
                        InfoSheet(
                            // The longest label a row may have, as a Notebook row's on the web.
                            rows = listOf(InfoRow("Notebook", "Personal")) + infoRows(noteId, listOf("Plans"), info, NOW, NOW),
                            tags = emptyList(),
                            canTag = false,
                            onTags = {},
                            onDismiss = {},
                            embedded = true,
                        )
                    }
                }
            }
        }
        fun bounds(text: String) = compose.onNodeWithText(text, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue("stacked", bounds("Personal").top >= bounds("Notebook").bottom)
        fontScale = 1f
        width = 420.dp
        compose.waitForIdle()
        assertEquals("side by side", bounds("Notebook").top, bounds("Personal").top)
    }

    @Test
    fun theSheetListsInlineTagsApartNotAsNoTags() {
        compose.setContent {
            PenmossTheme {
                InfoSheet(
                    rows = infoRows(noteId, emptyList(), info, NOW, NOW),
                    tags = emptyList(),
                    canTag = true,
                    onTags = {},
                    onDismiss = {},
                    inline = listOf("t51test"),
                )
            }
        }
        compose.onNodeWithText("No tags yet.").assertDoesNotExist()
        // Under the tags, scrolled into the half-height sheet's view first.
        compose.onNodeWithTag("infoList").performScrollToNode(hasTestTag("infoInlineTags"))
        compose.onNodeWithText("In the text: #t51test").assertExists()
        compose.onNodeWithTag("infoEditTags").assertExists()
    }

    private fun linked(id: String, updatedAt: Long, vararg contexts: List<ContextPart>) =
        LinkedNote(id, id.replaceFirstChar { it.uppercase() }, updatedAt, contexts.map { Mention(it, false, null) })

    @Test
    fun thePhonesOwnLinksAreLaidOverTheServersLists() {
        val answer = BacklinkLists(
            linked = listOf(linked("review", 20, listOf(ContextPart.Text("See the plan.")))),
            unlinked = listOf(
                UnlinkedNote("shop", "Shopping", listOf(SnippetPart("Seeds for the ", false), SnippetPart("garden", true))),
                UnlinkedNote("draft", "Draft", emptyList()),
            ),
        )
        val local = listOf(
            BacklinkSource("draft", "Draft", "", 40),
            BacklinkSource("review", "Review", "", 20),
        )
        val view = backlinksView(answer, local, BacklinksSource.ENGINE)
        // The draft links here since this phone edited it: listed first (newest), with no text yet,
        // and it is no longer an unlinked mention.
        assertEquals(listOf("draft", "review"), view.linked.map { it.id })
        assertTrue(view.linked[0].mentions.isEmpty())
        assertEquals(listOf("shop"), view.unlinked.map { it.id })
        // Offline with nothing read: the phone's links alone.
        assertEquals(listOf("draft", "review"), backlinksView(null, local, BacklinksSource.LOCAL).linked.map { it.id })
    }

    @Test
    fun aNoteEditedHereToRemoveItsLinkLeavesTheServersList() {
        val answer = BacklinkLists(
            linked = listOf(
                linked("seeds", 30, listOf(ContextPart.Text("For the garden."))),
                linked("review", 20, listOf(ContextPart.Text("See the plan."))),
            ),
            unlinked = emptyList(),
        )
        // Seeds was edited on this phone and no longer links here (its edits not indexed yet):
        // Room has no link from it, so it leaves the list, as the web's withRecent takes it out.
        val local = listOf(BacklinkSource("review", "Review", "", 20))
        val view = backlinksView(answer, local, BacklinksSource.ENGINE, recent = setOf("seeds"))
        assertEquals(listOf("review"), view.linked.map { it.id })
        // The review keeps the server's text around its link.
        assertEquals(1, view.linked.single().mentions.size)
        // From the cache offline, the same.
        assertEquals(listOf("review"), backlinksView(answer, local, BacklinksSource.CACHED, NOW, setOf("seeds")).linked.map { it.id })
        // A note the phone has not edited stays as the server lists it, even before Room has its row.
        assertEquals(listOf("seeds", "review"), backlinksView(answer, emptyList(), BacklinksSource.ENGINE).linked.map { it.id })
    }

    @Test
    fun theModelTakesRecentNotesFromTheStore() {
        runBlocking {
            store.saveChanges(
                app.penmoss.engine.api.ChangesPage(
                    2,
                    notes = listOf(
                        app.penmoss.engine.api.ChangedNote(noteId, 1, "Garden", "", 1, seq = 1, links = emptyList()),
                        app.penmoss.engine.api.ChangedNote("01JD3A0000000000000000SEED", 2, "Seeds", "", 2, seq = 2, links = listOf(noteId)),
                    ),
                ),
            )
            // Typed on this phone: Seeds no longer links to the garden.
            store.editor.addPending("01JD3A0000000000000000SEED", "AAA=", null)
            store.index.setOwnLinks("01JD3A0000000000000000SEED", emptyList())
            withTimeout(5_000) {
                while ("01JD3A0000000000000000SEED" !in store.index.observeRecentLinkers().first()) kotlinx.coroutines.delay(10)
            }
        }
    }

    @Test
    fun theSheetSaysWhereTheBacklinksCameFrom() {
        assertNull(backlinksNote(BacklinksView(emptyList(), emptyList(), BacklinksSource.ENGINE), NOW))
        assertEquals(
            "As of ${shortWhen(NOW - 60_000, NOW)}, with this phone’s own links",
            backlinksNote(BacklinksView(emptyList(), emptyList(), BacklinksSource.CACHED, NOW - 60_000), NOW),
        )
        assertTrue(backlinksNote(BacklinksView(emptyList(), emptyList(), BacklinksSource.LOCAL), NOW)!!.startsWith("From this phone only"))
    }

    @Test
    fun aBacklinksContextShowsLinksByTitleAndMarksTheOnesHere() {
        val context = listOf(
            ContextPart.Text("Started the "),
            ContextPart.Link(LinkRef(noteId, "Garden plan", null, null)),
            ContextPart.Text(" by the "),
            ContextPart.Link(LinkRef("shed", "Shed", "Tools", null)),
        )
        val text = contextString(context, embed = true, noteId = noteId) { if (it == noteId) "Garden" else null }
        assertEquals("Embeds Started the Garden by the Shed › Tools", text.text)
        // The link to this note is the bold one.
        val bold = text.spanStyles.single()
        assertEquals("Garden", text.text.substring(bold.start, bold.end))
    }

    private fun waitFor(condition: () -> Boolean) = runBlocking {
        withTimeout(5_000) { while (!condition()) kotlinx.coroutines.delay(10) }
    }

    @Test
    fun loadsOnlineCachesAndReadsTheCacheOffline() {
        val api = FakeApi()
        api.backlinksReply = { _, _ ->
            BacklinksReply(
                "Garden",
                linked = listOf(BacklinksReply.LinkedRow("review", "Review", 20, context = listOf(JsonPrimitive("See it.")))),
                unlinked = listOf(BacklinksReply.MentionRow("shop", "Shopping", 30, "the \u0002garden\u0003")),
            )
        }
        val model = BacklinksModel(noteId, store, api, scope)
        model.load("Garden")
        waitFor { model.ui.value.view?.source == BacklinksSource.ENGINE }
        assertEquals(listOf(noteId to "Garden"), api.backlinksAsked.toList())
        assertEquals(listOf("review"), model.ui.value.view!!.linked.map { it.id })
        // Offline later: the answer read before, saying when it was read.
        api.backlinksReply = { _, _ -> throw java.io.IOException("offline") }
        val offline = BacklinksModel(noteId, store, api, scope)
        offline.load("Garden")
        waitFor { offline.ui.value.view?.source == BacklinksSource.CACHED }
        assertEquals(listOf("shop"), offline.ui.value.view!!.unlinked.map { it.id })
        assertEquals(NOW - 3_600_000, offline.ui.value.view!!.readAt)
        // Nothing read for another note: the phone's links alone.
        val other = BacklinksModel("other", store, api, scope)
        other.localChanged(listOf(BacklinkSource("draft", "Draft", "", 1)))
        other.load("Other")
        waitFor { other.ui.value.view?.source == BacklinksSource.LOCAL && !other.ui.value.loading }
        assertEquals(listOf("draft"), other.ui.value.view!!.linked.map { it.id })
    }

    @Test
    fun showsTheLastAnswerAtOnceWhileItReadsAgain() {
        // PEN-337: read once, then opened again with the read slow: the last lists show at once.
        val api = FakeApi()
        api.backlinksReply = { _, _ ->
            BacklinksReply("Garden", linked = listOf(BacklinksReply.LinkedRow("review", "Review", 20)), unlinked = emptyList())
        }
        val first = BacklinksModel(noteId, store, api, scope)
        first.load("Garden")
        waitFor { first.ui.value.view?.source == BacklinksSource.ENGINE && !first.ui.value.loading }
        val gate = java.util.concurrent.CountDownLatch(1)
        api.backlinksReply = { _, _ ->
            gate.await()
            BacklinksReply("Garden", linked = listOf(BacklinksReply.LinkedRow("plans", "Plans", 40)), unlinked = emptyList())
        }
        val again = BacklinksModel(noteId, store, api, scope)
        again.load("Garden")
        try {
            waitFor { again.ui.value.view != null }
            assertTrue(again.ui.value.loading)
            assertEquals(listOf("review"), again.ui.value.view!!.linked.map { it.id })
            assertNull(backlinksNote(again.ui.value.view))
        } finally {
            gate.countDown()
        }
        waitFor { again.ui.value.view!!.linked.map { it.id } == listOf("plans") && !again.ui.value.loading }
    }

    @Test
    fun theInfoButtonSaysHowManyNotesLinkHere() {
        val count = androidx.compose.runtime.mutableIntStateOf(0)
        compose.setContent { PenmossTheme { InfoButton(linked = count.intValue, onClick = {}) } }
        compose.onNodeWithTag("noteInfo").assertContentDescriptionEquals("Info")
        count.intValue = 1
        compose.onNodeWithTag("noteInfo").assertContentDescriptionEquals("Info, linked from 1 note")
        count.intValue = 3
        compose.onNodeWithTag("noteInfo").assertContentDescriptionEquals("Info, linked from 3 notes")
        compose.onNodeWithText("3").assertExists()
    }

    @Test
    fun theSheetIsTheMacsMetadataInItsOrder() {
        val events = mutableListOf<String>()
        compose.setContent {
            PenmossTheme {
                InfoSheet(
                    rows = infoRows(noteId, listOf("Projects"), info, NOW, NOW),
                    tags = listOf("garden", "plans"),
                    canTag = true,
                    onTags = { events += "tags" },
                    onDismiss = { events += "dismiss" },
                    notebook = "Personal",
                    kind = infoKind(info),
                    key = InfoKey("PEN-7", conflict = false, onCopy = { events += "copy:$it" }, onEdit = { events += "edit" }),
                )
            }
        }
        // The label first, with its period, and no Kind row (A572, A653).
        compose.onNodeWithTag("infoKind").assertExists()
        compose.onNodeWithText("Daily note").assertExists()
        compose.onNodeWithText("2026-10-23").assertExists()
        compose.onNodeWithTag("infoRow-Kind").assertDoesNotExist()
        // Then Tags, above Details.
        compose.onNodeWithText("#garden").assertExists()
        val list = compose.onNodeWithTag("infoList")
        list.performScrollToNode(hasTestTag("infoEditTags"))
        compose.onNodeWithTag("infoEditTags").performClick()
        // Details: the notebook and the key first, the id last; the key copies with a tap.
        for (row in listOf("Notebook", "Key", "Folder", "Created", "Edited", "Words", "Characters", "Reading Time", "ID")) {
            list.performScrollToNode(hasTestTag("infoRow-$row"))
            compose.onNodeWithTag("infoRow-$row", useUnmergedTree = true).assertExists()
        }
        list.performScrollToNode(hasTestTag("infoRow-Key"))
        compose.onNodeWithText("PEN-7").performClick()
        compose.onNodeWithTag("infoEditKey").performClick()
        assertEquals(listOf("tags", "copy:PEN-7", "edit"), events)
        // The top bar's icon says whether it is saved, and the file's other fields are Properties.
        compose.onNodeWithTag("infoRow-Saved").assertDoesNotExist()
        compose.onNodeWithText("Frontmatter").assertDoesNotExist()
    }

    @Test
    fun aBasesSheetIsItsDetailsAlone() {
        compose.setContent {
            PenmossTheme { InfoSheet(rows = listOf(InfoRow("Folder", "Top Level"), InfoRow(ID_ROW, "b1")), onDismiss = {}, base = true) }
        }
        compose.onNodeWithText("Metadata").assertExists()
        compose.onNodeWithText("Details").assertExists()
        compose.onNodeWithText("b1").assertExists()
        compose.onNodeWithText("Tags").assertDoesNotExist()
    }

    private fun showBacklinks(view: BacklinksView, onOpen: (String) -> Unit = {}) = compose.setContent {
        PenmossTheme {
            LazyColumn(Modifier.testTag("links")) {
                backlinksItems(noteId, BacklinksUi(loading = false, view = view), titleOf = { if (it == noteId) "Garden" else null }, onOpen = onOpen, now = NOW)
            }
        }
    }

    @Test
    fun theLinksTabShowsBacklinksWithTheirTextAndOpensThem() {
        val events = mutableListOf<String>()
        showBacklinks(
            BacklinksView(
                linked = listOf(linked("review", 20, listOf(ContextPart.Text("See "), ContextPart.Link(LinkRef(noteId, "Garden", null, null))))),
                unlinked = listOf(UnlinkedNote("shop", "Shopping", listOf(SnippetPart("the ", false), SnippetPart("garden", true)))),
                source = BacklinksSource.ENGINE,
            ),
        ) { events += "open:$it" }
        val list = compose.onNodeWithTag("links")
        list.performScrollToNode(hasText("Backlinks 1"))
        list.performScrollToNode(hasTestTag("linked-review"))
        compose.onNodeWithText("See Garden").assertExists()
        compose.onNodeWithTag("linked-review").performClick()
        list.performScrollToNode(hasTestTag("unlinked-shop"))
        compose.onNodeWithText("Unlinked Mentions 1").assertExists()
        compose.onNodeWithTag("unlinked-shop").performClick()
        assertEquals(listOf("open:review", "open:shop"), events)
    }

    @Test
    fun theLinksTabSaysSoWhenNothingLinksHere() {
        showBacklinks(BacklinksView(emptyList(), emptyList(), BacklinksSource.LOCAL))
        val list = compose.onNodeWithTag("links")
        list.performScrollToNode(hasTestTag("noLinkedMentions"))
        compose.onNodeWithText("No other notes link here yet.").assertExists()
        compose.onNodeWithTag("backlinksNote").assertExists()
        list.performScrollToNode(hasTestTag("noUnlinkedMentions"))
        compose.onNodeWithText("No other notes mention this title.").assertExists()
    }

    private companion object {
        val NOW = ZonedDateTime.parse("2026-10-25T12:00:00-05:00").toInstant().toEpochMilli()
    }
}
