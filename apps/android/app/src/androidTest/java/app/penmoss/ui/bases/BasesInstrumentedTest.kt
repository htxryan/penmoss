package app.penmoss.ui.bases

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DeviceGraph
import app.penmoss.analytics.OnScreen
import app.penmoss.engine.settings.SettingKeys
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.CaptureRequest
import app.penmoss.engine.api.PropertyOption
import app.penmoss.engine.git.AddResult
import app.penmoss.git.GitNotebookActivity
import app.penmoss.graph
import app.penmoss.proof.ProofShot
import app.penmoss.ui.MainActivity
import java.io.File
import java.util.UUID
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import org.eclipse.jgit.api.Git
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * PEN-271's Android proof, in the real app on the real engine page: a base of three books shows
 * them as a Table (each property a column, the name fixed), as a Board in lanes by status, and as
 * Cards with a colour for a picture; a cell's option picker sets a book's status; the bar's Filter
 * opens the builder on the view's filter. Run
 * with `task proof:android -- app.penmoss.ui.bases.BasesInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class BasesInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val graph: DeviceGraph get() = context.graph

    @Test
    fun aBaseShowsItsNotesAsATableABoardAndCards() {
        val localId = runBlocking { makeNotebook("Bases Proof ${System.nanoTime()}") }
        val (base, dune) = runBlocking { fill(localId) }

        ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALL_NOTEBOOKS, true)).use {
            instrumentation.runOnMainSync { GitNotebookActivity.open(inFront()!!, localId, note = base) }
            val screen = OnScreen.inFront()
            screen.tagged("baseTable")
            screen.waitFor("the books in the Table") { screen.texts().takeIf { "Dune" in it && "Piranesi" in it && "Overstory" in it } }
            val table = screen.texts()
            for (shown in listOf("Reading List", "Table", "Name", "status", "rating", "Reading", "Finished", "Options")) {
                assertTrue("$shown: $table", shown in table)
            }
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-271-table")

            // Editing: Dune's status, a Select, from its cell's option picker.
            screen.tap("baseCell-$dune-status")
            screen.dialogText("Find or Create an Option")
            // An option no book holds yet, so the tap can only be the picker's.
            screen.dialogTap("Abandoned")
            screen.waitFor("Dune abandoned") { screen.texts().takeIf { "Abandoned" in it && "Reading" !in it } }

            screen.tap("baseView-By Status")
            screen.tagged("baseBoard")
            screen.waitFor("the lanes") { screen.texts().takeIf { "To Read" in it && "Overstory" in it } }
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-271-board")

            screen.tap("baseView-Covers")
            screen.tagged("baseCards")
            screen.waitFor("the cards") { screen.texts().takeIf { "Dune" in it && "No Picture" in it } }
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-271-cards")

            screen.tap("baseView-Table")
            screen.tagged("baseTable")
            screen.tap("baseOptions")
            screen.dialogTap("Filter…")
            screen.dialogText("Filter Applies To")
            screen.dialogText("Add Condition")
            SystemClock.sleep(1_500)
            ProofShot.take()
        }
    }

    /**
     * PEN-278's Android proof: the base's header is docked and compact. The app bar holds New Note
     * beside Base Actions, the row under it the view's stats ("3 Notes · Updated just now") with
     * Options at its end, and the views sit below; there is no foot bar or floating button. Options
     * opens the view's tools, and New Note makes a note in the base. Run with
     * `task proof:android -- app.penmoss.ui.bases.BasesInstrumentedTest#theHeaderIsDockedWithStatsOptionsAndNewNote`.
     */
    @Test
    fun theHeaderIsDockedWithStatsOptionsAndNewNote() {
        val localId = runBlocking { makeNotebook("Header Proof ${System.nanoTime()}") }
        val (base, _) = runBlocking { fill(localId) }

        ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALL_NOTEBOOKS, true)).use {
            instrumentation.runOnMainSync { GitNotebookActivity.open(inFront()!!, localId, note = base) }
            val screen = OnScreen.inFront()
            screen.tagged("baseTable")
            screen.waitFor("the stats") { screen.texts().firstOrNull { it.startsWith("3 Notes") } }
            val shown = screen.texts()
            for (gone in listOf("Filter", "Sort", "Group", "More")) assertTrue("no foot bar ($gone): $shown", gone !in shown)
            assertTrue("Options: $shown", "Options" in shown)
            screen.tagged("baseNewNote")
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-278-header")

            screen.tap("baseOptions")
            for (item in listOf("Filter…", "Sort…", "Group…", "Properties…", "Results…", "View Settings…")) screen.dialogText(item)
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-278-options")
            screen.dialogTap("Sort…")
            screen.dialogText("Add Sort")
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-278-sort")
            screen.dialogTap("Done")

            // New Note, from the app bar: a note in the base's folder, opened.
            screen.tap("baseNewNote")
            screen.waitFor("the new note") { screen.texts().firstOrNull { it.startsWith("New note in") } }
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-278-new-note")
        }
    }

    /**
     * PEN-274's Android proof: Home's ⋯ → New Base… asks for the notes (Every Note), shows their
     * properties, takes a Board with lanes from status and a name, and makes that base; with
     * Settings → Note → Guided New Base off, New Base makes the blank Table at once. Run with
     * `task proof:android -- app.penmoss.ui.bases.BasesInstrumentedTest#guidedNewBaseAsksThenMakesTheBase`.
     */
    @Test
    fun guidedNewBaseAsksThenMakesTheBase() {
        val localId = runBlocking { makeNotebook("New Base Proof ${System.nanoTime()}") }
        runBlocking { books(localId) }

        ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALL_NOTEBOOKS, true)).use {
            instrumentation.runOnMainSync { GitNotebookActivity.open(inFront()!!, localId) }
            val screen = OnScreen.inFront()
            screen.tap("homeMore")
            screen.dialogTap("New Base…")

            // Notes: Every Note, from Home.
            screen.dialogText("In a Folder")
            screen.dialogText("3 notes in this notebook. New notes join it as you make them.")
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-274-notes")

            // Properties: what the books have, each ticked.
            screen.dialogTap("Next")
            screen.dialogText("File Fact · Always shown")
            screen.dialogText("Number · 3 of 3 notes")
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-274-properties")

            // Layout: a Board, its lanes from status.
            screen.dialogTap("Next")
            screen.dialogTap("Board")
            screen.dialogText("Lanes From")
            screen.dialogText("status (To Read, Reading, Finished)")
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-274-layout")

            // Name, and the summary.
            screen.dialogTap("Next")
            screen.dialogText("Every note (3 notes)")
            screen.dialogText("Board, lanes from status")
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-274-name")
            screen.dialogTap("Make Base")

            screen.tagged("baseBoard")
            screen.waitFor("the lanes") { screen.texts().takeIf { "To Read" in it && "Overstory" in it && "All Notes" in it } }
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-274-board")

            // Guided New Base off: back on Home, New Base makes the blank Table at once.
            // As Settings → Note's toggle does: an app setting, the device's (A1014).
            graph.changeSetting(SettingKeys.GUIDED_NEW_BASE, JsonPrimitive(false))
            screen.waitFor("Guided New Base off") { (!graph.settings.value.settings.guidedNewBase).takeIf { it } }
            instrumentation.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
            screen.waitFor("Home") { screen.texts().takeIf { "Inbox" in it && "Filter" !in it } }
            SystemClock.sleep(1_000)
            screen.tap("homeMore")
            screen.dialogText("New Folder")
            screen.dialogTap("New Base")
            screen.tagged("baseTable")
            screen.waitFor("the blank Table") { screen.texts().takeIf { "Table" in it && "Board" !in it } }
            SystemClock.sleep(1_000)
            ProofShot.take()
            // Back to its default, for the tests after.
            graph.changeSetting(SettingKeys.GUIDED_NEW_BASE, null)
        }
    }

    /** Three books with a status (a Select) and a rating. */
    private suspend fun books(localId: String) {
        val api = graph.git.graph(localId).api
        api.setPropertySchema(
            "status",
            "select",
            listOf(PropertyOption("To Read", "blue"), PropertyOption("Reading", "ochre"), PropertyOption("Finished", "moss")),
        )
        for ((title, status, rating) in listOf(listOf("Dune", "Reading", "5"), listOf("Piranesi", "Finished", "4"), listOf("Overstory", "To Read", "3"))) {
            val note = api.capture(CaptureRequest(UUID.randomUUID().toString(), "$title\nA book.", CaptureRequest.INBOX, System.currentTimeMillis())).noteId
            api.setBaseCell(note, "status", JsonPrimitive(status))
            api.setBaseCell(note, "rating", JsonPrimitive(rating.toInt()))
        }
    }

    /** Three books with a status (a Select) and a rating, and a base with a Table, a Board and Cards; the base's id and Dune's. */
    private suspend fun fill(localId: String): Pair<String, String> {
        val api = graph.git.graph(localId).api
        var dune = ""
        api.setPropertySchema(
            "status",
            "select",
            listOf(PropertyOption("To Read", "blue"), PropertyOption("Reading", "ochre"), PropertyOption("Finished", "moss"), PropertyOption("Abandoned", "slate")),
        )
        for ((title, status, rating, cover) in listOf(
            listOf("Dune", "Reading", "5", "#b8862b"),
            listOf("Piranesi", "Finished", "4", ""),
            listOf("Overstory", "To Read", "3", ""),
        )) {
            val note = api.capture(CaptureRequest(UUID.randomUUID().toString(), "$title\nA book.", CaptureRequest.INBOX, System.currentTimeMillis())).noteId
            api.setBaseCell(note, "status", JsonPrimitive(status))
            api.setBaseCell(note, "rating", JsonPrimitive(rating.toInt()))
            if (cover.isNotEmpty()) api.setBaseCell(note, "cover", JsonPrimitive(cover))
            if (title == "Dune") dune = note
        }
        val base = api.createBase(null).id
        api.changeBase(base, BaseChanges.renameBase("Reading List"))
        api.changeBase(base, BaseChanges.setFilterText("all", "Table", "true"))
        api.changeBase(base, BaseChanges.setView("Table", "order", BaseChanges.strings(listOf("file.name", "status", "rating"))))
        api.changeBase(base, BaseChanges.addView("By Status", "kanban"))
        api.changeBase(base, BaseChanges.addView("Covers", "cards"))
        api.changeBase(base, BaseChanges.setSetting("Covers", "image", JsonPrimitive("cover")))
        return base to dune
    }

    /** A new notebook in an empty repository on the phone, as Setting Up makes one. */
    private suspend fun makeNotebook(name: String): String {
        val dir = File(context.cacheDir, "bases-proof-${System.nanoTime()}.git")
        Git.init().setBare(true).setDirectory(dir).setInitialBranch("main").call().close()
        val added = graph.git.add("file://${dir.absolutePath}", null, null, name, null)
        check(added is AddResult.Added && added.created) { "the notebook was not made: $added" }
        return added.notebook.localId
    }

    private fun inFront(): Activity? =
        androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry.getInstance()
            .getActivitiesInStage(androidx.test.runner.lifecycle.Stage.RESUMED).firstOrNull()
}
