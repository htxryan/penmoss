package app.penmoss.ui.common

import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** A few frames, for the change to be composed: far less than the sheet's wait. */
private const val SETTLE_MS = 100L

/** A sheet opens once its list is read, so it never grows while it slides up (PEN-429). */
@RunWith(AndroidJUnit4::class)
class SheetOpensTest {
    @get:Rule
    val compose = createComposeRule()

    private var ready by mutableStateOf(false)

    private fun show() {
        compose.mainClock.autoAdvance = false
        compose.setContent { if (sheetOpens(ready)) Text(if (ready) "The list" else "Reading…") }
    }

    /** The list arrives; with the clock held, the change has to be handed to the composition. */
    private fun read() {
        compose.runOnUiThread {
            ready = true
            Snapshot.sendApplyNotifications()
        }
        compose.mainClock.advanceTimeBy(SETTLE_MS)
    }

    @Test
    fun waitsForTheListThenOpensWithIt() {
        show()
        compose.mainClock.advanceTimeBy(SHEET_WAIT_MS / 2)
        compose.onNodeWithText("Reading…").assertDoesNotExist()
        read()
        compose.onNodeWithText("The list").assertExists()
    }

    @Test
    fun opensWithoutTheListWhenItIsSlow() {
        show()
        compose.mainClock.advanceTimeBy(SHEET_WAIT_MS + 100)
        compose.onNodeWithText("Reading…").assertExists()
        read()
        compose.onNodeWithText("The list").assertExists()
    }
}
