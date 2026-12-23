package app.penmoss.ui.note

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PlainTooltip
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TooltipAnchorPosition
import androidx.compose.material3.TooltipBox
import androidx.compose.material3.TooltipDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTooltipState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.data.BacklinkSource
import app.penmoss.data.NoteStore
import app.penmoss.editor.NoteCounts
import app.penmoss.editor.OutgoingState
import app.penmoss.engine.api.AiNoteStatus
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.BacklinksReply
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.InfoField
import app.penmoss.engine.notes.BacklinkLists
import app.penmoss.engine.notes.Backlinks
import app.penmoss.engine.notes.ContextPart
import app.penmoss.engine.notes.LinkedNote
import app.penmoss.engine.notes.UnlinkedNote
import app.penmoss.ui.common.FilledTonalButton
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.KeyChip
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.SQUARE
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.shortDay
import app.penmoss.ui.common.shortWhen
import app.penmoss.ui.settings.Segments
import app.penmoss.ui.settings.SettingsIcons
import java.io.IOException
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/*
 * The note's Info sheet on the phone (T40 P7, NT23, LK5, LK6; A474, A475): the web's Info panel
 * (`apps/web/src/notes/NoteInfo.tsx`) as a bottom sheet, adapted because a side panel does not
 * fit a phone. Its details, its tags, its frontmatter as the page reads it from the note's own
 * document, then the backlinks and unlinked mentions in the web's words. Counts and the save
 * status are P8's (NT24): the top bar's sync icon has the save status already.
 */

/**
 * The label a periodic note carries at the top of Info (T42, A572; T40 NT27, A653), as the web's
 * `kindLabel`: "Daily note" or "Weekly note". An ordinary note, or an unknown kind, has none.
 */
internal fun kindLabel(kind: String?): String? = when (kind) {
    "daily" -> "Daily note"
    "weekly" -> "Weekly note"
    else -> null
}

/** Info's label for a periodic note, with its period, or null for any other note. */
data class InfoKind(val label: String, val period: String?)

internal fun infoKind(info: FromEditor.NoteInfo?): InfoKind? = kindLabel(info?.kind)?.let { InfoKind(it, info?.period) }

/** One row of the sheet's details: a label and what it says. */
data class InfoRow(val label: String, val value: String)

/**
 * When frontmatter `created` (with its offset) was, in this phone's words, or the day alone for a
 * daily or weekly note, whose `created` has no time; as core's `createdWhen`.
 */
internal fun createdLabel(iso: String?, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
    if (iso.isNullOrBlank()) return "Unknown"
    val day = runCatching { LocalDate.parse(iso) }.getOrNull()
    val time = runCatching { OffsetDateTime.parse(iso).toInstant().toEpochMilli() }.getOrNull()
    return when {
        day != null -> shortDay(day.atStartOfDay(zone).toInstant().toEpochMilli(), now, zone)
        time != null -> shortWhen(time, now, zone)
        else -> iso
    }
}

/**
 * The details as the web's Info panel lists them: folder, created, edited, saved and length (a
 * git notebook has no Notebook row, A912). [saved] is the note's sync state, in
 * the top bar's sync icon's words (NT24); [counts] the page's (T40 P8), an ellipsis until it has
 * counted.
 */
internal fun infoRows(
    folders: List<String>,
    info: FromEditor.NoteInfo?,
    editedAt: Long?,
    now: Long = System.currentTimeMillis(),
    saved: NoteSync? = null,
    counts: NoteCounts? = null,
): List<InfoRow> {
    // No Kind row: a periodic note's label is at the top of the sheet (A572, A653).
    return listOfNotNull(
        InfoRow("Folder", if (folders.isEmpty()) "Top level" else folders.joinToString(" / ")),
        InfoRow("Created", if (info == null) "…" else createdLabel(info.created, now)),
        InfoRow("Edited", if (editedAt == null || editedAt == 0L) "—" else shortWhen(editedAt, now)),
        InfoRow("Saved", saved?.label ?: "…"),
        InfoRow("Length", counts?.label ?: "…"),
    ) + counts?.fields.orEmpty().map { InfoRow(it.title, it.text) } // Token Count's (PEN-389)
}

