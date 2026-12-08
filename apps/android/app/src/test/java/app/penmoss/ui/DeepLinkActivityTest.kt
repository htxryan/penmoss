package app.penmoss.ui

import android.content.Intent
import android.net.Uri
import android.os.Looper
import android.view.View
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.work.Configuration
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import app.penmoss.PenmossApp
import app.penmoss.TestGraphs
import app.penmoss.data.NoteEntity
import app.penmoss.editor.NotePages
import app.penmoss.stopMainScope
import app.penmoss.ui.keys.LauncherAction
import app.penmoss.ui.keys.LauncherShortcuts
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The app's one activity (T59, A1040; PEN-293): the git notebooks on the phone, with no sign-in.
 * The first run asks to add or create a notebook; with one, the app opens on its notes list in the
 * same activity, and All Notebooks lists it. A `penmoss://note/<id>` link (T40 P7, PL5, A476)
 * opens the note in the notebook that holds it, and a launcher shortcut's Today, This week, New
 * note and Search open the Journal notebook, all without a second activity.
 */
@RunWith(AndroidJUnit4::class)
@Config(application = PenmossApp::class)
class DeepLinkActivityTest {
    @get:Rule
    val compose = createEmptyComposeRule()

    private val app: PenmossApp = ApplicationProvider.getApplicationContext()
    private lateinit var graph: app.penmoss.DeviceGraph
    private var scenario: ActivityScenario<MainActivity>? = null

    private val garden = "01JD2Z7Q8R4T6Y8W0E2R4T6YB1"

    @Before
    fun start() {
        TestGraphs.forgetNotebooks(app)
        WorkManagerTestInitHelper.initializeTestWorkManager(app, Configuration.Builder().setExecutor(SynchronousExecutor()).build())
        // A stand-in for the note's page: a link's note opens here, where no WebView runs.
        graph = TestGraphs.app(app, NotePages { context, _, _, _ -> View(context) })
        app.useGraph(graph)
    }

    @After
    fun close() {
        scenario?.close()
        // The app’s work has ended before the database closes, never against a closed pool (A610, A690).
        stopMainScope(graph.scope)
        graph.git.madeGraphs().forEach { it.database.close() }
        graph.database.close()
        TestGraphs.forgetNotebooks(app)
    }

    private fun view(link: String) = Intent(Intent.ACTION_VIEW, Uri.parse(link)).setClass(app, MainActivity::class.java)

    private fun launcher(action: String) = Intent(action).setClassName(app, LauncherShortcuts.ALIAS)

    /** Lets Room, the flows and the screens catch up: Robolectric's looper is paused. */
    private fun settle() {
        repeat(5) {
            shadowOf(Looper.getMainLooper()).idle()
            compose.waitForIdle()
        }
    }

    /** What the activity shows on top, once it has decided: a notebook's screens, or All Notebooks. */
    private fun top(): NotebookStack.Shown {
        var shown: NotebookStack.Shown? = null
        compose.waitUntil(5_000) {
            shadowOf(Looper.getMainLooper()).idle()
            scenario!!.onActivity { shown = it.stack.top }
            shown != null
        }
        return shown!!
    }

    /** Where [intent] asks the app to open, as the activity reads it. */
    private fun openingOf(intent: Intent): MainActivity.Opening? {
        var opening: MainActivity.Opening? = null
        scenario!!.onActivity { opening = runBlocking { it.openingOf(intent) } }
        return opening
    }

    /** No activity but the app's own was started: everything opens in it (PEN-293). */
    private fun noOtherActivity() = assertNull(shadowOf(app).nextStartedActivity)

    private fun shown(text: String, substring: Boolean = false) =
        compose.onAllNodes(hasText(text, substring = substring)).fetchSemanticsNodes().size

    @Test
    fun theFirstRunAsksToAddOrCreateAGitNotebookAndNeverToSignIn() {
        scenario = ActivityScenario.launch(MainActivity::class.java)
        settle()
        // The first run's welcome (A1404 on Android), then Create or Open Notebook.
        compose.waitUntil(5_000) {
            shadowOf(Looper.getMainLooper()).idle()
            compose.onAllNodes(hasTestTag("first-run-welcome")).fetchSemanticsNodes().isNotEmpty()
        }
        assertEquals(1, shown("Welcome to Penmoss"))
        compose.onNode(hasTestTag("first-run-start")).performClick()
        settle()
        compose.onNodeWithTag("first-run-goal").assertExists()
        // No sign-in and no personal notes, anywhere on it.
        assertEquals(0, shown("Sign In", substring = true))
        // (No notebook or notes are named Personal.)
        assertEquals(0, shown("Personal"))
        assertEquals(0, shown("Personal notes", substring = true))
        compose.onNodeWithTag("gitSignIn").assertDoesNotExist()
        compose.onNodeWithTag("signIn").assertDoesNotExist()
    }

