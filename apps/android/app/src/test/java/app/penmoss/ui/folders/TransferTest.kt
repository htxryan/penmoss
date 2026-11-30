package app.penmoss.ui.folders

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onAllNodesWithText
import app.penmoss.ui.common.FolderChoice
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.common.Picked
import app.penmoss.ui.common.SelectionBar
import app.penmoss.ui.trash.NoteActionsSheet
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Duplicate, Move to Notebook… and Copy to Notebook… on the phone (PEN-217), in the Mac's words. */
@RunWith(RobolectricTestRunner::class)
class TransferTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun theWordsAreTheMacs() {
        assertEquals("Move to Notebook…", TransferWords.menu(move = true))
        assertEquals("Copy to Notebook…", TransferWords.menu(move = false))
        assertEquals("Move 3 Notes to Notebook…", TransferWords.menu(move = true, "3 Notes"))
        assertEquals("Copy “Recipe” to Another Notebook", TransferWords.pickerTitle(move = false, "“Recipe”"))
        assertEquals("Moved 1 note to “Home”.", TransferWords.done(true, 1, 0, "Home", 0))
        assertEquals("Copied 3 notes and 2 folders to “Home”. One file could not be copied.", TransferWords.done(false, 3, 2, "Home", 1))
        assertEquals("Copied 1 folder to “Home”. 2 files could not be copied.", TransferWords.done(false, 0, 1, "Home", 2))
    }

    @Test
    fun aMoveTrashesTheBundlesNotesAndItsTopFolders() {
        val bundle = Json.parseToJsonElement(
            """{"folders":[{"id":"F1","name":"Home","parent":null,"sortMode":"manual"},{"id":"F2","name":"Rooms","parent":"F1","sortMode":"manual"}],
               "notes":[{"id":"N1","title":"Plan","parent":"F1","state":""},{"id":"N2","title":"Kitchen","parent":"F2","state":""}],
               "files":{},"missingFiles":0}""",
        ).jsonObject
        assertEquals(listOf("N1", "N2") to listOf("F1"), bundleItems(bundle))
    }

    @Test
    fun thePickerListsEachOtherNotebookAndItsFoldersAndAskedCopyTags() {
        val choices = transferChoices(
            "home",
            "Home",
            listOf(FolderChoice(null, Items.TOP_LEVEL, 0), FolderChoice("F1", "Garden", 0), FolderChoice("F2", "Beds", 1, "Garden")),
        )
        val picks = mutableListOf<Triple<String, String?, Boolean>>()
        compose.setContent {
            PenmossTheme {
                TransferPickerSheet(
                    TransferJob(listOf("n1"), emptyList(), move = false, what = "“Recipe”"),
                    choices,
                    copyTagsDefault = true,
                    onPick = { localId, folderId, tags -> picks += Triple(localId, folderId, tags) },
                    onDismiss = {},
                )
            }
        }
        compose.onNodeWithText("Copy “Recipe” to Another Notebook").assertIsDisplayed()
        // The notebook's top level is named for the notebook.
        compose.onNodeWithTag("folderChoice:home:").assertIsDisplayed()
        compose.onNodeWithText("Home").assertIsDisplayed()
        compose.onNodeWithTag("copyTags").assertIsOn().performClick()
        compose.onNodeWithTag("copyTags").assertIsOff()
        compose.onNodeWithTag("folderChoice:home:F2").performClick()
        assertEquals(listOf(Triple("home", "F2", false)), picks)
    }

    @Test
    fun aMoveAsksNoCopyTagsAndAlwaysTakesThem() {
        val picks = mutableListOf<Boolean>()
        compose.setContent {
            PenmossTheme {
                TransferPickerSheet(
                    TransferJob(emptyList(), listOf("F9"), move = true, what = "“Plans”"),
                    transferChoices("home", "Home", listOf(FolderChoice(null, Items.TOP_LEVEL, 0))),
                    copyTagsDefault = false,
                    onPick = { _, _, tags -> picks += tags },
                    onDismiss = {},
                )
            }
        }
        compose.onAllNodesWithTag("copyTags").assertCountEquals(0)
        compose.onNodeWithTag("folderChoice:home:").performClick()
        assertEquals(listOf(true), picks)
    }

    @Test
    fun aNotesMenuOffersDuplicateAndTheTransfersOnlyWithAnotherNotebook() {
        val events = mutableListOf<String>()
        compose.setContent {
            PenmossTheme {
                NoteActionsSheet(
                    "Recipe",
                    onRename = { events += "rename" },
                    onMove = { events += "move" },
                    onTrash = { events += "trash" },
                    onDismiss = {},
                    onDuplicate = { events += "duplicate" },
                    onTransfer = { move -> events += if (move) "moveToNotebook" else "copyToNotebook" },
                )
            }
        }
        compose.onNodeWithText("Move to Notebook…").assertIsDisplayed()
        compose.onNodeWithText("Copy to Notebook…").assertIsDisplayed()
        for (tag in listOf("noteAction-duplicate", "noteAction-moveToNotebook", "noteAction-copyToNotebook")) {
            compose.onNodeWithTag(tag).performClick()
        }
        assertEquals(listOf("duplicate", "moveToNotebook", "copyToNotebook"), events)
    }

    @Test
    fun withNoOtherNotebookTheMenusOfferNoTransfer() {
        compose.setContent {
            PenmossTheme {
                NoteActionsSheet("Recipe", onRename = {}, onMove = {}, onTrash = {}, onDismiss = {}, onDuplicate = {})
            }
        }
        compose.onAllNodesWithText("Move to Notebook…").assertCountEquals(0)
        compose.onNodeWithTag("noteAction-duplicate").assertIsDisplayed()
    }

    @Test
    fun aFoldersMenuMovesAndCopiesItToAnotherNotebook() {
        val events = mutableListOf<Boolean>()
        compose.setContent {
            PenmossTheme {
                FolderSheet("Plans", onRename = {}, onNewSubfolder = {}, onMove = {}, onDelete = {}, onDismiss = {}, onTransfer = { events += it })
            }
        }
        compose.onNodeWithTag("folderAction-moveToNotebook").performClick()
        compose.onNodeWithTag("folderAction-copyToNotebook").performClick()
        assertEquals(listOf(true, false), events)
    }

    @Test
    fun severalNotesChosenMoveOrCopyToAnotherNotebook() {
        val events = mutableListOf<Boolean>()
        compose.setContent {
            PenmossTheme {
                SelectionBar(
                    picked = listOf(Picked("n1", "One"), Picked("n2", "Two"), Picked("n3", "Three")),
                    onClose = {},
                    onMove = {},
                    onTrash = {},
                    onRename = {},
                    onTransfer = { events += it },
                )
            }
        }
        compose.onNodeWithTag("selectionMore").performClick()
        compose.onNodeWithText("Move 3 Notes to Notebook…").performClick()
        compose.onNodeWithTag("selectionMore").performClick()
        compose.onNodeWithText("Copy 3 Notes to Notebook…").performClick()
        // Rename and Duplicate are for one note.
        compose.onNodeWithTag("selectionMore").performClick()
        compose.onAllNodesWithTag("selectionRename").assertCountEquals(0)
        compose.onAllNodesWithTag("selectionDuplicate").assertCountEquals(0)
        assertEquals(listOf(true, false), events)
    }
}
