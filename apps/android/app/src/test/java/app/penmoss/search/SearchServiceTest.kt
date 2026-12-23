package app.penmoss.search

import app.penmoss.engine.api.FakeNotebookApi
import app.penmoss.engine.api.NoteSearchReply
import app.penmoss.engine.api.SearchFilters
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Search's answers (T40 P6, FD1–FD4, A1997): every search routes to the notebook's in-process
 * engine page (`NotebookApi.searchNotes`) with all filters, operators and Match Case intact.
 */
class SearchServiceTest {
    private data class RecordedCall(
        val query: String,
        val matchCase: Boolean,
        val folderId: String?,
        val tag: String?,
        val after: Long?,
        val limit: Int,
    )

    private class StubSearchApi(
        private val replyFor: (RecordedCall) -> NoteSearchReply,
    ) : FakeNotebookApi() {
        val calls = mutableListOf<RecordedCall>()

        override suspend fun searchNotes(
            query: String,
            matchCase: Boolean,
            folderId: String?,
            tag: String?,
            after: Long?,
            limit: Int,
        ): NoteSearchReply {
            val call = RecordedCall(query, matchCase, folderId, tag, after, limit)
            calls += call
            return replyFor(call)
        }
    }

    @Test
    fun forwardsPlainQueriesFiltersAndMatchCaseToTheEnginePage() = runTest {
        val api = StubSearchApi { call ->
            NoteSearchReply(
                results = listOf(
                    NoteSearchReply.Hit(
                        id = "a",
                        title = "Otter notes",
                        titleHighlighted = "\u0002Otter\u0003 notes",
                        snippet = "\u0002otters\u0003 by the river",
                        tags = listOf("trip"),
                        updatedAt = 100L,
                    ),
                ),
                notice = if (call.query.startsWith("bad:")) "Unknown operator" else null,
            )
        }
        val service = SearchService(api)

        val filters = SearchFilters(folderId = "f1", tag = "trip", updatedAfter = 150L)
        val answer = service.answer(SearchRequest("otters", filters, limit = 12, matchCase = true))

        assertEquals(
            listOf(RecordedCall("otters", matchCase = true, folderId = "f1", tag = "trip", after = 150L, limit = 12)),
            api.calls,
        )
        assertNull(answer.notice)
        val hit = answer.results.single()
        assertEquals("a", hit.id)
        assertEquals("Otter notes", hit.title)
        assertEquals("\u0002Otter\u0003 notes", hit.titleMarked)
        assertTrue(hit.snippet, hit.snippet.contains("\u0002otters\u0003"))
        assertEquals(listOf("trip"), hit.tags)
        assertEquals(100L, hit.updatedAt)
    }

    @Test
    fun forwardsNoticesAndSkipsBlankQueries() = runTest {
        val api = StubSearchApi { NoteSearchReply(results = emptyList(), notice = "Invalid date") }
        val service = SearchService(api)

        assertEquals(SearchAnswer(emptyList()), service.answer(SearchRequest("   ")))
        assertTrue(api.calls.isEmpty())

        val bad = service.answer(SearchRequest("updated:not-a-date"))
        assertEquals(emptyList<SearchResult>(), bad.results)
        assertEquals("Invalid date", bad.notice)
        assertEquals(1, api.calls.size)
        assertEquals(SearchService.DEFAULT_LIMIT, api.calls.single().limit)
    }

    /** As the Mac's Search: a tag, a folder or a date lists its notes with nothing typed. */
    @Test
    fun filtersAloneListNotes() = runTest {
        val api = StubSearchApi { NoteSearchReply(listOf(NoteSearchReply.Hit("a", "Raised beds"))) }
        val service = SearchService(api)

        val answer = service.answer(SearchRequest("", SearchFilters(tag = "garden")))
        assertEquals(listOf("a"), answer.results.map { it.id })
        assertEquals("garden", api.calls.single().tag)
        assertEquals(SearchService.BROWSE_LIMIT, api.calls.single().limit)
    }

    @Test
    fun searchesAcrossMultipleNotebooksAndNamesEachNotebook() = runTest {
        val personal = SearchService(
            StubSearchApi {
                NoteSearchReply(listOf(NoteSearchReply.Hit("a", "Raised beds", snippet = "\u0002garden\u0003")))
            },
        )
        val work = SearchService(
            StubSearchApi {
                NoteSearchReply(listOf(NoteSearchReply.Hit("b", "Garden roadmap", snippet = "\u0002garden\u0003")))
            },
        )
        val notebooks = listOf(
            NotebookSearch("p", "Personal") { personal.answer(it) },
            NotebookSearch("w", "Work") { work.answer(it) },
        )

        val both = searchNotebooks(notebooks, SearchRequest("garden"))
        assertEquals(listOf("a" to "Personal", "b" to "Work"), both.results.map { it.id to it.notebook })

        val workOnly = searchNotebooks(notebooks, SearchRequest("garden"), notebookId = "w")
        assertEquals(listOf("b" to null), workOnly.results.map { it.id to it.notebook })
    }

    @Test
    fun answersAsSoonAsTypingPausesAndUsesDefaultLimit() {
        assertEquals(60L, SearchService.TYPING_MS)
        assertEquals(30, SearchService.DEFAULT_LIMIT)
    }
}
