package app.penmoss.data

import org.junit.Assert.assertEquals
import org.junit.Test

/** How often a list is read again while its table keeps changing ([ReadPace]). */
class ReadPaceTest {
    @Test
    fun readsLessOftenWhileChangesKeepComingAndSoonAgainOnceTheyStop() {
        val pace = ReadPace(250)
        assertEquals(250, pace.pause(readMs = 5, waiting = false))
        assertEquals(listOf(500L, 1_000L, 2_000L, 2_000L), List(4) { pace.pause(readMs = 5, waiting = true) })
        // A quiet pause, then one change: read at once, and again soon.
        assertEquals(250, pace.pause(readMs = 5, waiting = false))
    }

    @Test
    fun aSlowReadPausesFourTimesItsOwnTime() {
        assertEquals(4_000, ReadPace(250).pause(readMs = 1_000, waiting = true))
    }
}
