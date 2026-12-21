package app.penmoss.search

import app.penmoss.data.OfflineSearch
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.api.SearchFilters
import app.penmoss.engine.search.NoteAliases
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope

/** One search: what was typed, the filters, and the most results to show. */
data class SearchRequest(
    val input: String,
    val filters: SearchFilters = SearchFilters(),
    val limit: Int = OfflineSearch.DEFAULT_LIMIT,
    /** Match Case (PEN-378): words and operator terms match as cased. */
    val matchCase: Boolean = false,
)

/** One result, its matched words marked with U+0002…U+0003. */
data class SearchResult(
    val id: String,
    val title: String,
    /** The title with its matched words marked; blank when nothing in it matched. */
    val titleMarked: String,
    val snippet: String,
    val tags: List<String> = emptyList(),
    val updatedAt: Long = 0,
    /** The note's first line, for a note the phone has no text of yet (unmarked). */
    val excerpt: String = "",
    /** The notebook holding it, by its local id (PEN-218): where it opens. */
    val notebookId: String? = null,
    /** Its notebook's name, shown when the search covered more than one (PEN-218). */
    val notebook: String? = null,
)

/** What a search found, and a notice when the query could not be read (PEN-378). */
data class SearchAnswer(val results: List<SearchResult>, val notice: String? = null)

/** One notebook's search on this phone (PEN-218): its local id, name and index. */
class NotebookSearch(val localId: String, val name: String, val search: suspend (SearchRequest) -> SearchAnswer)

/**
 * One search across every notebook on the phone (PEN-218), as the Mac's `SourcesSearch`: each
 * notebook's own index answers, offline, and the results come grouped by notebook in [notebooks]'
 * order, each naming its notebook when more than one was searched. [notebookId], the Notebook
 * filter, searches that one alone.
 */
suspend fun searchNotebooks(notebooks: List<NotebookSearch>, request: SearchRequest, notebookId: String? = null): SearchAnswer {
    val searched = if (notebookId == null) notebooks else notebooks.filter { it.localId == notebookId }
    val answers = coroutineScope { searched.map { notebook -> async { notebook.search(request) } }.awaitAll() }
    val named = searched.size > 1
    val results = searched.zip(answers).flatMap { (notebook, answer) ->
        answer.results.map { it.copy(notebookId = notebook.localId, notebook = if (named) notebook.name else null) }
    }
    // A query none could read says why once (PEN-378).
    return SearchAnswer(results, answers.firstNotNullOfOrNull { it.notice })
}

/**
 * Search on the phone (T40 P6, FD1–FD4): the phone's own index answers every search, offline too,
 * with the filters. It is the same keyword search as the notebook page's, held to the same order
 * (A462), so the page is never asked as well, and nothing is matched by meaning: a git notebook
 * searches words only (A101). A note whose text the phone has not fetched yet is found by its
 * title and first line.
 */
class SearchService(
    private val local: OfflineSearch,
    /** The notebook's engine page, which reads operators and Match Case (PEN-378). */
    private val page: NotebookApi? = null,
) {
    suspend fun search(request: SearchRequest): List<SearchResult> = answer(request).results

    /**
     * What a search found, and why it found nothing when the query could not be read. A query
     * with an operator, or with Match Case, is read by the engine page's search, as every
     * client's is (PEN-378); words alone by the phone's own index.
     */
    suspend fun answer(request: SearchRequest): SearchAnswer {
        if (page != null && (request.matchCase || NoteAliases.hasOperator(request.input))) {
            val reply = page.searchNotes(
                request.input,
                matchCase = request.matchCase,
                folderId = request.filters.folderId,
                tag = request.filters.tag,
                after = request.filters.updatedAfter,
                limit = request.limit,
            )
            return SearchAnswer(
                reply.results.map {
                    SearchResult(it.id, it.title, it.titleHighlighted, it.snippet, tags = it.tags, updatedAt = it.updatedAt)
                },
                reply.notice,
            )
        }
        return SearchAnswer(
            local.search(request.input, request.filters, request.limit).map {
                SearchResult(it.noteId, it.title, it.titleMarked, it.snippet, updatedAt = it.updatedAt, excerpt = it.excerpt)
            },
        )
    }

    companion object {
        /** A pause in typing this long, and the phone answers (A111): one search per burst of keys. */
        const val TYPING_MS = 60L
    }
}