/**
 * The note's inline `#tags` (A502, A656): those [all] has (Room's, frontmatter and inline) that
 * its frontmatter does not ([frontmatter], the page's; null until it says, and then none), A–Z.
 * The sheet lists them apart, "In the text", as the body holds them.
 */
internal fun inlineTags(all: List<String>, frontmatter: List<String>?): List<String> {
    if (frontmatter == null) return emptyList()
    val own = frontmatter.toSet()
    return all.filter { it !in own }.distinct().sorted()
}

/** What the sheet says under Tags about the inline ones, as the web's panel; null with none. */
internal fun inlineTagsLine(inline: List<String>): String? =
    if (inline.isEmpty()) null else "In the text: " + inline.joinToString(" ") { "#$it" }

/** Where the backlinks came from, which the sheet says under its heading. */
enum class BacklinksSource {
    /** Read from the engine just now. */
    ENGINE,

    /** Offline: the last answer read, with this phone's own links laid over it. */
    CACHED,

    /** Offline, nothing read before: this phone's links only, no text around them or mentions. */
    LOCAL,
}

/** What the sheet's Backlinks section shows (T40 P7, LK5, LK6). */
data class BacklinksView(
    val linked: List<LinkedNote>,
    val unlinked: List<UnlinkedNote>,
    val source: BacklinksSource,
    /** When [BacklinksSource.CACHED] was read. */
    val readAt: Long? = null,
)

/**
 * The engine's lists (fresh or cached) with this phone's own links laid over them: a note linking here that the index has
 * not seen yet (made or edited on this phone, or not indexed) is listed by its title, with no
 * text around it, and drops out of the unlinked mentions. A [recent] note (edited here, its
 * edits not indexed yet) is taken from Room alone: listed by the engine but no longer linking
 * here in Room, it leaves the list (T40 P7 review S3). Most recently edited first.
 */
internal fun backlinksView(
    answer: BacklinkLists?,
    local: List<BacklinkSource>,
    source: BacklinksSource,
    readAt: Long? = null,
    recent: Set<String> = emptySet(),
): BacklinksView {
    val localIds = local.mapTo(HashSet()) { it.id }
    val listed = answer?.linked.orEmpty().filter { it.id !in recent || it.id in localIds }
    val known = listed.mapTo(HashSet()) { it.id }
    val fresh = local.filter { it.id !in known }.map { LinkedNote(it.id, it.title, it.updatedAt, emptyList()) }
    val updatedAt = local.associate { it.id to it.updatedAt }
    val linked = (listed + fresh).sortedByDescending { updatedAt[it.id] ?: it.updatedAt }
    val linkedIds = linked.mapTo(HashSet()) { it.id }
    val unlinked = answer?.unlinked.orEmpty().filter { it.id !in linkedIds }
    return BacklinksView(linked, unlinked, source, readAt)
}

/** The Backlinks section's state: [view] is null until something is known. */
data class BacklinksUi(val loading: Boolean = true, val view: BacklinksView? = null)

/**
 * Loads the open note's backlinks (LK5, LK6): from the engine with the title as
 * the phone has it, cached in Room for offline; offline, the last answer read, else this
 * phone's links alone. The phone's own links ([local]) are laid over whichever it is.
 */
