package app.penmoss.ui.folders

import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.analytics.OnScreen
import app.penmoss.proof.ProofShot
import app.penmoss.ui.common.FolderChoice
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.common.Picked
import app.penmoss.ui.common.SelectionBar
import app.penmoss.ui.trash.NoteActionsSheet
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/**
 * PEN-217's Android proof: a note's long press offers Duplicate, Move to Notebook… and Copy to
 * Notebook… as the Mac's tree menu does; the picker lists the other notebook's top level and
 * folders, with Copy Tags for a copy; a folder's menu and several notes chosen offer the same.
 * Run with `task proof:android -- app.penmoss.ui.folders.TransferInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class TransferInstrumentedTest {
    private val choices = transferChoices(
        "home",
        "Home",
        listOf(FolderChoice(null, Items.TOP_LEVEL, 0), FolderChoice("F1", "Garden", 0), FolderChoice("F2", "Beds", 1, "Garden")),
    )

    @Test
    fun aNoteCopiesToAnotherNotebooksFolderWithCopyTags() {
        var step by mutableStateOf("menu")
        var job by mutableStateOf<TransferJob?>(null)
        val picks = mutableListOf<Triple<String, String?, Boolean>>()
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    PenmossTheme {
                        when (step) {
                            "menu" -> NoteActionsSheet(
                                "Recipe",
                                onRename = {},
                                onMove = {},
                                onTrash = {},
                                onDismiss = {},
                                onDuplicate = {},
                                onTransfer = { move ->
                                    job = TransferJob(listOf("n1"), emptyList(), move, "“Recipe”")
                                    step = "picker"
                                },
                            )
                            "picker" -> TransferPickerSheet(job!!, choices, copyTagsDefault = true, onPick = { localId, folderId, tags ->
                                picks += Triple(localId, folderId, tags)
                                step = "done"
                            }, onDismiss = {})
                            else -> Text(TransferWords.done(false, 1, 0, "Home", 0))
                        }
                    }
                }
            }
            val screen = OnScreen(scenario)
            // The Mac's order: Rename and Duplicate, then Move to Folder…, Move to Notebook… and Copy to Notebook….
            val actions = listOf("Rename", "Duplicate", "Move to Folder…", "Move to Notebook…", "Copy to Notebook…", "Move to Trash")
            val tops = actions.map { action ->
                val bounds = android.graphics.Rect()
                screen.dialogText(action).getBoundsInScreen(bounds)
                bounds.top
            }
            assertEquals(tops.sorted(), tops)
            SystemClock.sleep(1_000)
            ProofShot.take()
            screen.dialogTap("Copy to Notebook…")
            screen.dialogText("Copy “Recipe” to Another Notebook")
            screen.dialogText("Home")
            screen.dialogText("Beds")
            screen.dialogText("Copy Tags")
            SystemClock.sleep(1_000)
            ProofShot.take()
            screen.dialogTap("Beds")
            screen.text("Copied 1 note to “Home”.")
            assertEquals(listOf(Triple("home", "F2", true)), picks)
        }
    }

    @Test
    fun aFolderAndSeveralNotesMoveToAnotherNotebook() {
        val events = mutableListOf<String>()
        var folder by mutableStateOf(true)
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    PenmossTheme {
                        if (folder) {
                            FolderSheet("Plans", onRename = {}, onNewSubfolder = {}, onMove = {}, onDelete = {}, onDismiss = {}, onTransfer = { events += "folder:$it" })
                        } else {
                            SelectionBar(
                                picked = listOf(Picked("n1", "One"), Picked("n2", "Two"), Picked("n3", "Three")),
                                onClose = {},
                                onMove = {},
                                onTrash = {},
                                onRename = {},
                                onTransfer = { events += "notes:$it" },
                            )
                        }
                    }
                }
            }
            val screen = OnScreen(scenario)
            screen.dialogText("Move to Notebook…")
            screen.dialogText("Copy to Notebook…")
            SystemClock.sleep(1_000)
            ProofShot.take()
            screen.dialogTap("Move to Notebook…")
            scenario.onActivity { folder = false }
            screen.tap("selectionMore")
            screen.dialogText("Move 3 Notes to Notebook…")
            screen.dialogText("Copy 3 Notes to Notebook…")
            SystemClock.sleep(1_000)
            ProofShot.take()
            screen.dialogTap("Move 3 Notes to Notebook…")
            assertEquals(listOf("folder:true", "notes:true"), events)
        }
    }
}
