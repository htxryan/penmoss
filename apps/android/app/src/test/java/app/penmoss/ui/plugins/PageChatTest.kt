package app.penmoss.ui.plugins

import app.penmoss.engine.bridge.CommentAuthor
import app.penmoss.engine.bridge.CommentTarget
import app.penmoss.engine.bridge.CommentThread
import app.penmoss.engine.bridge.ThreadStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A page's Chat (PEN-333): which thread it is, as the Mac's `chatThread` picks it. */
class PageChatTest {
    private val ryan = CommentAuthor(agent = false, label = "Ryan")
    private val claude = CommentTarget(writer = "w", session = "s", label = "Claude Code · pages")

    private fun thread(id: String, created: Long, note: Boolean = true, target: CommentTarget? = claude, status: ThreadStatus = ThreadStatus.OPEN) =
        CommentThread(id, status, quote = "", orphaned = false, range = false, created = created, author = ryan, comments = emptyList(), target = target, note = note)

    @Test
    fun theChatIsTheNewestOpenThreadOnThePageSentToASession() {
        val threads = listOf(
            thread("old", 1),
            thread("new", 3),
            thread("element", 4, note = false),
            thread("nobody", 5, target = null),
            thread("done", 6, status = ThreadStatus.RESOLVED),
        )
        assertEquals("new", chatThread(threads)?.id)
    }

    @Test
    fun withNoneThereIsNoChatYet() {
        assertNull(chatThread(listOf(thread("nobody", 1, target = null))))
    }
}