    @Test
    fun withAGitNotebookTheAppOpensItsNotesListAndAllNotebooksListsIt() {
        val work = TestGraphs.addNotebook(app, graph, "Work")
        // A plain launch opens the primary notebook's notes list (A1608), in this activity.
        scenario = ActivityScenario.launch(MainActivity::class.java)
        assertEquals(NotebookStack.Shown.Notebook(work), top())
        noOtherActivity()
        // The drawer's All Notebooks lists them, over it.
        scenario!!.onActivity { MainActivity.openAllNotebooks(it) }
        assertEquals(NotebookStack.Shown.Home, top())
        settle()
        compose.waitUntil(5_000) {
            shadowOf(Looper.getMainLooper()).idle()
            compose.onAllNodes(hasTestTag("gitNotebook-$work")).fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithTag("first-run-welcome").assertDoesNotExist()
        // The row itself opens the notebook (PEN-146); its page is under Settings.
        compose.onNode(hasTestTag("gitNotebook-$work")).performScrollTo().assert(hasClickAction())
        assertEquals(0, shown("Sign In", substring = true))
        // Back from All Notebooks returns to the notebook.
        scenario!!.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        assertEquals(NotebookStack.Shown.Notebook(work), top())
        noOtherActivity()
    }

    @Test
    fun aNoteLinkOpensTheNoteInTheNotebookThatHoldsIt() {
        val work = TestGraphs.addNotebook(app, graph, "Work")
        val home = TestGraphs.addNotebook(app, graph, "Home")
        // The note is in Home's Room cache; Work is the Journal notebook.
        runBlocking { graph.git.graph(home).database.notes().insert(NoteEntity(garden, title = "Garden")) }
        scenario = ActivityScenario.launch(view("penmoss://note/$garden"))
        assertEquals(NotebookStack.Shown.Notebook(home), top())
        assertEquals(MainActivity.Opening.Notebook(home, note = garden), openingOf(view("penmoss://note/$garden")))
        assertEquals(work, graph.git.journal())
        noOtherActivity()
    }

    @Test
    fun aNoteLinkInNoNotebookOpensTheJournalNotebookAndWithNoneTheFirstRun() {
        scenario = ActivityScenario.launch(view("penmoss://note/$garden"))
        // With no notebook, the first run.
        assertEquals(NotebookStack.Shown.Home, top())
        val work = TestGraphs.addNotebook(app, graph, "Work")
        scenario!!.onActivity { InstrumentationRegistry.getInstrumentation().callActivityOnNewIntent(it, view("penmoss://note/$garden")) }
        compose.waitUntil(5_000) {
            shadowOf(Looper.getMainLooper()).idle()
            var shown: NotebookStack.Shown? = null
            scenario!!.onActivity { shown = it.stack.top }
            shown == NotebookStack.Shown.Notebook(work)
        }
        assertEquals(MainActivity.Opening.Notebook(work, note = garden), openingOf(view("penmoss://note/$garden")))
        noOtherActivity()
    }

    /**
     * T40 P9 review S5 (A496): Recents reopens a task whose first intent was a link with that same
     * intent, flagged as from history. It was acted on already: the app opens as a launch does.
     */
    @Test
    fun aNoteLinkRecentsReplaysOpensWhereALaunchDoes() {
        val work = TestGraphs.addNotebook(app, graph, "Work")
        val replayed = view("penmoss://note/$garden").addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        scenario = ActivityScenario.launch(replayed)
        assertEquals(NotebookStack.Shown.Notebook(work), top())
        assertNull(openingOf(replayed))
        noOtherActivity()
    }

    @Test
    fun aLauncherShortcutOpensTheJournalNotebookOnItsAction() {
        // With no notebook: the first run, nothing else.
        scenario = ActivityScenario.launch(launcher(LauncherShortcuts.ACTION_TODAY))
        assertEquals(NotebookStack.Shown.Home, top())
        assertNull(openingOf(launcher(LauncherShortcuts.ACTION_TODAY)))
        scenario!!.close()
        val work = TestGraphs.addNotebook(app, graph, "Work")
        scenario = ActivityScenario.launch(launcher(LauncherShortcuts.ACTION_TODAY))
        assertEquals(NotebookStack.Shown.Notebook(work), top())
        assertEquals(MainActivity.Opening.Notebook(work, LauncherAction.Today), openingOf(launcher(LauncherShortcuts.ACTION_TODAY)))
        noOtherActivity()
    }

    /** A capture link sent to the app itself is not a note link: nothing opens (PL5). */
    @Test
    fun anyOtherLinkSentToTheAppOpensNothing() {
        val work = TestGraphs.addNotebook(app, graph, "Work")
        scenario = ActivityScenario.launch(view("penmoss://capture"))
        assertEquals(NotebookStack.Shown.Notebook(work), top())
        assertNull(openingOf(view("penmoss://capture")))
        assertNull(openingOf(view("https://app.penmoss.app/android/callback?code=c&state=s")))
        scenario!!.onActivity { InstrumentationRegistry.getInstrumentation().callActivityOnNewIntent(it, view("https://app.penmoss.app/android/callback?code=c&state=s")) }
        settle()
        assertEquals(NotebookStack.Shown.Notebook(work), top())
        noOtherActivity()
    }
}
