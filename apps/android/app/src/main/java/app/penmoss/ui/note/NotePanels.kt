package app.penmoss.ui.note

import androidx.compose.foundation.background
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.ai.AiKeys
import app.penmoss.analytics.trackedClick
import app.penmoss.editor.EditorUiState
import app.penmoss.editor.FormatState
import app.penmoss.engine.api.AiNoteStatus
import app.penmoss.engine.api.PropertyOption
import app.penmoss.engine.api.PropertySchemaEntry
import app.penmoss.engine.bridge.InfoFootnote
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.LocalNoteKeys
import app.penmoss.ui.common.roles
import app.penmoss.ui.folders.EditNoteKeyDialog
import app.penmoss.ui.graph.GRAPH_BATCH_MS
import app.penmoss.ui.graph.GraphInput
import app.penmoss.ui.graph.atMostEvery
import app.penmoss.ui.history.HistoryRoute
import app.penmoss.ui.home.CenteredMessage
import app.penmoss.ui.plugins.rememberFeatureOn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive

// The note's panel and Info tab, and the note's body under the bars.
/** The note panel over the note (T51, A936): its Metadata (the Info sheet), Comments, Version History and Local Graph. */
@Composable
internal fun NotePanelHost(note: NoteScreenState, tab: PanelTab, openComments: Int, onOpenNote: (String) -> Unit, onLocalGraph: () -> Unit) {
    val graph = note.graph
    val noteId = note.noteId
    // Footnotes while its plugin is on in this notebook (PEN-389); a remembered Footnotes tab
    // shows Metadata meanwhile.
    val footnotesOn = rememberFeatureOn(graph, PluginFeatures.FOOTNOTES_TAB)
    NotePanel(
        tab = if (tab == PanelTab.FOOTNOTES && !footnotesOn) PanelTab.METADATA else tab,
        onTab = note::openPanel,
        onClose = note::closePanel,
        openComments = openComments,
        hidden = if (footnotesOn) emptySet() else setOf(PanelTab.FOOTNOTES),
    ) { shown ->
        when (shown) {
            PanelTab.METADATA -> NoteInfoTab(note, onOpenNote)
            PanelTab.BACKLINKS -> NoteBacklinksTab(note, onOpenNote)
            PanelTab.FOOTNOTES -> NoteFootnotesTab(note)
            PanelTab.COMMENTS -> {
                val comments = note.comments
                // Leaving the tab ends a draft and the highlight, as closing the sheet did.
                DisposableEffect(comments) {
                    onDispose {
                        comments.cancelDraft()
                        comments.setActive(null)
                    }
                }
                NoteCommentsSheet(graph, noteId, comments, editable = note.editable, onDismiss = note::closePanel, embedded = true)
            }
            // Back leaves the panel, not the note; history actions flush the editor first, then
            // the exchange reaches the same page (T40 P3b, NT18–NT20).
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
                        onOpenNote(id)
                    },
                    // The whole local graph, on its own screen (the note's page closes for it, A418).
                    onOpenGraph = {
                        note.closePanel()
                        onLocalGraph()
                    },
                )
            }
        }
    }
}

