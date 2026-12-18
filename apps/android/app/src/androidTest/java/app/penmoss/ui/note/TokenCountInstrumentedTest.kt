package app.penmoss.ui.note

import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.Modifier
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.analytics.OnScreen
import app.penmoss.analytics.texts
import app.penmoss.editor.NoteCounts
import app.penmoss.engine.bridge.NoteFieldValue
import app.penmoss.proof.ProofShot
import app.penmoss.ui.common.PenmossTheme
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * PEN-389's Android proof: with the Token Count plugin on, the note's Metadata shows Token Count
 * under Length, as the page's plugin frame counted it, as the Mac's Metadata tab does. Run with
 * `task proof:android -- app.penmoss.ui.note.TokenCountInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class TokenCountInstrumentedTest {
    @Test
    fun tokenCountFollowsLength() {
        val now = System.currentTimeMillis()
        val counts = NoteCounts(20, 104, 1, null, listOf(NoteFieldValue("Token Count", "39 tokens")))
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    PenmossTheme {
                        Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).statusBarsPadding()) {
                            InfoSheet(
                                noteId = "01MA42E74ZHBX6EWDA2Y9E4FTZ",
                                rows = infoRows(listOf("Plans"), null, now, now, counts = counts),
                                tags = emptyList(),
                                canTag = false,
                                fields = emptyList(),
                                backlinks = null,
                                titleOf = { null },
                                onTags = {},
                                onOpen = {},
                                onDismiss = {},
                                now = now,
                                embedded = true,
                            )
                        }
                    }
                }
            }
            val screen = OnScreen(scenario)
            val label = screen.text("Token Count")
            val value = screen.text("39 tokens")
            val length = screen.text("20 words · 104 characters · 1 min read")
            assertTrue(label.texts().isNotEmpty() && value.texts().isNotEmpty())
            // Under Length, as the Mac lists it after the note's own counts.
            assertTrue(length.boundsInWindow.bottom <= label.boundsInWindow.top)
            SystemClock.sleep(2_000)
            ProofShot.take()
        }
    }
}
