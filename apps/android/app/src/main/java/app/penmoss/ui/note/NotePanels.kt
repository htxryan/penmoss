package app.penmoss.ui.note

import android.content.res.Configuration
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.ai.AiKeys
import app.penmoss.analytics.trackedClick
import app.penmoss.editor.EditorUiState
import app.penmoss.editor.FormatState
import app.penmoss.engine.bridge.InfoFootnote
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.LocalNoteKeys
import app.penmoss.ui.common.roles
import app.penmoss.ui.graph.GRAPH_BATCH_MS
import app.penmoss.ui.graph.GraphInput
import app.penmoss.ui.graph.atMostEvery
import app.penmoss.ui.history.HistoryRoute
import app.penmoss.ui.home.CenteredMessage
import app.penmoss.ui.plugins.rememberFeatureOn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.JsonPrimitive

// The note's panel and Info tab, and the note's body under the bars.
/** The note panel over the note (T51, A936): its Metadata (the Info sheet), Comments, Version History and Local Graph. */
@Composable
internal fun NotePanelHost(note: NoteScreenModel, tab: PanelTab, openComments: Int) {
    val graph = note.graph
    val noteId = note.noteId
    val footnotesOn = rememberFeatureOn(graph, PluginFeatures.FOOTNOTES_TAB)
    NotePanel(
        tab = if (tab == PanelTab.FOOTNOTES && !footnotesOn) PanelTab.METADATA else tab,
        onTab = note::openPanel,
        onClose = note::closePanel,
        openComments = openComments,
        hidden = if (footnotesOn) emptySet() else setOf(PanelTab.FOOTNOTES),
    ) { shown ->
        when (shown) {
            PanelTab.METADATA -> NoteInfoTab(note)
            PanelTab.BACKLINKS -> NoteBacklinksTab(note)
            PanelTab.FOOTNOTES -> NoteFootnotesTab(note)
            PanelTab.COMMENTS -> {
                val comments = note.comments
                DisposableEffect(comments) {
                    onDispose {
                        comments.cancelDraft()
                        comments.setActive(null)
                    }
                }
                NoteCommentsSheet(graph, noteId, comments, editable = note.editable, onDismiss = note::closePanel, embedded = true)
            }
            PanelTab.HISTORY -> HistoryRoute(
                graph,
                noteId,
                flushEditor = { note.controller.flushAndWait() },
                exchangeNow = { graph.sync.syncNote(noteId) },
                onBack = note::closePanel,
                embedded = true,
            )
            PanelTab.GRAPH -> {
                val model by remember {
                    graph.store.index.observeGraph().atMostEvery(GRAPH_BATCH_MS).map(GraphInput::model).flowOn(Dispatchers.Default)
                }.collectAsStateWithLifecycle(null)
                LocalGraphPanel(
                    title = note.editor.title,
                    neighbours = remember(model, noteId) { model?.let { neighbours(it, noteId) } },
                    onOpen = { id ->
                        note.closePanel()
                        note.nav.onOpenNote(id)
                    },
                    onOpenGraph = {
                        note.closePanel()
                        note.nav.onLocalGraph()
                    },
                )
            }
        }
    }
}

