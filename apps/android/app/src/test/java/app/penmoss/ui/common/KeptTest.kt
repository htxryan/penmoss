package app.penmoss.ui.common

import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollToIndex
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** A list under a note is as it was left on the way back: its rows at once, and its place in them. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KeptTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var nav: NavHostController

    @Test
    fun backShowsTheListWhereItWasLeftBeforeItIsReadAgain() {
        val rows = (0 until 200).map { "Row $it" }
        // The second read never answers: what shows on the way back is what was kept.
        val reads = ArrayDeque(listOf(CompletableDeferred(Unit), CompletableDeferred()))
        var saidEmpty = false
        compose.setContent {
            PenmossTheme {
                nav = rememberNavController()
                NavHost(nav, startDestination = "list") {
                    composable("list") {
                        val read = reads.first()
                        val shown by collectKept<List<String>>("rows") {
                            flow {
                                read.await()
                                emitAll(flowOf(rows))
                            }
                        }
                        val list = shown
                        if (list != null && list.isEmpty()) saidEmpty = true
                        if (list != null) {
                            LazyColumn(Modifier.testTag("list")) { items(list, key = { it }) { Text(it) } }
                        }
                    }
                    composable("note") { Text("Note") }
                }
            }
        }
        compose.onNodeWithTag("list").performScrollToIndex(120)
        compose.onNodeWithText("Row 120").assertIsDisplayed()
        reads.removeFirst()
        compose.runOnUiThread { nav.navigate("note") }
        compose.onNodeWithText("Note").assertIsDisplayed()
        compose.runOnUiThread { nav.popBackStack() }
        compose.onNodeWithText("Row 120").assertIsDisplayed()
        assertFalse(saidEmpty)
    }

    @Test
    fun aScreenStillReadingHasNothingToSay() {
        val seen = mutableListOf<List<String>?>()
        val answer = CompletableDeferred<List<String>>()
        compose.setContent {
            val shown by collectKept<List<String>>("rows") { flow { emit(answer.await()) } }
            seen.add(shown)
        }
        compose.waitForIdle()
        assertTrue(seen.all { it == null })
        answer.complete(emptyList())
        compose.waitUntil(5_000) { seen.last() == emptyList<String>() }
    }
}