class BacklinksModel(
    private val noteId: String,
    private val store: NoteStore,
    private val api: NotebookApi,
    private val scope: CoroutineScope,
) {
    private val state = MutableStateFlow(BacklinksUi())
    private var read: Pair<BacklinkLists, BacklinksSource>? = null
    private var readAt: Long? = null
    private var local: List<BacklinkSource> = emptyList()
    private var recent: Set<String> = emptySet()
    private var loading: Job? = null

    val ui: StateFlow<BacklinksUi> = state

    /**
     * This phone's notes linking here, from Room (offline too): laid over the engine's lists.
     * [recent] are the notes edited here that the index may not have yet: Room alone says
     * whether they link here.
     */
    fun localChanged(sources: List<BacklinkSource>, recent: Set<String> = this.recent) {
        local = sources
        this.recent = recent
        publish()
    }

    /** Reads the lists again for [title], the note's title as the phone has it. */
    fun load(title: String) {
        loading?.cancel()
        loading = scope.launch {
            state.update { it.copy(loading = true) }
            // The last answer read shows at once (PEN-337), while the lists are read again.
            if (read == null) {
                val cached = attempt { store.index.cachedBacklinks(noteId) }.getOrNull()
                val reply = cached?.let { row ->
                    attempt { PenmossJson.decodeFromString(BacklinksReply.serializer(), row.json) }.getOrNull()
                }
                if (reply != null) {
                    read = Backlinks.lists(reply) to BacklinksSource.ENGINE
                    publish()
                }
            }
            try {
                val reply = api.backlinks(noteId, title)
                attempt { store.index.cacheBacklinks(noteId, PenmossJson.encodeToString(BacklinksReply.serializer(), reply)) }
                read = Backlinks.lists(reply) to BacklinksSource.ENGINE
                readAt = null
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (error !is IOException && error !is ApiException) throw error
                val cached = attempt { store.index.cachedBacklinks(noteId) }.getOrNull()
                val reply = cached?.let { row ->
                    attempt { PenmossJson.decodeFromString(BacklinksReply.serializer(), row.json) }.getOrNull()
                }
                if (reply != null) {
                    read = Backlinks.lists(reply) to BacklinksSource.CACHED
                    readAt = cached.fetchedAt
                } else if (read == null) {
                    readAt = null
                }
            }
            state.update { it.copy(loading = false) }
            publish()
        }
    }

    private fun publish() {
        val current = read
        val view = backlinksView(current?.first, local, current?.second ?: BacklinksSource.LOCAL, readAt, recent)
        state.update { it.copy(view = if (current == null && it.loading && local.isEmpty()) null else view) }
    }
}

/** What the sheet says under Backlinks about where they came from; null when they are the engine's. */
internal fun backlinksNote(view: BacklinksView?, now: Long = System.currentTimeMillis()): String? = when (view?.source) {
    null, BacklinksSource.ENGINE -> null
    BacklinksSource.CACHED -> "As of ${shortWhen(view.readAt, now)}, with this phone’s own links"
    BacklinksSource.LOCAL -> "From this phone only, without the text around each link or unlinked mentions."
}