/** The panel's Links tab (PEN-311 item 14, PEN-373; LK5, LK6): its backlinks, then its Outgoing Links. */
@Composable
internal fun NoteBacklinksTab(note: NoteScreenModel) {
    val backlinksUi by note.backlinks.ui.collectAsStateWithLifecycle()
    val directory by remember { note.graph.store.periodic.observeDirectory() }.collectAsStateWithLifecycle(emptyList())
    val titles = remember(directory) { directory.associate { it.id to it.title.ifBlank { Items.UNTITLED } } }
    LaunchedEffect(Unit) { note.backlinks.load(note.editor.title) }
    val outgoing by note.composer.outgoing.collectAsStateWithLifecycle()
    LaunchedEffect(note.ready) { if (note.ready) note.composer.askOutgoing() }
    LazyColumn(
        Modifier.fillMaxWidth().navigationBarsPadding().testTag("backlinksList"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        backlinksItems(note.noteId, backlinksUi, { titles[it] }, { id ->
            note.closePanel()
            note.nav.onOpenNote(id)
        }, System.currentTimeMillis())
        outgoingItems(
            outgoing,
            editable = note.editable,
            onOpen = { id ->
                note.closePanel()
                note.nav.onOpenNote(id)
            },
            onCreate = { title ->
                note.closePanel()
                note.composer.createLinked(title)
            },
            onLink = note.composer::linkMention,
        )
    }
}

/**
 * The panel's Footnotes tab (PEN-362), as the Mac's: the note's footnotes in number order with
 * their text, then definitions nothing references.
 */
@Composable
internal fun NoteFootnotesTab(note: NoteScreenModel) {
    val footnotes = note.info?.footnotes.orEmpty()
    if (footnotes.isEmpty()) {
        Text(
            "No footnotes yet. Type [^ in the note to add one.",
            Modifier.padding(horizontal = 24.dp, vertical = 12.dp).testTag("noFootnotes"),
            style = MaterialTheme.roles.help,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        return
    }
    LazyColumn(
        Modifier.fillMaxWidth().navigationBarsPadding().testTag("footnotesList"),
    ) {
        footnotes.forEachIndexed { index, footnote ->
            item(key = "footnote-$index") {
                FootnoteRow(footnote, "footnote-$index") {
                    note.closePanel()
                    note.controller.showFootnote(index)
                }
            }
        }
    }
}

/** What a footnote's row says, as the Mac's: its number, its text, and its label or what it lacks. */
internal data class FootnoteLines(val number: String, val text: String, val meta: String)

internal fun footnoteLines(footnote: InfoFootnote): FootnoteLines {
    val label = when {
        footnote.label == null -> "Inline"
        footnote.number != null && footnote.label == footnote.number.toString() -> null
        else -> "[^${footnote.label}]"
    }
    return FootnoteLines(
        number = footnote.number?.toString() ?: "–",
        text = footnote.text?.ifEmpty { "Empty" } ?: "No Definition",
        meta = listOfNotNull(label, if (footnote.number == null) "Not Referenced" else null).joinToString("  ·  "),
    )
}

/** One footnote: its number, then its text and, under it, its label or what it lacks. */
@Composable
private fun FootnoteRow(footnote: InfoFootnote, tag: String, onOpen: () -> Unit) {
    val colours = MaterialTheme.colorScheme
    val lines = footnoteLines(footnote)
    Row(
        Modifier.fillMaxWidth()
            .clickable(onClick = trackedClick("note.footnotes.open", onOpen))
            .heightIn(min = 48.dp)
            .padding(horizontal = 24.dp, vertical = 8.dp)
            .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            lines.number,
            style = MaterialTheme.roles.rowLabel,
            color = colours.primary,
            fontWeight = FontWeight.SemiBold,
        )
        Column(Modifier.weight(1f)) {
            Text(
                lines.text,
                style = MaterialTheme.roles.rowLabel,
                color = if (footnote.text == null) colours.onSurfaceVariant else colours.onSurface,
                fontStyle = if (footnote.text == null) FontStyle.Italic else null,
            )
            if (lines.meta.isNotEmpty()) {
                Text(lines.meta, style = MaterialTheme.roles.help, color = colours.onSurfaceVariant)
            }
        }
    }
}

/** The panel's Metadata tab (LK5, LK6, A502, A656): pure UI wired to [NoteScreenModel] (PEN-412). */
@Composable
internal fun NoteInfoTab(note: NoteScreenModel) {
    val graph = note.graph
    val noteId = note.noteId
    val directory by remember { graph.store.periodic.observeDirectory() }.collectAsStateWithLifecycle(emptyList())
    val titles = remember(directory) { directory.associate { it.id to it.title.ifBlank { Items.UNTITLED } } }
    val allTags by remember(noteId) { graph.store.index.observeTagsOf(noteId) }.collectAsStateWithLifecycle(emptyList())
    val tags = note.tags
    val info = note.info

    LaunchedEffect(noteId, info?.ai, info?.description) {
        note.refreshAiStatus()
    }
    val keysOn = LocalNoteKeys.current
    val noteKey = note.placed?.noteKey?.takeIf { keysOn }

    InfoSheet(
        noteId = noteId,
        rows = infoRows(note.crumbs.map { it.name }, info, note.placed?.updatedAt, saved = note.noteSync, counts = note.counts),
        kind = infoKind(info),
        noteKey = noteKey,
        keyConflict = noteKey != null && noteKey in note.conflictingKeys,
        onEditKey = if (keysOn && note.editable) ({ note.editingKey = true }) else null,
        tags = tags,
        inline = remember(allTags, tags) { inlineTags(allTags, tags) },
        canTag = note.ready,
        fields = info?.fields,
        description = info?.let { known ->
            val settings by graph.device.settings.collectAsStateWithLifecycle()
            val key by graph.device.aiDescriptions.key.collectAsStateWithLifecycle()
            DescriptionUi(
                text = known.description,
                by = known.descriptionBy,
                ai = known.ai,
                asks = known.descriptionAsks,
                ready = key.saved && !key.refused && graph.device.aiDescriptions.provider == AiKeys.ANTHROPIC,
                global = (settings.settings.values[AiKeys.GLOBAL] as? JsonPrimitive)?.content == "true",
                editable = note.editable,
                onText = note.controller::setDescription,
                onAi = note.controller::setAiDescription,
                onAnswer = note.controller::answerDescription,
                effective = note.aiEffective,
                describing = note.describing,
                said = note.describeSaid,
                onDescribeNow = note::describeNow,
                aiOpen = note.aiOpen,
                onAiOpen = note::toggleAiOpen,
            )
        },
        properties = info?.let { known ->
            PropertiesUi(
                properties = known.properties,
                editable = note.editable,
                known = note::knownPropertyNames,
                onSet = note::setProperty,
                onRename = note.controller::renameProperty,
                onRetype = note::retypeProperty,
                onRemove = note.controller::removeProperty,
                schema = note.propertySchema,
                notebook = graph.name,
                uses = note::propertyOptionUses,
                onCreateOption = note::createPropertyOption,
                onEditOptions = note::editPropertyOptions,
            )
        },
        backlinks = null,
        titleOf = { titles[it] },
        onTags = { note.tagging = true },
        onOpen = { id ->
            note.closePanel()
            note.nav.onOpenNote(id)
        },
        onDismiss = note::closePanel,
        embedded = true,
    )
}

/**
 * The note's slot: the [editor] and, over it, the progress bar and the state's message, or
 * the message alone with Try again when the note can't be shown (T39).
 */
@Composable
internal fun NoteBody(
    state: EditorUiState,
    editorAlive: Boolean,
    onRetry: () -> Unit,
    previewOpen: Boolean = false,
    editor: @Composable (visible: Boolean) -> Unit,
) {
    val unavailable = state.phase == EditorUiState.Phase.UNAVAILABLE || state.phase == EditorUiState.Phase.GONE
    var made by remember { mutableStateOf(false) }
    if (!previewOpen) made = true
    Box(Modifier.fillMaxSize()) {
        if (editorAlive && made) editor(!unavailable)
        if (!made && !unavailable) {
            Text(
                "The note opens once the theme preview has closed.",
                Modifier.padding(16.dp).testTag("noteWaiting"),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (unavailable) {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                CenteredMessage(state.message, action = if (state.canRetry) "Try Again" to onRetry else null)
            }
        } else {
            Column(Modifier.fillMaxWidth()) {
                if (state.phase == EditorUiState.Phase.LOADING) LinearProgressIndicator(Modifier.fillMaxWidth())
                state.message?.let {
                    Text(
                        it,
                        Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                        style = MaterialTheme.roles.meta,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

/**
 * Whether the formatting bar rides on the keyboard (A301): in an editable note shown as a
 * document, and not while the caret is in the title, where its buttons act on nothing (T39
 * pass 1's proposal 5, settled in pass 3, A554).
 */
internal fun showsFormatBar(editable: Boolean, source: Boolean, format: FormatState): Boolean =
    editable && !source && !format.inTitle

/** A hardware keyboard is connected and in use (T40 P6 review R3). */
internal fun hasHardwareKeyboard(configuration: Configuration): Boolean =
    configuration.keyboard == Configuration.KEYBOARD_QWERTY &&
        configuration.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO
