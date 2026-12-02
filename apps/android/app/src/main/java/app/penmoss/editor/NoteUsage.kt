package app.penmoss.editor

import app.penmoss.analytics.Analytics
import app.penmoss.analytics.ScrollEvents
import app.penmoss.engine.bridge.FromEditor

/**
 * What a note's page says of its use (PEN-177): session detail and its scroll, recorded only
 * while the note screen is resumed, so the note is on screen. A page made again while the screen
 * is behind another (its activity re-made for a change of font size behind Settings) would
 * otherwise record an open and a cursor for a note no one sees.
 */
internal class NoteUsage(private val noteId: String) {
    /** The note's folder, for session detail's `folder` ref; null at the top level. */
    @Volatile
    var folder: String? = null

    private var screenShown = false

    /** The screen was shown at least once: what the page sends as it goes (its last bursts) is kept. */
    private var everShown = false

    /**
     * The page's usage while the screen is not shown, oldest first, each with when it came:
     * recorded once it is, named by the key current when it came (a reset in Settings between).
     */
    private val held = ArrayList<Pair<FromEditor, Long?>>()

    /** The note screen was resumed ([shown]) or paused. Once shown, what the page sent meanwhile is recorded, in order. */
    fun shown(shown: Boolean) {
        val release = synchronized(held) {
            screenShown = shown
            if (!shown) return
            everShown = true
            held.toList().also { held.clear() }
        }
        // A page made again behind another screen starts with its open: that note is shown now,
        // so it and what follows it are named as of now. Otherwise they are what the page sent as
        // it paused, named by the key current when they came.
        val shownNow = (release.firstOrNull()?.first as? FromEditor.Usage)?.name == "open"
        release.forEach { (message, at) -> record(message, if (shownNow) null else at) }
    }

    /** The page's usage: recorded while the screen is shown, held otherwise. */
    fun take(message: FromEditor) {
        synchronized(held) {
            if (!screenShown) {
                // A note open starts the note's shape again: what came before it is moot.
                if (message is FromEditor.Usage && message.name == "open") held.clear()
                if (held.size >= MAX_HELD) held.removeAt(0)
                held += message to Analytics.now()
                return
            }
        }
        record(message)
    }

    /**
     * The screen goes: a page that was shown sends its last bursts as it closes, kept so the
     * replay adds up; one never shown (made again behind another screen) recorded nothing, and
     * what it held goes.
     */
    fun end() {
        val release = synchronized(held) {
            val kept = if (everShown) held.toList() else emptyList()
            held.clear()
            screenShown = false
            kept
        }
        release.forEach { (message, at) -> record(message, at) }
    }

    private fun record(message: FromEditor, heldAt: Long? = null) {
        when (message) {
            is FromEditor.Scroll -> Analytics.record("scroll", "note", ScrollEvents.propsOf(message.position))
            is FromEditor.Usage -> Analytics.recordWithRefs(
                "note",
                message.name,
                message.props,
                mapOf("note" to ("note" to noteId), "folder" to ("folder" to folder)),
                heldAt,
            )
            else -> Unit
        }
    }

    private companion object {
        /** The most usage held while the screen is not shown; the oldest goes first. */
        const val MAX_HELD = 1_000
    }
}
