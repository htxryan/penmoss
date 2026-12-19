package app.penmoss.ui.common

import app.penmoss.budget
import app.penmoss.data.NoteListRow
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The time to format 5,000 note-list rows before they reach Compose (T32, A285). A wall-clock
 * budget, so it runs alone with the other `*BudgetTest`s (`task android:budgets`), never in the
 * unit run; NoteListScrollTest keeps the structural checks.
 */
class NoteListScrollBudgetTest {
    private val rows = (0 until 5_000).map { i ->
        NoteListRow(
            id = "note-$i",
            title = "Note $i",
            excerpt = "The first line of note $i, long enough to be cut at the edge of the screen like a real one",
            updatedAt = 1_760_000_000_000L - i * 60_000L,
            folderId = null,
            position = "a$i",
        )
    }

    @Test
    fun formatsFiveThousandRowsBeforeTheyReachCompose() {
        val started = System.nanoTime()
        val items = Items.notes(rows, now = 1_760_000_000_000L, zone = ZoneOffset.UTC)
        val ms = (System.nanoTime() - started) / 1_000_000
        assertEquals(5_000, items.size)
        assertEquals("Note 4999", items.last().title)
        // Off the main thread in the app (flowOn(Default)); here only a sanity bound.
        budget("android: note list, format 5,000 rows", ms.toDouble(), 2_000.0)
    }
}
