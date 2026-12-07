package app.penmoss

import android.os.StrictMode
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Debug builds' StrictMode (PEN-292): the main thread's disk reads and writes are logged, and
 * handed to whoever listens, so an instrumented test can fail on one that happens while a sync
 * runs. Release builds never install it.
 */
object DebugStrictMode {
    /** Told of each violation on the main thread, with its stack, on a thread of its own. */
    fun interface Listener {
        fun violation(violation: Throwable)
    }

    private val listeners = CopyOnWriteArrayList<Listener>()

    fun install() {
        StrictMode.setThreadPolicy(
            StrictMode.ThreadPolicy.Builder()
                .detectDiskReads()
                .detectDiskWrites()
                .penaltyLog()
                .penaltyListener(Executors.newSingleThreadExecutor()) { violation -> listeners.forEach { it.violation(violation) } }
                .build(),
        )
    }

    /** Listens until the returned handle is closed. */
    fun listen(listener: Listener): AutoCloseable {
        listeners += listener
        return AutoCloseable { listeners -= listener }
    }
}
