package app.penmoss.ui.note

import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.ScreenTree
import app.penmoss.engine.api.PropertyName
import app.penmoss.engine.bridge.InfoProperty
import app.penmoss.proof.ProofShot
import app.penmoss.ui.common.PenmossTheme
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * PEN-208 T3's Android proof: the Metadata sheet's Properties on a phone, each type with its
 * control in the note's order, as the Mac's section shows them, and a property set from its field
 * showing at once. Run in the factory's proof with
 * `task proof:android -- app.penmoss.ui.note.PropertiesInstrumentedTest`.
 *
 * Reads the screen through Compose's semantics tree, not the Compose test rule: the rule's
 * Espresso link doesn't start on the API 37 emulator (InputManager.getInstance is gone).
 */
@RunWith(AndroidJUnit4::class)
class PropertiesInstrumentedTest {
    @Test
    fun theSectionShowsEachTypeAndFollowsAChange() {
        val properties = mutableStateListOf(
            InfoProperty("author", "text", "Richard Powers", lossy = listOf("number", "checkbox", "date", "datetime")),
            InfoProperty("rating", "number", "4.5", lossy = listOf("checkbox", "date", "datetime")),
            InfoProperty("finished", "checkbox", "true"),
            InfoProperty("started", "date", "2026-11-30"),
            InfoProperty("shelves", "list", "", items = listOf("fiction", "trees")),
        )
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    PenmossTheme(dark = false) {
                        Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding()) {
                            PropertiesSection(
                                PropertiesUi(
                                    properties = properties.toList(),
                                    editable = true,
                                    known = { listOf(PropertyName("status", "text", 4)) },
                                    onSet = { name, type, input, items ->
                                        val at = properties.indexOfFirst { it.name == name }
                                        val next = InfoProperty(name, type, input, items)
                                        if (at >= 0) properties[at] = next else properties += next
                                    },
                                    onRename = { _, _ -> },
                                    onRetype = { _, _ -> },
                                    onRemove = { name -> properties.removeAll { it.name == name } },
                                ),
                            )
                        }
                    }
                }
            }
            val texts = waitFor(scenario) { "Richard Powers" in it && "fiction" in it }
            for (shown in listOf("Properties", "author", "rating", "4.5", "finished", "started", "2026-11-30", "shelves", "fiction", "trees", "Add Property…")) {
                assertTrue("$shown: $texts", shown in texts)
            }
            // A change the page reports shows at once: the list gains an item.
            scenario.onActivity { properties[4] = properties[4].copy(items = listOf("fiction", "trees", "pulitzer")) }
            assertTrue(waitFor(scenario) { "pulitzer" in it }.contains("pulitzer"))
            SystemClock.sleep(1_500)
            ProofShot.take()
        }
    }

    /**
     * PEN-267's Android proof: a Select and a Multi-select show their options as chips; the picker
     * finds, checks and sets one, and Edit Options… lists every option with its notes. Run with
     * `task proof:android -- app.penmoss.ui.note.PropertiesInstrumentedTest`.
     */
    @Test
    fun aSelectPicksAnOptionAndEditOptionsListsThem() {
        val status = app.penmoss.engine.api.PropertySchemaEntry(
            "select",
            listOf(
                app.penmoss.engine.api.PropertyOption("To Read", "slate"),
                app.penmoss.engine.api.PropertyOption("Reading", "blue"),
                app.penmoss.engine.api.PropertyOption("Finished", "moss"),
            ),
        )
        val genres = app.penmoss.engine.api.PropertySchemaEntry(
            "multiselect",
            listOf(app.penmoss.engine.api.PropertyOption("Fiction", "moss"), app.penmoss.engine.api.PropertyOption("Climate", "teal")),
        )
        val properties = mutableStateListOf(
            InfoProperty("status", "text", "To Read"),
            InfoProperty("genres", "list", "", items = listOf("Fiction", "Climate")),
        )
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    PenmossTheme(dark = false) {
                        Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding()) {
                            PropertiesSection(
                                PropertiesUi(
                                    properties = properties.toList(),
                                    editable = true,
                                    known = { emptyList() },
                                    onSet = { name, _, input, items ->
                                        val at = properties.indexOfFirst { it.name == name }
                                        properties[at] = properties[at].copy(text = input, items = items)
                                    },
                                    onRename = { _, _ -> },
                                    onRetype = { _, _ -> },
                                    onRemove = { },
                                    schema = mapOf("status" to status, "genres" to genres),
                                    notebook = "Personal",
                                    uses = { mapOf("To Read" to 3, "Reading" to 1, "Finished" to 2) },
                                ),
                            )
                        }
                    }
                }
            }
            val screen = app.penmoss.analytics.OnScreen(scenario)
            val texts = waitFor(scenario) { "To Read" in it && "Climate" in it }
            for (shown in listOf("status", "To Read", "genres", "Fiction", "Climate")) assertTrue("$shown: $texts", shown in texts)
            // The picker: every option, the chosen one checked; Reading picked shows at once.
            screen.tap("propertyValue-status")
            screen.dialogText("Find or Create an Option")
            screen.dialogText("Finished")
            screen.dialogTap("Reading")
            assertTrue(waitFor(scenario) { "Reading" in it }.contains("Reading"))
            // Edit Options…: each option with how many notes hold it.
            screen.tap("propertyValue-status")
            screen.dialogTap("Edit Options…")
            screen.dialogText("status Options")
            screen.dialogText("3 notes")
            screen.dialogText("Add Option")
            SystemClock.sleep(1_500)
            ProofShot.take()
        }
    }

    /** Every text on screen, the fields' values too (a Text field's is its EditableText). */
    private fun shown(view: android.view.View): List<String> =
        ScreenTree.nodes(view).flatMap { node ->
            node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } +
                listOfNotNull(node.config.getOrNull(SemanticsProperties.EditableText)?.text)
        }

    /** Every text on screen, once [done] holds of them (or after 30 s). */
    private fun waitFor(scenario: ActivityScenario<ComponentActivity>, done: (List<String>) -> Boolean): List<String> {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        var texts = emptyList<String>()
        val deadline = SystemClock.uptimeMillis() + 30_000
        do {
            instrumentation.waitForIdleSync()
            scenario.onActivity { activity -> texts = shown(activity.window.decorView) }
            if (done(texts)) break
            SystemClock.sleep(250)
        } while (SystemClock.uptimeMillis() < deadline)
        return texts
    }
}