/** The Info item in the note's top bar (NT23): the count of notes linking here as its badge. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun InfoButton(linked: Int, onClick: () -> Unit) {
    val description = when (linked) {
        0 -> "Info"
        else -> "Info, linked from ${noteCount(linked)}"
    }
    // Its name on a long press (T51, A936); it opens the note panel's Metadata tab.
    TooltipBox(
        positionProvider = TooltipDefaults.rememberTooltipPositionProvider(TooltipAnchorPosition.Below),
        tooltip = { PlainTooltip { Text("Info") } },
        state = rememberTooltipState(),
    ) {
        IconButton(onClick = trackedClick("note.info", onClick), modifier = Modifier.testTag("noteInfo").semantics { contentDescription = description }) {
            BadgedBox(badge = { if (linked > 0) Badge { Text(if (linked > 99) "99+" else linked.toString()) } }) {
                Icon(SettingsIcons.Info, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/**
 * The Info sheet (NT23): half height first, dragged to full. [titleOf] gives a linked note's
 * current title, for the links in the text around each backlink; [onOpen] opens a note (the
 * sheet closes first).
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun InfoSheet(
    noteId: String,
    rows: List<InfoRow>,
    tags: List<String>?,
    canTag: Boolean,
    fields: List<InfoField>?,
    /** The notes linking here; null leaves them out (the panel's Backlinks tab has them, PEN-311). */
    backlinks: BacklinksUi?,
    titleOf: (String) -> String?,
    onTags: () -> Unit,
    onOpen: (String) -> Unit,
    onDismiss: () -> Unit,
    now: Long = System.currentTimeMillis(),
    /** A daily or weekly note's label and period, shown first (A572, A653); null for any other note. */
    kind: InfoKind? = null,
    /** The note panel's Metadata tab (T51, A936), named by its tab, not a sheet of its own. */
    embedded: Boolean = false,
    /** The note's inline `#tags` ([inlineTags]): listed apart under its frontmatter tags (A502). */
    inline: List<String> = emptyList(),
    /** Its description and AI Description (PEN-161); null leaves the sections out. */
    description: DescriptionUi? = null,
    /** Its properties (PEN-208 T3), between Tags and Description as on the Mac; null leaves them out. */
    properties: PropertiesUi? = null,
    /** A base's Metadata (PEN-311 item 11): its details alone, with no tags or frontmatter. */
    base: Boolean = false,
    /** Sequential note key and edit callback (when not a base). */
    noteKey: String? = null,
    keyConflict: Boolean = false,
    onEditKey: (() -> Unit)? = null,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = false)
    SheetOrPanel(embedded, onDismiss, sheet, "infoSheet") {
        LazyColumn(
            Modifier.fillMaxWidth().navigationBarsPadding().testTag("infoList"),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (!embedded) item { SheetHeading("Info", large = true) }
            if (kind != null) {
                item {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag("infoKind"),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            kind.label,
                            Modifier
                                .background(MaterialTheme.colorScheme.secondaryContainer, MaterialTheme.shapes.small)
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                            style = MaterialTheme.roles.item,
                        )
                        kind.period?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.roles.help) }
                    }
                }
            }
            if (!base && onEditKey != null) {
                item {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 24.dp, vertical = 4.dp)
                            .testTag("infoRow-Key"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            "Key",
                            Modifier.weight(LABEL_SHARE),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.roles.body,
                        )
                        Row(
                            Modifier.weight(1f - LABEL_SHARE),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (noteKey != null) {
                                KeyChip(noteKey, conflict = keyConflict)
                            } else {
                                Text("None", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.roles.body)
                            }
                            TextButton(
                                onClick = trackedClick("note.info.key-edit", onEditKey),
                                modifier = Modifier.testTag("infoEditKey"),
                            ) {
                                Text(if (noteKey != null) "Edit" else "Set Key")
                            }
                        }
                    }
                }
            }
            val rowLabels = rows.map { it.label }
            items(rows) { row ->
                InfoPair(
                    row.label,
                    row.value,
                    rowLabels,
                    MaterialTheme.roles.body,
                    Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag("infoRow-${row.label}"),
                )
            }
            if (!base) item { SheetHeading("Tags") }
            if (!base) item {
                FlowRow(
                    Modifier.fillMaxWidth().padding(horizontal = 24.dp).testTag("infoTags"),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    when {
                        tags == null -> Text("Opening the note…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                        // Inline tags only: the line below lists them, so not "No tags yet." (A502).
                        tags.isEmpty() && inline.isEmpty() ->
                            Text("No tags yet.", Modifier.padding(vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                        else -> tags.forEach { tag -> Text("#$tag", Modifier.padding(vertical = 12.dp), style = MaterialTheme.roles.body) }
                    }
                    if (canTag) {
                        AssistChip(onClick = trackedClick("note.info.edit-tags", onTags), label = { Text("Edit Tags…") }, modifier = Modifier.testTag("infoEditTags"))
                    }
                }
            }
            if (!base) inlineTagsLine(if (tags == null) emptyList() else inline)?.let { line ->
                item {
                    Text(
                        line,
                        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag("infoInlineTags"),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.roles.body,
                    )
                }
            }
            if (properties != null) item { PropertiesSection(properties) }
            if (description != null) descriptionItems(description)
            if (!base) item { SheetHeading("Frontmatter") }
            val fieldKeys = fields.orEmpty().map { it.key }
            items(fields.orEmpty()) { field ->
                InfoPair(
                    field.key,
                    field.value,
                    fieldKeys,
                    MaterialTheme.roles.meta,
                    Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 2.dp).testTag("frontmatter-${field.key}"),
                )
            }
            if (backlinks != null) {
                item { HorizontalDivider(Modifier.padding(vertical = 8.dp)) }
                backlinksItems(noteId, backlinks, titleOf, onOpen, now)
            }
        }
    }
}