/** The panel's Links tab (PEN-311 item 14, PEN-373; LK5, LK6): its backlinks, then its Outgoing Links. */
@Composable
internal fun NoteBacklinksTab(note: NoteScreenState, onOpenNote: (String) -> Unit) {
    val backlinksUi by note.backlinks.ui.collectAsStateWithLifecycle()
    val directory by remember { note.graph.store.periodic.observeDirectory() }.collectAsStateWithLifecycle(emptyList())
    val titles = remember(directory) { directory.associate { it.id to it.title.ifBlank { Items.UNTITLED } } }
    // Read again each time the tab shows, with the title as the phone has it (LK6).
    LaunchedEffect(Unit) { note.backlinks.load(note.editor.title) }
    // The page sends Outgoing Links once the note shows, and again as it changes (PEN-373).
    val outgoing by note.composer.outgoing.collectAsStateWithLifecycle()
    LaunchedEffect(note.ready) { if (note.ready) note.composer.askOutgoing() }
    LazyColumn(
        Modifier.fillMaxWidth().navigationBarsPadding().testTag("backlinksList"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        backlinksItems(note.noteId, backlinksUi, { titles[it] }, { id ->
            note.closePanel()
            onOpenNote(id)
        }, System.currentTimeMillis())
        // Outgoing Links (PEN-373): what this note links to, and the notes it names unlinked.
        outgoingItems(
            outgoing,
            editable = note.editable,
            onOpen = { id ->
                note.closePanel()
                onOpenNote(id)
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
 * their text, then definitions nothing references; a tap closes the panel and puts the caret on
 * the footnote's definition (or its reference, with none). The page reads the list from its editor.
 */
@Composable
internal fun NoteFootnotesTab(note: NoteScreenState) {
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

/** The panel's Metadata tab (LK5, LK6, A502, A656): the note's details, its tags and the notes linking here. */
@Composable
internal fun NoteInfoTab(note: NoteScreenState, onOpenNote: (String) -> Unit) {
    val graph = note.graph
    val noteId = note.noteId
    val directory by remember { graph.store.periodic.observeDirectory() }.collectAsStateWithLifecycle(emptyList())
    val titles = remember(directory) { directory.associate { it.id to it.title.ifBlank { Items.UNTITLED } } }
    // Its tags as Room has them, frontmatter and inline (A656): the inline ones listed apart (A502).
    val allTags by remember(noteId) { graph.store.index.observeTagsOf(noteId) }.collectAsStateWithLifecycle(emptyList())
    val tags = note.tags
    val info = note.info
    // Each property name's type and options (PEN-267), as the last tree brought them.
    val schema by remember { graph.store.settings.observePropertySchema() }.collectAsStateWithLifecycle(emptyMap())
    val propertyScope = rememberCoroutineScope()
    // A schema change on the engine page, shown at once (the next tree brings the same).
    val setSchema: suspend (String, String?, List<PropertyOption>?, Map<String, String>) -> Unit =
        { name, type, options, renames ->
            val set = graph.api.setPropertySchema(name, type, options, renames)
            graph.store.settings.setPropertySchemaLocally(
                name,
                set.type?.let { PropertySchemaEntry(it, set.options) },
            )
        }
    // Values set in a Select or Multi-select that aren't options yet become ones (B6); a name the
    // schema doesn't give that type yet is given it first, with the values its notes hold.
    val choose = { name: String, type: String, values: List<String> ->
        propertyScope.launch {
            runCatching {
                if (schema[name]?.type != type) setSchema(name, type, null, emptyMap())
                if (values.isNotEmpty()) {
                    graph.api.addPropertyOptions(name, values)
                    graph.api.propertySchema().firstOrNull { it.name == name }?.let { now ->
                        graph.store.settings.setPropertySchemaLocally(
                            name,
                            PropertySchemaEntry(now.type, now.options.map { PropertyOption(it.value, it.colour) }),
                        )
                    }
                }
            }
        }
    }
    // AI Descriptions (PEN-161): where the note's setting comes from, read again as it changes.
    var aiEffective by remember(noteId) { mutableStateOf<AiNoteStatus?>(null) }
    var describing by remember(noteId) { mutableStateOf(false) }
    var describeSaid by remember(noteId) { mutableStateOf<String?>(null) }
    val describeScope = rememberCoroutineScope()
    // Closed until opened, and remembered on this phone (PEN-311 item 15).
    val context = LocalContext.current
    var aiOpen by remember { mutableStateOf(PanelMemory.aiOpen(context)) }
    LaunchedEffect(noteId, info?.ai, info?.description) {
        aiEffective = runCatching { graph.api.aiNote(noteId) }.getOrNull()
    }
    val noteRow by remember(noteId) { graph.database.notes().observe(noteId) }.collectAsStateWithLifecycle(null)
    // Info's Key row only while the Note Keys plugin is on (PEN-389).
    val keysOn = LocalNoteKeys.current
    val noteKey = noteRow?.noteKey?.takeIf { keysOn }
    val conflictingKeys by remember { graph.database.notes().observeConflictingKeys() }.collectAsStateWithLifecycle(emptyList())
    var editingKey by remember(noteId) { mutableStateOf(false) }
    var keyBusy by remember(noteId) { mutableStateOf(false) }
    val keyScope = rememberCoroutineScope()
    if (editingKey) {
        EditNoteKeyDialog(
            currentKey = noteKey,
            busy = keyBusy,
            onSave = { next ->
                keyBusy = true
                keyScope.launch {
                    runCatching {
                        val reply = graph.api.setNoteKey(noteId, key = next)
                        graph.database.notes().updateNoteKey(noteId, reply.key)
                        graph.sync.syncNow()
                    }
                    keyBusy = false
                    editingKey = false
                }
            },
            onDismiss = { editingKey = false },
        )
    }
    InfoSheet(
        noteId = noteId,
        rows = infoRows(note.crumbs.map { it.name }, info, note.placed?.updatedAt, saved = note.noteSync, counts = note.counts),
        kind = infoKind(info),
        noteKey = noteKey,
        keyConflict = noteKey != null && noteKey in conflictingKeys,
        onEditKey = if (keysOn && note.ready && !note.editor.readOnly) ({ editingKey = true }) else null,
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
                editable = note.ready && !note.editor.readOnly,
                onText = { note.controller.setDescription(it) },
                onAi = { note.controller.setAiDescription(it) },
                onAnswer = { keep -> note.controller.answerDescription(keep) },
                effective = aiEffective,
                describing = describing,
                said = describeSaid,
                onDescribeNow = {
                    describeScope.launch {
                        describing = true
                        describeSaid = null
                        val answer = runCatching { graph.api.describeNow(noteId) }.getOrNull()
                        describing = false
                        describeSaid = when {
                            answer == null -> "Couldn’t reach the notebook. Try again."
                            answer.ok -> "Described just now"
                            else -> answer.message ?: "The description failed."
                        }
                    }
                },
                aiOpen = aiOpen,
                onAiOpen = { open ->
                    aiOpen = open
                    PanelMemory.rememberAiOpen(context, open)
                },
            )
        },
        properties = info?.let { known ->
            PropertiesUi(
                properties = known.properties,
                editable = note.ready && !note.editor.readOnly,
                known = { graph.api.propertyNames() },
                onSet = { name, type, input, items ->
                    note.controller.setProperty(name, type, input, items)
                    if (isChoice(type)) choose(name, type, if (type == "multiselect") items else listOfNotNull(input.trim().ifEmpty { null }))
                },
                onRename = { from, to -> note.controller.renameProperty(from, to) },
                onRetype = { name, type ->
                    note.controller.retypeProperty(name, type)
                    val held = known.properties?.firstOrNull { it.name == name }?.let(::chosenOf).orEmpty()
                    when {
                        isChoice(type) -> choose(name, type, held)
                        // Leaving a choice: the name leaves the schema, so each value says its type.
                        isChoice(schema[name]?.type) -> propertyScope.launch { runCatching { setSchema(name, null, null, emptyMap()) } }
                    }
                },
                onRemove = { name -> note.controller.removeProperty(name) },
                schema = schema,
                notebook = graph.name,
                uses = { name ->
                    graph.api.propertySchema().firstOrNull { it.name == name }?.options.orEmpty().associate { it.value to it.notes }
                },
                onCreateOption = { name, value -> choose(name, schema[name]?.type ?: "select", listOf(value)) },
                onEditOptions = { name, edit ->
                    propertyScope.launch {
                        runCatching { setSchema(name, schema[name]?.type, edit.options, edit.renames) }
                    }
                },
            )
        },
        backlinks = null,
        titleOf = { titles[it] },
        onTags = { note.tagging = true },
        onOpen = { id ->
            note.closePanel()
            onOpenNote(id)
        },
        onDismiss = note::closePanel,
        embedded = true,
    )
}

/**
 * The note's slot: the [editor] and, over it, the progress bar and the state's message, or
 * the message alone with Try again when the note can't be shown (T39).
 *
 * The editor stays composed in every phase while its page is alive (T39 review): a note that
 * couldn't be fetched hides the one WebView ([editor] gets `visible = false`) instead of
 * dropping it, so Try again, or a sync bringing the note, opens it on that same page. Built
 * anew, a second WebView took the open while the first, detached page still ran, and the
 * first one leaked. Only a page whose renderer is gone ([editorAlive] false) leaves for good.
 *
 * The editor is not made while the theme editor's preview is alive ([previewOpen], A418): a
 * phone holds one editor WebView at a time. Once made it stays.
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
            // Opaque and touch-blocking (Surface), so nothing of the hidden page shows or takes a tap.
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
internal fun hasHardwareKeyboard(configuration: android.content.res.Configuration): Boolean =
    configuration.keyboard == android.content.res.Configuration.KEYBOARD_QWERTY &&
        configuration.hardKeyboardHidden == android.content.res.Configuration.HARDKEYBOARDHIDDEN_NO
