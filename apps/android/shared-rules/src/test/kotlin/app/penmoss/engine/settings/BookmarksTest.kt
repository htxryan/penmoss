package app.penmoss.engine.settings

import app.penmoss.engine.search.SearchNavCore
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Quick Access's bookmarks (PEN-370), by core's `quick-access.ts` rules. */
class BookmarksTest {
    private val group = Bookmark.Group("group-1", "Work", listOf(Bookmark.Note("n2"), Bookmark.Folder("folder-1", "f1")))
    private val list = listOf(Bookmark.Note("n1"), group, Bookmark.Search("search-1", "Open tasks", "task-todo:"))

    @Test
    fun keepsTheStoredOrderAndAddsPinnedNotesItLacks() {
        val stored = Bookmarks.toJson(list)
        val shown = Bookmarks.of(stored, listOf("n1", "n2", "n3"))
        assertEquals(list + Bookmark.Note("n3"), shown)
        // A note no longer pinned (unpinned on an older build) is gone, from its group too.
        val unpinned = Bookmarks.of(stored, listOf("n1"))
        assertEquals(listOf("n1"), Bookmarks.notes(unpinned))
        assertEquals(emptyList<Bookmark>(), (unpinned[1] as Bookmark.Group).items.filterIsInstance<Bookmark.Note>())
    }

    @Test
    fun unsetOrUnreadableIsThePinnedNotesAlone() {
        assertEquals(listOf(Bookmark.Note("a"), Bookmark.Note("b")), Bookmarks.of(null, listOf("a", "b")))
        val nested = Json.parseToJsonElement(
            """[{"kind":"group","id":"g","name":"A","items":[{"kind":"group","id":"h","name":"B","items":[]}]}]""",
        )
        assertEquals("Holds a group inside a group", Bookmarks.problem(nested))
        assertEquals(listOf(Bookmark.Note("a")), Bookmarks.of(nested, listOf("a")))
    }

    @Test
    fun roundTripsEveryKind() {
        val all = list + Bookmark.Heading("heading-1", "n1", "Plan") +
            Bookmark.Search("search-2", "Cased", "Mars", SavedSearchFilters(tag = "space", matchCase = true))
        val json = Bookmarks.toJson(all)
        assertNull(Bookmarks.problem(json))
        assertEquals(all, Bookmarks.stored(json))
    }

    @Test
    fun addsOncePerPlaceAndStopsWhenFull() {
        assertEquals(list, Bookmarks.added(list, Bookmark.Folder("folder-2", "f1")))
        val full = (1..SearchNavCore.MAX_BOOKMARKS).map { Bookmark.Note("n$it") }
        assertNull(Bookmarks.added(full, Bookmark.Folder("folder-9", "f9")))
        val into = Bookmarks.added(list, Bookmark.Heading("heading-2", "n1", "Next"), into = "group-1")!!
        assertEquals(3, (into[1] as Bookmark.Group).items.size)
    }

    @Test
    fun removingAGroupKeepsItsBookmarksInItsPlace() {
        assertEquals(
            listOf(Bookmark.Note("n1"), Bookmark.Note("n2"), Bookmark.Folder("folder-1", "f1"), list[2]),
            Bookmarks.removed(list, "group-1"),
        )
    }

    @Test
    fun movesInAndOutOfGroupsButNeverAGroupIntoOne() {
        val moved = Bookmarks.moved(list, "n1", "group-1", 0)
        assertEquals("group-1" to 0, Bookmarks.locate(moved, "n1"))
        val out = Bookmarks.moved(moved, "n1", null, 99)
        assertEquals(null to 2, Bookmarks.locate(out, "n1"))
        val withTwo = list + Bookmark.Group("group-2", "Other", emptyList())
        assertEquals(withTwo, Bookmarks.moved(withTwo, "group-2", "group-1", 0))
    }

    @Test
    fun renamesGroupsAndSearchesAndTogglesNotes() {
        val renamed = Bookmarks.renamed(list, "group-1", "  Projects ")
        assertEquals("Projects", (renamed[1] as Bookmark.Group).name)
        assertEquals(list, Bookmarks.renamed(list, "group-1", "  "))
        assertEquals(listOf("n2"), Bookmarks.notes(Bookmarks.toggledNote(list, "n1")!!))
        assertEquals(listOf("n1", "n2", "n9"), Bookmarks.notes(Bookmarks.toggledNote(list, "n9")!!))
    }

    @Test
    fun writesThePinnedNotesBeside() {
        val (bookmarks, notes) = Bookmarks.settings(list)
        assertEquals(SettingKeys.BOOKMARKS, bookmarks.first)
        assertEquals(SettingKeys.QUICK_ACCESS, notes.first)
        assertEquals("""["n1","n2"]""", notes.second.toString())
    }
}