/**
 * A label and its value, side by side with the label in 35% of the width; when the widest of
 * [labels] would not fit there on one line (large text, or the panel narrowed by its strip), every
 * label goes over its value instead, so none breaks inside a word (T53 pass).
 */
@Composable
private fun InfoPair(label: String, value: String, labels: List<String>, style: TextStyle, modifier: Modifier) {
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(modifier) {
        val widest = remember(labels, style, measurer) {
            labels.maxOfOrNull { measurer.measure(it, style, maxLines = 1, softWrap = false).size.width } ?: 0
        }
        val muted = MaterialTheme.colorScheme.onSurfaceVariant
        if (widest > constraints.maxWidth * LABEL_SHARE) {
            Column(Modifier.fillMaxWidth()) {
                Text(label, color = muted, style = style)
                Text(value, style = style)
            }
        } else {
            Row(Modifier.fillMaxWidth()) {
                Text(label, Modifier.weight(LABEL_SHARE), color = muted, style = style)
                Text(value, Modifier.weight(1f - LABEL_SHARE), style = style)
            }
        }
    }
}

private const val LABEL_SHARE = 0.35f

@Composable
private fun SheetHeading(text: String, large: Boolean = false) {
    Text(
        text,
        Modifier.padding(horizontal = 24.dp, vertical = if (large) 8.dp else 12.dp).semantics { heading() },
        style = if (large) MaterialTheme.roles.sectionHead else MaterialTheme.roles.listHead,
    )
}

