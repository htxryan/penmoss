package app.penmoss.ui.search

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.SearchFilters
import app.penmoss.engine.attempt
import app.penmoss.engine.search.SearchNavCore
import app.penmoss.engine.settings.Bookmark
import app.penmoss.engine.settings.Bookmarks
import app.penmoss.engine.settings.SavedSearchFilters
import app.penmoss.search.NotebookSearch
import app.penmoss.search.SearchAction
import app.penmoss.search.SearchActions
import app.penmoss.search.SearchAnswer
import app.penmoss.search.SearchRequest
import app.penmoss.search.SearchResult
import app.penmoss.search.SearchService
import app.penmoss.search.browsable
import app.penmoss.search.searchNotebooks
import app.penmoss.ui.MainActivity
import app.penmoss.ui.NOTE_ROUTE
import app.penmoss.ui.RootUi
import app.penmoss.ui.SEARCH_ROUTE
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.DateLabels
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.FolderChoice
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.LocalSearchMatch
import app.penmoss.ui.common.LucideAssets
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.PenmossSnackbar
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.byItsWords
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.mark
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.rememberLucideIcons
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.sayNow
import app.penmoss.ui.folders.FolderPickerSheet
import app.penmoss.ui.leave
import app.penmoss.ui.plugins.rememberCommandsOff
import app.penmoss.ui.plugins.rememberPlugins
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The Updated filter's choices, in the web's words (T40 P6, FD3): a label and its days back. */
internal val DATE_RANGES: List<Pair<String, Int?>> = listOf(
    "Any Time" to null,
    "Past Day" to 1,
    "Past Week" to 7,
    "Past Month" to 30,
    "Past Year" to 365,
)

private const val DAY_MS = 86_400_000L

/** The Notebook filter's first choice, in the Mac's words (PEN-218). */
internal const val ALL_NOTEBOOKS = "All Notebooks"

/** The search's filters as the screen shows them: the folder's and tag's names, and the range chosen. */
@Immutable
data class SearchFilterUi(
    val folderId: String? = null,
    val folderName: String? = null,
    val tag: String? = null,
    val range: Int = 0,
    /** Epoch ms, from when the range was chosen (as the web does). */
    val updatedAfter: Long? = null,
    /** The Notebook filter (PEN-218): one notebook's local id and name, or null for All Notebooks. */
    val notebookId: String? = null,
    val notebookName: String? = null,
) {
    fun filters() = SearchFilters(folderId, tag, updatedAfter)

    companion object {
        private fun parts(value: SearchFilterUi): List<Any?> =
            listOf(value.folderId, value.folderName, value.tag, value.range, value.updatedAfter, value.notebookId, value.notebookName)

        private fun of(saved: List<Any?>): SearchFilterUi =
            SearchFilterUi(saved[0] as String?, saved[1] as String?, saved[2] as String?, saved[3] as Int, saved[4] as Long?, saved[5] as String?, saved[6] as String?)

        /** Kept across a rotation (review nit): the chips stay as chosen. */
        val Saver: Saver<SearchFilterUi, Any> = listSaver(save = { parts(it) }, restore = { of(it) })

    }
}

/** What the result list shows: the answer, and whether the next one is on its way. */
@Immutable
data class SearchView(
    val results: List<SearchResult> = emptyList(),
    val searching: Boolean = false,
    /** An answer has come for something typed (none yet: the status says it is searching). */
    val answered: Boolean = false,
    /** Why the query found nothing: one it could not read, such as a regular expression (PEN-378). */
    val notice: String? = null,
    /** What these results answer (the words, the filters): another question's results start at their top. */
    val asked: Any? = null,
)

/** Search's last answer, kept while a result opened from it is in front. */
internal class SearchKept : ViewModel() {
    var view = SearchView()
}

