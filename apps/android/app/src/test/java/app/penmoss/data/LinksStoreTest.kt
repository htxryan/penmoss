package app.penmoss.data

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Which notes link to which, on the phone (T40 P7, LK5, A473): filled from `/sync/changes`
 * `links` (D1's index), and from the editor page for a note with edits not sent yet, so the
 * Info sheet's backlinks and the graph work offline and follow the phone's own edits.
 */
@RunWith(AndroidJUnit4::class)
class LinksStoreTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore

    @Before
    fun open() {
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { 1_000 })
    }

    @After
    fun close() = db.close()

    private fun row(id: String, clock: Long, links: List<String>, updatedAt: Long = clock, deleted: Boolean = false) =
        ChangedNote(id, clock, id.replaceFirstChar { it.uppercase() }, "", updatedAt, deleted = deleted, seq = clock, links = links)

    private suspend fun linkingHere(id: String) = store.index.observeBacklinkSources(id).first().map { it.id }

    @Test
    fun theIndexsLinksFillTheTableAndALaterRowReplacesThem() = runTest {
        store.saveChanges(ChangesPage(3, notes = listOf(row("garden", 1, emptyList()), row("beds", 2, emptyList()), row("review", 3, listOf("beds", "garden")))))
        assertEquals(listOf("review"), linkingHere("garden"))
        assertEquals(listOf("beds", "garden"), store.index.linksOf("review"))
        // The review was edited elsewhere: its link to the garden went.
        store.saveChanges(ChangesPage(4, notes = listOf(row("review", 4, listOf("beds")))))
        assertTrue(linkingHere("garden").isEmpty())
        assertEquals(listOf("review"), linkingHere("beds"))
    }

    @Test
    fun aNoteWithEditsNotSentKeepsTheLinksThePageReported() = runTest {
        store.saveChanges(ChangesPage(2, notes = listOf(row("garden", 1, emptyList()), row("review", 2, emptyList()))))
        // Typed here, offline: the page reports the new link, and it shows at once.
        store.editor.addPending("review", "AAA=", null)
        store.index.setOwnLinks("review", listOf("garden", "review"))
        assertEquals(listOf("review"), linkingHere("garden"))
        assertEquals(listOf("garden"), store.index.linksOf("review"))
        // An index row from before those edits does not take the link away.
        store.saveChanges(ChangesPage(3, notes = listOf(row("review", 3, emptyList()))))
        assertEquals(listOf("review"), linkingHere("garden"))
    }

    @Test
    fun linkingNotesAreListedMostRecentlyEditedFirstAndOnlyWhileLive() = runTest {
        store.saveChanges(
            ChangesPage(
                4,
                notes = listOf(
                    row("garden", 1, listOf("garden")),
                    row("old", 2, listOf("garden"), updatedAt = 10),
                    row("new", 3, listOf("garden"), updatedAt = 30),
                    row("bin", 4, listOf("garden"), updatedAt = 20),
                ),
            ),
        )
        // A note never links to itself here; newest first.
        assertEquals(listOf("new", "bin", "old"), linkingHere("garden"))
        // Moved to Trash: the server sends it with no links, and it leaves the list.
        store.saveChanges(ChangesPage(5, notes = listOf(row("bin", 5, emptyList(), updatedAt = 20, deleted = true))))
        assertEquals(listOf("new", "old"), linkingHere("garden"))
    }

    @Test
    fun aPurgedNoteLinksNowhereAndItsBacklinksReadGo() = runTest {
        store.saveChanges(ChangesPage(2, notes = listOf(row("garden", 1, emptyList()), row("review", 2, listOf("garden")))))
        store.index.cacheBacklinks("review", """{"title":"Review"}""")
        store.saveChanges(ChangesPage(3, notes = listOf(ChangedNote("review", 3, purged = true, deleted = true))))
        assertTrue(linkingHere("garden").isEmpty())
        assertTrue(store.index.linksOf("review").isEmpty())
        assertNull(store.index.cachedBacklinks("review"))
    }

    @Test
    fun aPurgedNoteIsLinkedFromNowhere() = runTest {
        // The server turns links to a purged note back into unresolved ones without moving the
        // sources' clocks (review N2): the phone drops them itself, so a daily note made again
        // under the same id shows no backlinks the server no longer resolves.
        store.saveChanges(ChangesPage(2, notes = listOf(row("garden", 1, emptyList()), row("review", 2, listOf("garden")))))
        store.saveChanges(ChangesPage(3, notes = listOf(ChangedNote("garden", 3, purged = true, deleted = true))))
        assertTrue(store.index.linksOf("review").isEmpty())
    }

    @Test
    fun theBacklinksReadAreKeptForOfflineAndReplacedOnEachLoad() = runTest {
        assertNull(store.index.cachedBacklinks("garden"))
        store.index.cacheBacklinks("garden", "first")
        store.index.cacheBacklinks("garden", "second")
        val cached = store.index.cachedBacklinks("garden")!!
        assertEquals("second", cached.json)
        assertEquals(1_000, cached.fetchedAt)
    }

    @Test
    fun theContentStampMovesWithWhatThePageReads() = runTest {
        val before = store.editor.observeContentStamp("garden").first()
        store.editor.addPending("garden", "AAA=", null)
        val after = store.editor.observeContentStamp("garden").first()
        assertTrue(before != after)
    }

    /** `[[Trip]]` written before a note is called Trip (A2007): it links there from when one is. */
    @Test
    fun aLinkWithNoNoteCountsOnceANoteHasItsTitle() = runTest {
        val review = row("review", 1, emptyList()).copy(unresolved = listOf(" Trip to Rome "))
        store.saveChanges(ChangesPage(2, notes = listOf(review, row("garden", 2, emptyList()))))
        assertTrue(linkingHere("garden").isEmpty())
        // The garden is renamed; the review, unchanged, now links to it.
        store.saveChanges(ChangesPage(3, notes = listOf(row("garden", 3, emptyList()).copy(title = "trip to rome"))))
        assertEquals(listOf("review"), linkingHere("garden"))
        // A note edited since with the same title is the one the editor opens.
        store.saveChanges(ChangesPage(4, notes = listOf(row("other", 4, emptyList()).copy(title = "Trip to Rome"))))
        assertTrue(linkingHere("garden").isEmpty())
        assertEquals(listOf("review"), linkingHere("other"))
        // The link was taken out of the review.
        store.saveChanges(ChangesPage(5, notes = listOf(row("review", 5, emptyList()))))
        assertTrue(linkingHere("other").isEmpty())
    }

    @Test
    fun aLinkTypedHereByTitleCountsAtOnceAndGoesWithItsNote() = runTest {
        store.saveChanges(ChangesPage(2, notes = listOf(row("garden", 1, emptyList()), row("review", 2, emptyList()))))
        store.index.setOwnLinks("review", emptyList(), listOf("GARDEN"))
        assertEquals(listOf("review"), linkingHere("garden"))
        store.saveChanges(ChangesPage(3, notes = listOf(ChangedNote("review", 3, purged = true, deleted = true))))
        assertTrue(db.noteLinks().titlesOf("review").isEmpty())
    }

    @Test
    fun aNoteWithNoTitleIsLinkedFromNowhereByIt() = runTest {
        val review = row("review", 1, emptyList()).copy(unresolved = listOf("  "))
        store.saveChanges(ChangesPage(2, notes = listOf(review, row("blank", 2, emptyList()).copy(title = ""))))
        assertTrue(linkingHere("blank").isEmpty())
    }
}
