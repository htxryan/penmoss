package app.penmoss.analytics

import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch

/**
 * Closing a test's analytics while a flush is storing events (PEN-137). The emulator's
 * LimitsSettingsTest failed the test after it: its harness cancelled the scope and closed the
 * database at once, a flush already inside its insert hit the closed connection ("connection is
 * closed"), and the exception escaped the scope's SupervisorJob into whichever test ran next. A
 * harness waits for its scope's work before it closes the database.
 */
@RunWith(AndroidJUnit4::class)
class AnalyticsCloseTest {
    @Test
    fun closeWaitsForAStoreWriteAlreadyUnderWay() {
        val escaped = CopyOnWriteArrayList<Throwable>()
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { _, error -> escaped += error }
        val stored = CountDownLatch(1)
        try {
            AnalyticsHarness().use { phone ->
                val started = CountDownLatch(1)
                // As a flush's insert does once it has begun: cancelling the scope doesn't stop it.
                phone.scope.launch {
                    withContext(NonCancellable) {
                        started.countDown()
                        Thread.sleep(300)
                        phone.store.counts()
                        stored.countDown()
                    }
                }
                started.await()
            }
            // Anything the close left running would fail here, not in a later test.
            Thread.sleep(500)
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(before)
        }
        assertEquals(emptyList<String>(), escaped.map { it.toString() })
        assertEquals("the write finished before the database closed", 0L, stored.count)
    }
}