/** The status line under the filters, as the web's (`search-status`). */
internal fun searchStatus(query: String, view: SearchView, filters: SearchFilterUi = SearchFilterUi(), saves: Boolean = false): String {
    val browsing = query.isBlank()
    if (browsing && !filters.filters().browsable) return if (saves) "Type to search every note, or run a saved search." else "Type to search every note."
    if (!view.answered) return if (view.searching) "Searching…" else ""
    val count = view.results.size
    view.notice?.takeIf { count == 0 }?.let { return it }
    if (browsing) {
        // Never a count of more than there is room for.
        if (count >= SearchService.BROWSE_LIMIT) return "The notes edited last"
        return noteCount(count) + filters.tag?.let { " tagged #$it" }.orEmpty()
    }
    return if (count == 0) "No results" else counted(count, "result")
}

/**
 * Every tag a filter can name, nested ones with their parents (`area` for `area/cooking`), A–Z,
 * as the web's tag filter lists its tree.
 */
internal fun tagOptions(tags: Collection<String>): List<String> {
    val out = sortedSetOf<String>()
    for (tag in tags) {
        val levels = tag.split('/')
        for (depth in 1..levels.size) out += levels.take(depth).joinToString("/")
    }
    return out.toList()
}

/**
 * Search (T32; T40 P6, FD1–FD4): the field is the bar; under it the filters (Notebook when the
 * phone has several, PEN-218; Folder, Tag, Updated) as chips, a status line, then the results
 * with the matched words painted as the web marks them. One keyword search (A101): no mode to pick.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SearchScreen(
    query: String,
    onQuery: (String) -> Unit,
    view: SearchView,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    filters: SearchFilterUi = SearchFilterUi(),
    onFilters: (SearchFilterUi) -> Unit = {},
    folderChoices: List<FolderChoice> = emptyList(),
    tags: List<String> = emptyList(),
    /** Every notebook on the phone, by local id and name (PEN-218): Notebook shows with several. */
    notebooks: List<Pair<String, String>> = emptyList(),
    /** Folder's row picked: the filters it makes (by default, a folder of this notebook). */
    onPickFolder: (String?) -> SearchFilterUi = { id -> filters.copy(folderId = id, folderName = folderChoices.firstOrNull { it.id == id && id != null }?.name) },
    /** Notebook picked (null: All Notebooks): the filters it makes. */
    onPickNotebook: (String?) -> SearchFilterUi = { id -> filters.copy(notebookId = id, notebookName = notebooks.firstOrNull { it.first == id }?.second) },
    onNoteLongPress: ((NoteItem) -> Unit)? = null,
    /** Opens a result in its notebook (PEN-218); by default [onOpen] with its id. */
    onOpenResult: ((SearchResult) -> Unit)? = null,
    /** Whether a result's long press offers the note's actions: only this notebook's notes (PEN-218). */
    actsOn: (SearchResult) -> Boolean = { true },
    dateOf: (Long) -> String = { "" },
    now: () -> Long = System::currentTimeMillis,
    /** The Actions section above the notes (T40 P6, FD6): the commands the query finds. */
    actions: List<SearchAction> = emptyList(),
    onAction: (SearchAction) -> Unit = {},
    /** Match Case (PEN-378): words and operator terms match as cased. */
    matchCase: Boolean = false,
    onMatchCase: ((Boolean) -> Unit)? = null,
    /** Whether this search is saved in Quick Access (PEN-378, PEN-370); null hides Save Search. */
    saved: Boolean? = null,
    onSave: () -> Unit = {},
    /** The saved searches, listed while nothing is typed. */
    savedSearches: List<Bookmark.Search> = emptyList(),
    onSavedSearch: (Bookmark.Search) -> Unit = {},
    /** Where what Save Search did is said. */
    snackbar: SnackbarHostState? = null,
) {
    val focus = remember { FocusRequester() }
    val lucide = rememberLucideIcons()
    val keyboard = LocalSoftwareKeyboardController.current
    // The keyboard comes up as Search opens, not over the results on the way back from one.
    var opened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (!opened) attempt { focus.requestFocus() }
        opened = true
    }
    // The best match is the first: rows are kept in place by key, so without this a better one
    // would arrive above the top of the screen, out of sight.
    val list = rememberLazyListState()
    val askedBefore = remember { arrayOf(view.asked) }
    SideEffect {
        if (view.asked != askedBefore[0]) {
            askedBefore[0] = view.asked
            list.requestScrollToItem(0)
        }
    }
    var picking by remember { mutableStateOf<String?>(null) }
    // Something to find: words, or a filter that lists notes on its own, as on the Mac.
    val asking = query.isNotBlank() || filters.filters().browsable
    Scaffold(
        snackbarHost = {
            if (snackbar != null) {
                SnackbarHost(snackbar) { PenmossSnackbar(it) }
            }
        },
        topBar = {
            TopAppBar(
                navigationIcon = { BackButton(onBack) },
                title = {
                    // The field is the bar itself, as in Android's own apps: no box inside the bar (T39).
                    TextField(
                        value = query,
                        onValueChange = onQuery,
                        modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("searchField").typedLength("search", "query", query),
                        placeholder = { Text("Search notes", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        textStyle = LocalTextStyle.current.byItsWords(),
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        // Enter only puts the keyboard away: the answer is already there (A1466).
                        keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
                        trailingIcon = {
                            if (query.isNotEmpty()) {
                                IconButton(onClick = trackedClick("search.clear") {
                                    onQuery("")
                                    runCatching { focus.requestFocus() }
                                }) { Icon(Icons.Default.Close, contentDescription = "Clear") }
                            }
                        },
                        colors = TextFieldDefaults.colors(
                            focusedContainerColor = Color.Transparent,
                            unfocusedContainerColor = Color.Transparent,
                            focusedIndicatorColor = MaterialTheme.colorScheme.primary,
                            unfocusedIndicatorColor = Color.Transparent,
                        ),
                    )
                },
                actions = {
                    if (onMatchCase != null) {
                        IconButton(
                            onClick = trackedClick("search.match-case") { onMatchCase(!matchCase) },
                            modifier = Modifier.testTag("searchMatchCase").semantics {
                                toggleableState = ToggleableState(matchCase)
                            },
                            colors = if (matchCase) {
                                IconButtonDefaults.filledTonalIconButtonColors()
                            } else {
                                IconButtonDefaults.iconButtonColors()
                            },
                        ) {
                            val glyph = lucide?.icon("case-sensitive")
                            if (glyph != null) {
                                Icon(LucideAssets.vector(glyph), contentDescription = "Match Case")
                            } else {
                                Text("Aa", fontWeight = if (matchCase) FontWeight.Bold else null)
                            }
                        }
                    }
                    if (saved != null) {
                        IconButton(
                            onClick = trackedClick("search.save", onSave),
                            enabled = query.isNotBlank(),
                            modifier = Modifier.testTag("searchSave"),
                        ) {
                            val glyph = lucide?.icon(if (saved) "bookmark-check" else "bookmark-plus")
                            val label = if (saved) "Remove Saved Search" else "Save Search…"
                            if (glyph != null) Icon(LucideAssets.vector(glyph), contentDescription = label)
                            else Icon(Icons.Default.Add, contentDescription = label)
                        }
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).imePadding()) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (notebooks.size > 1) {
                    Box {
                        FilterMenuChip(filters.notebookName ?: ALL_NOTEBOOKS, filters.notebookId != null, "notebookFilter", event = "search.filter.notebook") { picking = "notebook" }
                        DropdownMenu(expanded = picking == "notebook", onDismissRequest = { picking = null }) {
                            (listOf<Pair<String?, String>>(null to ALL_NOTEBOOKS) + notebooks).forEach { (id, name) ->
                                DropdownMenuItem(
                                    text = { Text(name, fontWeight = if (id == filters.notebookId) FontWeight.SemiBold else null) },
                                    onClick = trackedClick("search.filter.notebook.choose") {
                                        picking = null
                                        onFilters(onPickNotebook(id))
                                    },
                                    modifier = Modifier.testTag("notebook-${id ?: "all"}"),
                                )
                            }
                        }
                    }
                }
                FilterMenuChip(filters.folderName ?: "All Folders", filters.folderId != null, "folderFilter", event = "search.filter.folder") { picking = "folder" }
                FilterMenuChip(filters.tag?.let { "#$it" } ?: "Any Tag", filters.tag != null, "tagFilter", event = "search.filter.tag") { picking = "tag" }
                Box {
                    FilterMenuChip(DATE_RANGES[filters.range].first, filters.range != 0, "dateFilter", event = "search.filter.date") { picking = "date" }
                    DropdownMenu(expanded = picking == "date", onDismissRequest = { picking = null }) {
                        DATE_RANGES.forEachIndexed { index, (label, days) ->
                            DropdownMenuItem(
                                text = { Text(label) },
                                onClick = trackedClick("search.filter.date.choose") {
                                    picking = null
                                    onFilters(filters.copy(range = index, updatedAfter = days?.let { now() - it * DAY_MS }))
                                },
                                modifier = Modifier.testTag("range-$index"),
                            )
                        }
                    }
                }
            }
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite }.testTag("searchStatus"),
            ) {
                // Searching: a spinner beside the words, which moves nothing (T53 item 2: the bar
                // above pushed the list down and back).
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (view.searching && asking) {
                        CircularProgressIndicator(Modifier.size(12.dp).testTag("searchSpinner"), strokeWidth = 2.dp)
                    }
                    Text(searchStatus(query, view, filters, savedSearches.isNotEmpty()), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (!asking) {
                    Text("Narrow it with path:, tag: or [property].", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (asking && view.answered && !view.searching && view.results.isEmpty() && actions.isEmpty()) {
                EmptyMessage(view.notice ?: if (query.isBlank()) "No notes match these filters" else "No notes match “${query.trim()}”")
            }
            // The last results fade while the answer to what was typed is on its way.
            LazyColumn(Modifier.alpha(if (view.searching && asking) 0.55f else 1f).testTag("searchResults"), state = list) {
                // Nothing typed: the saved searches (PEN-378), as the Mac lists them.
                if (!asking && savedSearches.isNotEmpty()) {
                    item(key = "saved", contentType = "heading") { SearchHeading("Saved Searches") }
                    items(savedSearches, key = { "saved:${it.id}" }, contentType = { "saved" }) { search ->
                        Column(
                            Modifier.fillMaxWidth()
                                .clickable(role = Role.Button, onClickLabel = "Search", onClick = trackedClick("search.saved") { onSavedSearch(search) })
                                .padding(horizontal = 16.dp, vertical = 10.dp)
                                .testTag("savedSearch-${search.id}"),
                        ) {
                            Text(search.name, style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (search.name != search.query) {
                                Text(search.query, style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
                if (actions.isNotEmpty()) {
                    item(key = "actions", contentType = "heading") { SearchHeading("Actions") }
                    items(actions, key = { "action:${it.id}" }, contentType = { "action" }) { action ->
                        Text(
                            action.title,
                            Modifier.fillMaxWidth()
                                .clickable(role = Role.Button, onClickLabel = "Run", onClick = trackedClick("search.action") { onAction(action) })
                                .padding(horizontal = 16.dp, vertical = 12.dp)
                                .testTag("action-${action.id}"),
                            style = MaterialTheme.roles.rowLabel,
                        )
                    }
                    if (view.results.isNotEmpty()) item(key = "notes", contentType = "heading") { SearchHeading("Notes") }
                }
                items(view.results, key = { it.id }, contentType = { "result" }) { result ->
                    SearchResultRow(result, { onOpenResult?.invoke(result) ?: onOpen(result.id) }, onNoteLongPress?.takeIf { actsOn(result) }, dateOf)
                }
            }
        }
    }
    when (picking) {
        "folder" -> FolderPickerSheet(
            title = "Search In",
            // The first choice is the whole vault here, not the top level alone.
            choices = folderChoices.map { if (it.id == null && it.name == Items.TOP_LEVEL) it.copy(name = "All Folders") else it },
            current = filters.folderId,
            onPick = { id ->
                picking = null
                onFilters(onPickFolder(id))
            },
            onDismiss = { picking = null },
            isTop = ::isScopeRow,
        )
        "tag" -> TagFilterSheet(tags, filters.tag, onPick = { tag ->
            picking = null
            onFilters(filters.copy(tag = tag))
        }, onDismiss = { picking = null })
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterMenuChip(label: String, selected: Boolean, tag: String, event: String, onClick: () -> Unit) {
    FilterChip(
        selected = selected,
        onClick = trackedClick(event, onClick),
        label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        trailingIcon = { Icon(Icons.Default.ArrowDropDown, contentDescription = null) },
        modifier = Modifier.testTag(tag),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TagFilterSheet(tags: List<String>, current: String?, onPick: (String?) -> Unit, onDismiss: () -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("tagFilter")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        SheetTitle("Tag")
        LazyColumn(Modifier.fillMaxWidth().testTag("tagChoices")) {
            items(listOf<String?>(null) + tags, key = { it ?: "" }) { tag ->
                val depth = tag?.count { it == '/' } ?: 0
                DropdownMenuItem(
                    text = {
                        Text(
                            tag?.let { "#$it" } ?: "Any Tag",
                            Modifier.padding(start = (depth * 16).dp),
                            fontWeight = if (tag == current) FontWeight.SemiBold else null,
                        )
                    },
                    onClick = trackedClick("search.filter.tag.choose", tracked.done { onPick(tag) }),
                    // Under the sheet's title, as every sheet's rows are.
                    contentPadding = PaddingValues(horizontal = 24.dp),
                    modifier = Modifier.semantics { if (tag == current) contentDescription = "${tag?.let { "#$it" } ?: "Any Tag"}, chosen" },
                )
            }
        }
    }
}

/** Text marked with U+0002…U+0003, the matches painted as the web's `<mark>` (FD1). */
internal fun markedText(text: String, mark: SpanStyle): AnnotatedString = buildAnnotatedString {
    var marking = false
    var start = 0
    for (char in text) {
        when (char) {
            '\u0002' -> {
                marking = true
                start = length
            }
            '\u0003' -> if (marking) {
                if (length > start) addStyle(mark, start, length)
                marking = false
            }
            else -> append(char)
        }
    }
    if (marking && length > start) addStyle(mark, start, length)
}

/** A section's name in the results, as the palette's group headings ("Actions", "Notes"). */
@Composable
private fun SearchHeading(text: String) {
    Text(
        text,
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp).semantics { heading() },
        style = MaterialTheme.roles.listHead,
        color = MaterialTheme.colorScheme.primary,
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SearchResultRow(result: SearchResult, onOpen: () -> Unit, onLongPress: ((NoteItem) -> Unit)?, dateOf: (Long) -> String) {
    val haptics = LocalHapticFeedback.current
    val mark = SpanStyle(background = LocalSearchMatch.current, color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.SemiBold)
    val title = result.title.ifBlank { Items.UNTITLED }
    val item = NoteItem(result.id, title, Items.plainSnippet(result.snippet).ifBlank { result.excerpt }, dateOf(result.updatedAt), result.updatedAt)
    Column(
        Modifier.fillMaxWidth()
            .combinedClickable(
                role = Role.Button,
                onClickLabel = "Open",
                onLongClickLabel = if (onLongPress != null) "Note Actions" else null,
                onLongClick = onLongPress?.let { press ->
                    {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        press(item)
                    }
                },
                onClick = trackedClick("search.result", onOpen),
            )
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .testTag("result-${result.id}"),
    ) {
        Text(
            if (result.titleMarked.isNotEmpty()) markedText(result.titleMarked, mark) else AnnotatedString(title),
            style = MaterialTheme.roles.rowLabel,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        val meta = listOfNotNull(
            // Its notebook first, as the Mac's results name it (PEN-218).
            result.notebook,
            result.tags.takeIf { it.isNotEmpty() }?.joinToString(" ") { "#$it" },
            item.date.takeIf { it.isNotEmpty() },
        )
        if (meta.isNotEmpty()) {
            Text(
                meta.joinToString("  "),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        val body = if (result.snippet.isNotBlank()) markedText(result.snippet, mark) else AnnotatedString(result.excerpt)
        if (body.isNotEmpty()) {
            Text(
                body,
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * Search's route (T40 P6; PEN-218): every notebook's index on the phone answers as soon as typing
 * pauses (A111), offline too, with the filters chosen (kept across a rotation). A result from
 * another notebook opens there ([onOpenElsewhere]).
 */
@Composable
internal fun SearchRoute(
    graph: NotebookGraph,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onLongPress: (NoteItem) -> Unit,
    /** Opened by Ctrl+K (FD6): every action listed before anything is typed, and all that match after. */
    actionsFirst: Boolean = false,
    onAction: (SearchAction) -> Unit = {},
    /** The note Search opened over, whose plugin blocks it offers to insert (PEN-296 T5). */
    overNote: String? = null,
    /** Opens a note of another notebook, by its local id, in that notebook (PEN-218). */
    onOpenElsewhere: (localId: String, noteId: String) -> Unit = { _, id -> onOpen(id) },
    /** A saved search to run, by its bookmark's id (Quick Access, PEN-370). */
    saved: String? = null,
) {
    val bookmarks by remember(graph) { graph.device.settings.map { it.settings.bookmarks }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(graph.device.settings.value.settings.bookmarks)
    val start = remember(saved) {
        saved?.let { id -> Bookmarks.flat(graph.device.settings.value.settings.bookmarks).firstOrNull { it.id == id } }
            as? Bookmark.Search
    }
    var query by rememberSaveable { mutableStateOf(start?.query.orEmpty()) }
    var filters by rememberSaveable(stateSaver = SearchFilterUi.Saver) {
        mutableStateOf(SearchFilterUi(folderId = start?.filters?.folderId, tag = start?.filters?.tag))
    }
    var matchCase by rememberSaveable { mutableStateOf(start?.filters?.matchCase == true) }
    val hub = remember(graph) { runCatching { graph.device.git }.getOrNull() }
    val views by remember(hub) { hub?.list ?: MutableStateFlow(emptyList()) }.collectAsStateWithLifecycle()
    // Every notebook on the phone, in Settings' order; this one alone until the list is read.
    val listed = remember(views, graph) { views.map { it.localId to it.name }.ifEmpty { listOf(graph.localId to graph.name) } }
    // Each notebook's graph: its database is read off the main thread.
    val graphs by produceState(mapOf(graph.localId to graph), listed) {
        value = withContext(Dispatchers.IO) {
            listed.mapNotNull { (id, _) ->
                val each = if (id == graph.localId) graph else attempt { hub?.graph(id) }.getOrNull()
                each?.let { id to it }
            }.toMap()
        }
    }
    val known by remember(graphs, listed) {
        val parts = listed.mapNotNull { (id, name) ->
            graphs[id]?.let { each ->
                // Coalesced while a first fill writes notes many times a second (review nit).
                combine(
                    each.store.folders.observeRootSortMode(),
                    each.store.folders.observeFolders(),
                    each.store.index.observeTagCounts().conflate(),
                    each.store.index.observeTagList(),
                ) { sort, folders, local, tags ->
                    NotebookFolders(id, name, Items.folderChoices(sort, folders), tagOptions(local.map { it.tag } + tags.map { it.name }))
                }
            }
        }
        if (parts.isEmpty()) flowOf(emptyList()) else combine(parts) { it.toList() }
            .conflate().distinctUntilChanged().flowOn(Dispatchers.Default)
    }.collectAsStateWithLifecycle(emptyList())
    val searches = remember(graphs, listed) {
        listed.mapNotNull { (id, name) ->
            graphs[id]?.let { each ->
                val service = SearchService(each.api)
                NotebookSearch(id, name) { service.answer(it) }
            }
        }
    }
    val key = listOf(query, filters, searches, matchCase)
    val kept = viewModel { SearchKept() }
    val view by produceState(kept.view, key) {
        if (query.isBlank() && !filters.filters().browsable) {
            value = SearchView()
            kept.view = value
            return@produceState
        }
        val asked = listOf(query, filters, matchCase)
        // Back from a result, or another notebook's index opened: the answer on screen stays as it
        // is while it is brought up to date.
        if (value.asked != asked) {
            value = value.copy(searching = true)
            delay(SearchService.TYPING_MS)
        }
        val answer = attempt {
            searchNotebooks(searches, SearchRequest(query, filters.filters(), matchCase = matchCase), filters.notebookId)
        }.getOrElse { if (it is CancellationException) throw it else SearchAnswer(emptyList(), it.message) }
        value = SearchView(answer.results, searching = false, answered = true, notice = answer.notice, asked = asked)
        kept.view = value
    }
    // Save Search (PEN-378): this search, its filters and Match Case, as a Quick Access bookmark.
    val savedFilters = SavedSearchFilters(folderId = filters.folderId, tag = filters.tag, matchCase = matchCase)
    val candidate = Bookmark.Search(
        Bookmarks.newId("search"),
        query.trim().take(SearchNavCore.MAX_BOOKMARK_NAME),
        query.trim(),
        savedFilters,
    )
    // Save Search asks for a name (Ryan, PEN-378): the query is the name when none is typed.
    var naming by remember { mutableStateOf(false) }
    val existing = if (query.isBlank()) null else Bookmarks.find(bookmarks, candidate)
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val dates = remember { DateLabels(System.currentTimeMillis(), java.time.ZoneId.systemDefault()) }
    val here = { result: SearchResult -> result.notebookId == null || result.notebookId == graph.localId }
    /** Saves this search under [name] (blank: the query), or removes it when it is saved (null). */
    val keepSearch = { name: String? ->
        val removed = existing
        val named = candidate.copy(name = name?.trim()?.takeIf { it.isNotEmpty() } ?: candidate.name)
        val ok = graph.device.changeBookmarks { list ->
            if (removed != null) Bookmarks.removed(list, removed.id) else Bookmarks.added(list, named)
        }
        val said = when {
            !ok -> "Quick Access is full: it holds ${app.penmoss.engine.search.SearchNavCore.MAX_BOOKMARKS} bookmarks. Remove one to save this search." to
                SnackbarTone.Error
            removed != null -> "Removed from Quick Access." to SnackbarTone.Done
            else -> "Saved to Quick Access." to SnackbarTone.Done
        }
        scope.launch { snackbar.sayNow(Said(said.first, said.second)) }
    }
    if (naming && existing == null && query.isNotBlank()) {
        SaveSearchDialog(query.trim(), onDismiss = { naming = false }) { name ->
            naming = false
            keepSearch(name)
        }
    }
    SearchScreen(
        query = query,
        onQuery = { query = it },
        view = view,
        onBack = onBack,
        onOpen = onOpen,
        filters = filters,
        onFilters = { filters = it },
        folderChoices = searchFolderChoices(known, filters.notebookId),
        tags = searchTags(known, filters.notebookId),
        notebooks = listed,
        onPickFolder = { pickFolder(filters, known, it) },
        onPickNotebook = { chooseNotebook(filters, known, it) },
        onNoteLongPress = onLongPress,
        onOpenResult = { result -> if (here(result)) onOpen(result.id) else onOpenElsewhere(result.notebookId!!, result.id) },
        actsOn = here,
        dateOf = { if (it > 0) dates.label(it) else "" },
        actions = searchActionsFor(query, actionsFirst, rememberBlockActions(graph, overNote), rememberCommandsOff(graph)),
        onAction = onAction,
        matchCase = matchCase,
        onMatchCase = { matchCase = it },
        saved = existing != null,
        onSave = {
            if (existing != null) {
                keepSearch(null)
            } else {
                naming = true
            }
        },
        snackbar = snackbar,
        savedSearches = remember(bookmarks) { Bookmarks.flat(bookmarks).filterIsInstance<Bookmark.Search>() },
        onSavedSearch = { search ->
            query = search.query
            filters = SearchFilterUi(folderId = search.filters.folderId, tag = search.filters.tag)
            matchCase = search.filters.matchCase
        },
    )
}

/**
 * The Actions section for [query] (FD6): the actions it finds, best first, at most
 * [SearchActions.SHOWN] above the notes; opened by Ctrl+K ([actionsFirst]), every action before
 * anything is typed and every match after, as the palette lists commands.
 */
internal fun searchActionsFor(
    query: String,
    actionsFirst: Boolean,
    extra: List<SearchAction> = emptyList(),
    /** The commands of features whose plugin is off (PEN-389), such as Edit Line Symbols. */
    off: Set<String> = emptySet(),
): List<SearchAction> {
    val all = SearchActions.ALL.filter { it.id !in off } + extra
    return when {
        query.isBlank() -> if (actionsFirst) all else emptyList()
        actionsFirst -> SearchActions.matching(query, all)
        else -> SearchActions.matching(query, all).take(SearchActions.SHOWN)
    }
}

/**
 * `Insert: …` for each plugin block on here (PEN-296 T5), while Search is open over a note
 * ([noteId]), as the Mac's palette offers them while a note is edited; none over anything else.
 */
@Composable
internal fun rememberBlockActions(graph: NotebookGraph, noteId: String?): List<SearchAction> {
    if (noteId == null) return emptyList()
    val summary = rememberPlugins(graph).summary ?: return emptyList()
    return summary.plugins
        .filter { it.status == "on" }
        .flatMap { plugin -> plugin.inserts.map { SearchAction(blockActionId(noteId, it.item), it.title) } }
}

/** Search (T32; T40 P6), its results' long press, and its actions ([targets], FD6). */
internal fun NavGraphBuilder.searchRoutes(root: RootUi, targets: ActionTargets) {
    composable(
        SEARCH_ROUTE,
        arguments = listOf(
            navArgument("actions") { type = NavType.BoolType; defaultValue = false },
            navArgument("saved") {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
        ),
    ) { entry ->
        SearchRoute(
            root.graph,
            onBack = { root.nav.leave(entry) },
            root::openNote,
            { root.acting = it },
            actionsFirst = entry.arguments?.getBoolean("actions") == true,
            onAction = { runSearchAction(it.id, targets) },
            overNote = remember(entry) {
                root.nav.previousBackStackEntry
                    ?.takeIf { it.destination.route == NOTE_ROUTE }
                    ?.arguments?.getString("id")
            },
            onOpenElsewhere = { localId, id -> MainActivity.openNotebook(root.context, localId, note = id) },
            saved = entry.arguments?.getString("saved"),
        )
    }
}

/**
 * Save Search's name (Ryan, PEN-378), as the Mac asks for it: the query shows as the field's
 * placeholder, and Save (or Done) with nothing typed keeps it as the name.
 */
@Composable
internal fun SaveSearchDialog(query: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    val tracked = rememberTrackedDialog("saveSearch")
    var text by remember { mutableStateOf("") }
    val save = { tracked.done { onSave(text) }() }
    PenmossDialog(
        title = "Save Search",
        onDismiss = onDismiss,
        clearOfKeyboard = true,
        confirm = { DialogButton("Save", event = "search.save.confirm", onClick = save, modifier = Modifier.testTag("saveSearchSave")) },
        dismiss = { DialogButton("Cancel", event = "search.save.cancel", onClick = onDismiss) },
    ) {
        OutlinedTextField(
            value = text,
            onValueChange = { text = it.replace("\n", " ").take(SearchNavCore.MAX_BOOKMARK_NAME) },
            singleLine = true,
            placeholder = { Text(query, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { save() }),
            modifier = Modifier.fillMaxWidth().testTag("saveSearchName").typedLength("saveSearch", "name", text),
        )
    }
}