/** The web's Backlinks panel, in its words: linked mentions with their text, then unlinked mentions. */
internal fun LazyListScope.backlinksItems(
    noteId: String,
    ui: BacklinksUi,
    titleOf: (String) -> String?,
    onOpen: (String) -> Unit,
    now: Long,
) {
    val view = ui.view
    val linked = view?.linked.orEmpty()
    val unlinked = view?.unlinked.orEmpty()
    val first = view == null && ui.loading
    item {
        Text(
            "Backlinks ${if (first) "…" else linked.size}",
            Modifier.padding(horizontal = 24.dp, vertical = 8.dp).semantics { heading() }.testTag("backlinksHeading"),
            style = MaterialTheme.roles.groupHead,
        )
    }
    backlinksNote(view, now)?.let { note ->
        item {
            Text(
                note,
                Modifier.padding(horizontal = 24.dp).testTag("backlinksNote"),
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    item { SheetHeading("Linked Mentions ${linked.size}") }
    if (linked.isEmpty()) {
        item { EmptyLine(if (first) "Looking for links…" else "No other notes link here yet.", "noLinkedMentions") }
    }
    items(linked, key = { "linked-${it.id}" }) { entry ->
        Column(Modifier.fillMaxWidth().clickable(onClick = trackedClick("note.backlinks.linked") { onOpen(entry.id) }).heightIn(min = 48.dp).padding(horizontal = 24.dp, vertical = 8.dp).testTag("linked-${entry.id}")) {
            Text(entry.title.ifBlank { Items.UNTITLED }, style = MaterialTheme.roles.rowLabel, fontWeight = FontWeight.Medium)
            for (mention in entry.mentions) {
                Text(
                    contextString(mention.context, mention.embed, noteId, titleOf),
                    style = MaterialTheme.roles.help,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
    item { SheetHeading("Unlinked Mentions ${unlinked.size}") }
    if (unlinked.isEmpty()) {
        item { EmptyLine(if (first) "" else "No other notes mention this title.", "noUnlinkedMentions") }
    }
    items(unlinked, key = { "unlinked-${it.id}" }) { entry ->
        Column(Modifier.fillMaxWidth().clickable(onClick = trackedClick("note.backlinks.unlinked") { onOpen(entry.id) }).heightIn(min = 48.dp).padding(horizontal = 24.dp, vertical = 8.dp).testTag("unlinked-${entry.id}")) {
            Text(entry.title.ifBlank { Items.UNTITLED }, style = MaterialTheme.roles.rowLabel, fontWeight = FontWeight.Medium)
            Text(
                buildAnnotatedString {
                    for (part in entry.snippet) {
                        if (part.match) withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(part.text) } else append(part.text)
                    }
                },
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/**
 * The Links tab's Outgoing Links (PEN-373), as the Mac's: the notes this one links to (one not
 * made yet is Not Created, with Create), then the notes it names without a link, with Link.
 */
internal fun LazyListScope.outgoingItems(
    outgoing: OutgoingState?,
    editable: Boolean,
    onOpen: (String) -> Unit,
    onCreate: (String) -> Unit,
    onLink: (String) -> Unit,
) {
    val links = outgoing?.links.orEmpty()
    val mentions = outgoing?.mentions.orEmpty()
    item {
        Text(
            "Outgoing Links ${if (outgoing == null) "…" else links.size}",
            Modifier.padding(start = 24.dp, end = 24.dp, top = 16.dp, bottom = 8.dp).semantics { heading() }.testTag("outgoingHeading"),
            style = MaterialTheme.roles.groupHead,
        )
    }
    if (outgoing != null && links.isEmpty()) item { EmptyLine("This note links to no other notes yet.", "noOutgoingLinks") }
    items(links.size, key = { "outgoing-$it" }) { index ->
        val link = links[index]
        val id = link.noteId
        if (id != null) {
            Text(
                link.title.ifBlank { Items.UNTITLED },
                Modifier.fillMaxWidth().clickable(onClick = trackedClick("note.links.outgoing") { onOpen(id) })
                    .heightIn(min = 48.dp).padding(horizontal = 24.dp, vertical = 12.dp).testTag("outgoing-$id"),
                style = MaterialTheme.roles.rowLabel,
                fontWeight = FontWeight.Medium,
            )
        } else {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 24.dp, end = 12.dp).testTag("outgoingMissing-$index"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(link.title, style = MaterialTheme.roles.rowLabel, fontWeight = FontWeight.Medium)
                    Text("Not Created", style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (editable) {
                    TextButton(
                        onClick = trackedClick("note.links.create") { onCreate(link.title) },
                        modifier = Modifier.semantics { contentDescription = "Create ${link.title}" }.testTag("outgoingCreate-$index"),
                    ) { Text("Create") }
                }
            }
        }
    }
    item { SheetHeading("Unlinked Mentions ${mentions.size}") }
    if (outgoing != null && mentions.isEmpty()) item { EmptyLine("This note names no other note without a link.", "noOutgoingMentions") }
    items(mentions, key = { "mentioned-${it.id}" }) { mention ->
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 24.dp, end = 12.dp).testTag("mentioned-${mention.id}"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(
                Modifier.weight(1f).clickable(onClick = trackedClick("note.links.mentioned") { onOpen(mention.id) }).padding(vertical = 8.dp),
            ) {
                Text(mention.title.ifBlank { Items.UNTITLED }, style = MaterialTheme.roles.rowLabel, fontWeight = FontWeight.Medium)
                Text(
                    if (mention.count == 1) "Named once" else "Named ${mention.count} times",
                    style = MaterialTheme.roles.help,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (editable) {
                TextButton(
                    onClick = trackedClick("note.links.link") { onLink(mention.id) },
                    modifier = Modifier.semantics { contentDescription = "Link ${mention.title.ifBlank { Items.UNTITLED }}" }.testTag("mentionLink-${mention.id}"),
                ) { Text("Link") }
            }
        }
    }
}

@Composable
private fun EmptyLine(text: String, tag: String) {
    Text(
        text,
        Modifier.padding(horizontal = 24.dp, vertical = 4.dp).testTag(tag),
        style = MaterialTheme.roles.help,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/**
 * A backlink's text as the web shows it: links by their targets' current titles, the links to
 * this note marked (bold here, `<mark>` there), and "Embeds " before an embed's.
 */
internal fun contextString(
    context: List<ContextPart>,
    embed: Boolean,
    noteId: String,
    titleOf: (String) -> String?,
): AnnotatedString = buildAnnotatedString {
    if (embed) append("Embeds ")
    for (part in context) {
        when (part) {
            is ContextPart.Text -> append(part.text)
            is ContextPart.Link -> {
                val label = Backlinks.linkLabel(part.ref, part.ref.noteId?.let(titleOf))
                if (part.ref.noteId == noteId) withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(label) } else append(label)
            }
        }
    }
}

/**
 * The Info sheet's Description and AI Description (PEN-161), as the Mac's Metadata tab has them:
 * the description, edited here (Written by You, or by AI Descriptions); Keep Your Description?
 * while the note asks; the note's own Inherit, On or Off; and what this phone does about it.
 */
data class DescriptionUi(
    val text: String?,
    /** `ai`, `hand`, or null with no description. */
    val by: String?,
    /** The note's own setting: `inherit`, `on` or `off`. */
    val ai: String,
    val asks: Boolean,
    /** This phone can describe notes: Anthropic, with a key. */
    val ready: Boolean,
    /** Describe Notes, in Settings → AI Descriptions. */
    val global: Boolean,
    val editable: Boolean,
    val onText: (String) -> Unit,
    val onAi: (String) -> Unit,
    val onAnswer: (Boolean) -> Unit,
    /** What the note's setting comes to and from where (the engine's answer), null while read. */
    val effective: AiNoteStatus? = null,
    val describing: Boolean = false,
    /** What Describe Now came to, in plain words. */
    val said: String? = null,
    val onDescribeNow: () -> Unit = {},
    /** The AI Description section is open: closed until opened, remembered on this phone (PEN-311 item 15). */
    val aiOpen: Boolean = false,
    val onAiOpen: (Boolean) -> Unit = {},
)

/** What the sheet says the note's setting does, here (the folders and notebook are the Mac's to show). */
internal fun aiStatusLine(ui: DescriptionUi): String = when {
    ui.ai == "off" -> if (ui.text.isNullOrEmpty()) "Off" else "Off: the description stays as it is"
    !ui.ready -> "No AI provider on this phone: your Mac describes it after the next sync. Settings → AI Descriptions sets one up here."
    ui.by == "hand" -> "Written by you: kept until you let Claude update it"
    ui.ai == "on" -> if (ui.text.isNullOrEmpty()) "Waiting for the next change" else "Described"
    else -> "Inherits from its folder, its notebook, then Describe Notes (${if (ui.global) "On" else "Off"})"
}

/** "● On" and where it comes from (the Mac's option A): a folder, notebook or globe chip. */
@Composable
private fun AiEffectiveRow(status: AiNoteStatus) {
    val source = status.effective.source
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag("infoAiEffective"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(if (status.effective.on) "● On" else "○ Off", style = MaterialTheme.roles.body)
        if (source.level != "note") {
            val (icon, name) = when (source.level) {
                "folder" -> SettingsIcons.Folder to source.name.orEmpty()
                "notebook" -> SettingsIcons.Notebook to source.name.orEmpty()
                else -> SettingsIcons.Globe to "Everywhere"
            }
            Surface(
                shape = SQUARE,
                color = MaterialTheme.colorScheme.surfaceVariant,
                modifier = Modifier.testTag("infoAiSource"),
            ) {
                Row(Modifier.padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(icon, contentDescription = null, Modifier.size(14.dp))
                    Text(name, Modifier.padding(start = 4.dp), style = MaterialTheme.roles.meta)
                }
            }
        }
    }
}

private fun LazyListScope.descriptionItems(ui: DescriptionUi) {
    item { SheetHeading("Description") }
    item {
        var draft by rememberSaveable(ui.text) { mutableStateOf(ui.text.orEmpty()) }
        OutlinedTextField(
            value = draft,
            onValueChange = { draft = it.take(BridgeProtocol.MAX_DESCRIPTION_CHARS) },
            enabled = ui.editable,
            placeholder = { Text("No description yet. Write one, or let Claude.") },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { if (draft.trim() != ui.text.orEmpty()) ui.onText(draft) }),
            minLines = 2,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag("infoDescription")
                .onFocusChanged { focus -> if (!focus.isFocused && draft.trim() != ui.text.orEmpty()) ui.onText(draft) },
        )
    }
    if (ui.by != null) {
        item {
            Text(
                if (ui.by == "hand") "Written by you" else "Written by AI Descriptions",
                Modifier.padding(horizontal = 24.dp).testTag("infoDescriptionBy"),
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    if (ui.asks && ui.ai != "off") {
        item {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp)
                    .background(MaterialTheme.colorScheme.secondaryContainer).padding(12.dp).testTag("infoDescriptionAsk"),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("Keep Your Description?", style = MaterialTheme.roles.groupHead, color = MaterialTheme.colorScheme.onSecondaryContainer)
                Text("Claude would rewrite it the next time this note changes.", style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSecondaryContainer)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(onClick = trackedClick("note.ai.keep-mine") { ui.onAnswer(true) }, modifier = Modifier.testTag("infoKeepMine")) { Text("Keep Mine") }
                    TextButton(onClick = trackedClick("note.ai.let-claude") { ui.onAnswer(false) }, modifier = Modifier.testTag("infoLetClaude")) { Text("Let Claude Update It") }
                }
            }
        }
    }
    item {
        Row(
            Modifier.fillMaxWidth()
                .clickable(onClickLabel = if (ui.aiOpen) "Close" else "Open", onClick = trackedClick("note.ai.toggle") { ui.onAiOpen(!ui.aiOpen) })
                .padding(horizontal = 24.dp, vertical = 12.dp)
                .semantics { heading() }
                .testTag("infoAiToggle"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                if (ui.aiOpen) Icons.Default.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                Modifier.size(18.dp),
            )
            Text("AI Description", Modifier.weight(1f), style = MaterialTheme.roles.listHead)
            if (!ui.aiOpen) {
                val on = ui.effective?.effective?.on == true
                Text(if (on) "On" else "Off", Modifier.testTag("infoAiSummary"), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
    if (!ui.aiOpen) return
    item {
        Segments(
            listOf("inherit" to "Inherit", "on" to "On", "off" to "Off"),
            ui.ai,
            ui.editable,
            "infoAi",
            modifier = Modifier.padding(horizontal = 8.dp),
            event = "note.ai.mode",
            onChoose = ui.onAi,
        )
    }
    ui.effective?.let { known ->
        item { AiEffectiveRow(known) }
    }
    item {
        Text(
            ui.said ?: if (ui.describing) "Describing…" else aiStatusLine(ui),
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag("infoAiStatus"),
            style = MaterialTheme.roles.help,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    item {
        Row(Modifier.padding(horizontal = 24.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(
                onClick = trackedClick("note.ai.describe-now", ui.onDescribeNow),
                enabled = ui.editable && ui.ready && ui.effective?.effective?.on == true && !ui.describing,
                modifier = Modifier.testTag("infoDescribeNow"),
            ) {
                Icon(SettingsIcons.Sparkle, contentDescription = null, Modifier.size(18.dp))
                Text("Describe Now", Modifier.padding(start = 6.dp))
            }
            TextButton(
                onClick = trackedClick("note.ai.clear") { ui.onText("") },
                enabled = ui.editable && !ui.text.isNullOrEmpty(),
                modifier = Modifier.testTag("infoDescriptionClear"),
            ) { Text("Clear") }
        }
    }
}
