package app.penmoss.ui.note

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.bridge.CopyFormat
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.open
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/**
 * The note's ⋮ menu (T51, A937): the web's groups with the phone's own tools, Find in Note and
 * Word Count. Tags are in the Metadata tab and Send Feedback in Home's ⋮ and Settings → About.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NoteMenuTest {
    @get:Rule
    val compose = createComposeRule()

    private fun items() = compose.onAllNodes(hasClickAction() and hasAnyAncestor(isPopup())).fetchSemanticsNodes()
        .map { node -> node.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text }.orEmpty() }

    @Test
    fun theMenuListsTheNotesActionsInTheWebsGroups() {
        compose.setContent {
            PenmossTheme { NoteMenu(open = true, onOpen = {}, ready = true, onPanel = {}, pinned = false, openComments = 3) }
        }
        assertEquals(
            listOf(
                "View Metadata", "Comments3", "Version History", "Local Graph", "Markdown Source",
                "Copy Note as Markdown", "Copy Note as Rich Text",
                "Find in Note", "Find and Replace", "Fold All", "Unfold All", "Word Count",
                "Pin to Quick Access", "Move to Folder…", "Move to Trash",
            ),
            items(),
        )
        compose.onNodeWithText("Tags…").assertDoesNotExist()
        compose.onNodeWithText("Send Feedback").assertDoesNotExist()
        compose.onNodeWithText("Send Feedback").assertDoesNotExist()
    }

    /** Copy Agent Reference (T52 item 4) is the copies' third, and does its action. */
    @Test
    fun copyAgentReferenceIsWithTheCopies() {
        var copied = 0
        var closed = false
        compose.setContent {
            PenmossTheme {
                NoteMenu(open = true, onOpen = { if (!it) closed = true }, ready = true, onPanel = {}, pinned = false, onCopyAgentReference = { copied++ })
            }
        }
        val shown = items()
        assertEquals(shown.indexOf("Copy Note as Rich Text") + 1, shown.indexOf("Copy Agent Reference"))
        assertEquals(shown.indexOf("Find in Note") - 1, shown.indexOf("Copy Agent Reference"))
        compose.onNodeWithTag("noteCopyAgentReference").performScrollTo().performClick()
        assertEquals(1, copied)
        assertEquals(true, closed)
    }

    /** Set as Homepage (PEN-372) is after Quick Access, before Move to Folder…, and does its action. */
    @Test
    fun setAsHomepageIsWithWhatHappensToTheNote() {
        var set = 0
        compose.setContent {
            PenmossTheme { NoteMenu(open = true, onOpen = {}, ready = true, onPanel = {}, pinned = false, onSetHomepage = { set++ }) }
        }
        val shown = items()
        assertEquals(shown.indexOf("Pin to Quick Access") + 1, shown.indexOf("Set as Homepage"))
        assertEquals(shown.indexOf("Move to Folder…") - 1, shown.indexOf("Set as Homepage"))
        compose.onNodeWithTag("noteSetHomepage").performScrollTo().performClick()
        assertEquals(1, set)
    }

    /** A git notebook's note is not offered Quick Access (its pins are the personal notes'). */
    @Test
    fun aNoteWithoutQuickAccessIsNotOfferedIt() {
        compose.setContent { PenmossTheme { NoteMenu(open = true, onOpen = {}, ready = true, onPanel = {}, pinned = null) } }
        assertEquals(false, items().any { it.contains("Quick Access") })
    }

    @Test
    fun eachItemDoesItsActionAndClosesTheMenu() {
        val panels = mutableListOf<PanelTab>()
        val copies = mutableListOf<CopyFormat>()
        val events = mutableListOf<String>()
        var source by mutableStateOf(false)
        var pinned by mutableStateOf(false)
        var closes = 0
        compose.setContent {
            PenmossTheme {
                NoteMenu(
                    open = true,
                    onOpen = { if (!it) closes++ },
                    ready = true,
                    onPanel = { panels += it },
                    source = source,
                    onSource = { events += "source:$it" },
                    onCopy = { copies += it },
                    onFind = { events += "find" },
                    onFindReplace = { events += "replace" },
                    onFoldAll = { events += "foldAll" },
                    onUnfoldAll = { events += "unfoldAll" },
                    onCount = { events += "count" },
                    pinned = pinned,
                    onPin = { events += "pin" },
                    onMove = { events += "move" },
                    onTrash = { events += "trash" },
                )
            }
        }
        for (tag in listOf("noteMetadata", "noteComments", "noteHistory", "noteLocalGraph")) compose.onNodeWithTag(tag).performScrollTo().performClick()
        assertEquals(listOf(PanelTab.METADATA, PanelTab.COMMENTS, PanelTab.HISTORY, PanelTab.GRAPH), panels)
        // The menu scrolls on a small screen: each item is brought into view first.
        compose.onNodeWithText("Markdown Source").performScrollTo().assertIsNotSelected().performClick()
        source = true
        compose.onNodeWithText("Markdown Source").performScrollTo().assertIsSelected().performClick()
        compose.onNodeWithText("Copy Note as Markdown").performScrollTo().performClick()
        compose.onNodeWithText("Copy Note as Rich Text").performScrollTo().performClick()
        compose.onNodeWithText("Find in Note").performScrollTo().performClick()
        compose.onNodeWithText("Find and Replace").performScrollTo().performClick()
        compose.onNodeWithText("Fold All").performScrollTo().performClick()
        compose.onNodeWithText("Unfold All").performScrollTo().performClick()
        compose.onNodeWithText("Word Count").performScrollTo().performClick()
        compose.onNodeWithText("Pin to Quick Access").performScrollTo().performClick()
        pinned = true
        compose.onNodeWithText("Unpin from Quick Access").performScrollTo().performClick()
        compose.onNodeWithTag("noteMove").performScrollTo().performClick()
        compose.onNodeWithTag("noteTrash").performScrollTo().performClick()
        assertEquals(listOf(CopyFormat.MARKDOWN, CopyFormat.RICH), copies)
        assertEquals(
            listOf("source:true", "source:false", "find", "replace", "foldAll", "unfoldAll", "count", "pin", "pin", "move", "trash"),
            events,
        )
        assertEquals(17, closes)
    }

    /** The editor's tools, Version History and Move to Trash wait for the note to open. */
    @Test
    fun theToolsWaitForTheNote() {
        compose.setContent { PenmossTheme { NoteMenu(open = true, onOpen = {}, ready = false, onPanel = {}) } }
        for (tag in listOf("noteCopyMarkdown", "noteFind", "noteHistory", "noteSource", "noteTrash")) {
            compose.onNode(hasTestTag(tag)).assertIsNotEnabled()
        }
    }

    /** Insert Template…, Extract to New Note… and Merge into Note… (PEN-363, PEN-373), after the tools. */
    @Test
    fun templatesAndNoteComposerFollowTheTools() {
        val events = mutableListOf<String>()
        compose.setContent {
            PenmossTheme {
                NoteMenu(
                    open = true, onOpen = {}, ready = true, onPanel = {}, pinned = false,
                    onInsertTemplate = { events += "template" }, onExtract = { events += "extract" }, onMerge = { events += "merge" },
                )
            }
        }
        val shown = items()
        assertEquals(shown.indexOf("Word Count") + 1, shown.indexOf("Insert Template…"))
        assertEquals(shown.indexOf("Insert Template…") + 1, shown.indexOf("Extract to New Note…"))
        assertEquals(shown.indexOf("Extract to New Note…") + 1, shown.indexOf("Merge into Note…"))
        assertEquals(shown.indexOf("Merge into Note…") + 1, shown.indexOf("Pin to Quick Access"))
        compose.onNodeWithTag("noteInsertTemplate").performScrollTo().performClick()
        compose.onNodeWithTag("noteExtract").performScrollTo().performClick()
        compose.onNodeWithTag("noteMerge").performScrollTo().performClick()
        assertEquals(listOf("template", "extract", "merge"), events)
    }

    /** In the Markdown source, Insert Template… and Extract wait: they act on the note's text. */
    @Test
    fun insertTemplateAndExtractWaitInTheSource() {
        compose.setContent {
            PenmossTheme { NoteMenu(open = true, onOpen = {}, ready = true, onPanel = {}, source = true, onInsertTemplate = {}, onExtract = {}, onMerge = {}) }
        }
        compose.onNode(hasTestTag("noteInsertTemplate")).assertIsNotEnabled()
        compose.onNode(hasTestTag("noteExtract")).assertIsNotEnabled()
    }
}
