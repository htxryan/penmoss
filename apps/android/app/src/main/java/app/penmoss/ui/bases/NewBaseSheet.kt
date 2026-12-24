package app.penmoss.ui.bases

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.NewBaseChoice
import app.penmoss.engine.api.NewBaseGuide
import app.penmoss.engine.api.NewBaseSource
import app.penmoss.git.firstrun.FolderTreeBar
import app.penmoss.git.firstrun.FolderTreeIds
import app.penmoss.git.firstrun.FolderTreeRow
import app.penmoss.ui.common.Button
import app.penmoss.ui.common.FillOrScroll
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.LucideGlyph
import app.penmoss.ui.common.OutlinedButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles

/*
 * Guided New Base (PEN-274), as the Mac's dialog (apps/web/src/bases/NewBaseDialog.tsx): four
 * steps (Notes, Properties, Layout, Name) and the base they make, or Skip and Make a Blank Base
 * at any step. The engine page works out each step's facts and words with core's guided.ts, so
 * a base made here is the Mac's. Settings → Note → Guided New Base off skips it: New Base makes
 * the blank base at once, as before.
 */

/** Whether New Base asks first (Settings → Note → Guided New Base): its menu items end in "…". */
val LocalGuidedNewBase = compositionLocalOf { true }

/**
 * New Base's words where it's chosen: "New Base…", or "Base…" in a folder's New (PEN-341), with
 * "…" while it asks first.
 */
@Composable
internal fun newBaseWords(here: Boolean): String {
    val words = if (here) "Base" else "New Base"
    return if (LocalGuidedNewBase.current) "$words…" else words
}

/** A New Base asked for: the folder it goes in (null: the top level) and that folder's path. */
data class NewBaseAsk(val folderId: String?, val path: String?)

private val STEPS = listOf("Notes", "Properties", "Layout", "Name")

/** From this width the sheet is the Mac's dialog (42rem by 36rem, apps/web/src/bases/new-base.css). */
private val WIDE_SHEET_DP = 720.dp
private val SHEET_WIDTH = 672.dp
private val SHEET_HEIGHT = 576.dp

/** The least the sheet needs: its steps, a field and its answers. Shorter (the keyboard up, on its side), it all scrolls. */
private val SHEET_MIN = 300.dp

/** The least the Notes step needs, at the usual text size: its choice, its filter and a few folders. */
private val NOTES_MIN = 400.dp

/** On a sheet narrower than this, from this text size, the footer's three answers don't fit a line. */
private val STACKED_FOOTER_DP = 480.dp
private const val STACKED_FOOTER_SCALE = 1.3f

/** The Notes step's tree's ids: the first run's tree, with New Base's own. */
private val NEW_BASE_TREE = FolderTreeIds(
    choose = "base.new.folder",
    toggle = "base.new.folder.toggle",
    open = "base.new.folder.open",
    clearFilter = "base.new.folder.clear-filter",
    expandAll = "base.new.folder.expand-all",
    tag = "new-base-folder",
)

private fun notesWord(count: Int) = if (count == 1) "1 note" else "$count notes"

/**
 * New Base's steps, full screen and one height on every step, each step's body scrolling inside.
 * [onMake] makes the chosen base with its name; [onBlank] the blank one.
 */
@Composable
internal fun NewBaseSheet(
    graph: NotebookGraph,
    ask: NewBaseAsk,
    onMake: (title: String, choice: NewBaseChoice) -> Unit,
    onBlank: () -> Unit,
    onDismiss: () -> Unit,
) {
    var step by rememberSaveable { mutableStateOf(0) }
    var scope by rememberSaveable { mutableStateOf(if (ask.path != null) NewBaseSource.FOLDER else NewBaseSource.EVERY) }
    var folder by rememberSaveable { mutableStateOf(ask.path) }
    var tag by rememberSaveable { mutableStateOf<String?>(null) }
    val source = when (scope) {
        NewBaseSource.FOLDER -> folder?.let { NewBaseSource.folder(it) }
        NewBaseSource.TAG -> tag?.let { NewBaseSource.tag(it) }
        else -> NewBaseSource.every
    }
    var off by remember { mutableStateOf(emptySet<String>()) }
    var layout by rememberSaveable { mutableStateOf("table") }
    var lanes by remember { mutableStateOf<String?>(null) }
    var picture by remember { mutableStateOf<String?>(null) }
    var name by remember { mutableStateOf<String?>(null) }
    // Another source: its own properties, lanes, picture and name.
    LaunchedEffect(source) {
        off = emptySet()
        lanes = null
        picture = null
        name = null
    }
    // The notes and folders as they change while it's open, so its counts follow them.
    val notes by remember { graph.store.editor.observeList() }.collectAsStateWithLifecycle(null)
    val folders by remember { graph.store.folders.observeFolders() }.collectAsStateWithLifecycle(null)
    val model = remember(graph) { NewBaseModel(graph) }
    // The folders and tags come with any source's answer; with none chosen yet, every note's.
    val guide by produceState<NewBaseGuide?>(null, source, notes, folders) {
        value = model.guide(source ?: NewBaseSource.every) ?: value
    }
    val facts = guide
    val shown = facts?.properties?.map { it.id }?.filter { it !in off }.orEmpty()
    val laneId = lanes ?: facts?.lanes?.firstOrNull()?.id
    val pictureId = picture ?: facts?.pictureChoice ?: "none"
    val choice = source?.let {
        NewBaseChoice(
            it,
            shown,
            layout,
            lanes = if (layout == "kanban") laneId else null,
            picture = if (layout == "cards") pictureId else null,
        )
    }
    val title = (name ?: facts?.name ?: "").trim()
    val tracked = rememberTrackedDialog("newBase")
    val make = {
        if (choice != null) {
            tracked.done()
            onMake(title.ifEmpty { facts?.name ?: "Untitled Base" }, choice)
        }
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // A phone, on its side too: the whole screen. A tablet: the Mac's dialog, 42rem wide and one height on every step.
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val wide = maxWidth >= WIDE_SHEET_DP && maxHeight >= SHEET_HEIGHT
            // Large text on a phone: Skip and Make a Blank Base has a line of its own.
            val stacked = maxWidth < STACKED_FOOTER_DP && LocalDensity.current.fontScale >= STACKED_FOOTER_SCALE
            Surface(
                Modifier
                    // Above the keyboard, so Make Base is in sight while the name is typed.
                    .windowInsetsPadding(WindowInsets.safeDrawing)
                    .then(if (wide) Modifier.width(SHEET_WIDTH).height(minOf(SHEET_HEIGHT, maxHeight * 0.76f)) else Modifier.fillMaxSize())
                    .testTag("new-base-dialog"),
                shape = RectangleShape,
                color = MaterialTheme.colorScheme.surface,
                shadowElevation = if (wide) 8.dp else 0.dp,
            ) {
                FillOrScroll(SHEET_MIN) {
                    Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("New Base", style = MaterialTheme.roles.dialogTitle, modifier = Modifier.weight(1f).semantics { heading() })
                        IconButton(onClick = trackedClick("dialog.close", onDismiss)) { Icon(Icons.Default.Close, contentDescription = "Close New Base") }
                    }
                    Steps(step) { step = it }
                    HorizontalDivider()
                    val room = Modifier.weight(1f).fillMaxWidth()
                    when (step) {
                        0 -> FillOrScroll(NOTES_MIN * LocalDensity.current.fontScale, room) { NotesStep(facts, scope, folder, tag, source != null, { scope = it }, { folder = it }, { tag = it }) }
                        1 -> Scrolls(room) { PropertiesStep(facts, off) { off = it } }
                        2 -> Scrolls(room) { LayoutStep(facts, layout, laneId, pictureId, { layout = it }, { lanes = it }, { picture = it }) }
                        else -> Scrolls(room) { NameStep(graph.name, model, ask, facts, choice, name ?: facts?.name.orEmpty(), { name = it }, make) }
                    }
                    HorizontalDivider()
                    val blank: @Composable (Modifier) -> Unit = { place ->
                        TextButton(
                            onClick = trackedClick("base.new.blank") {
                                tracked.done()
                                onBlank()
                            },
                            modifier = place.testTag("new-base-blank"),
                        ) { Text("Skip and Make a Blank Base", maxLines = 2) }
                    }
                    if (stacked) blank(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp))
                    Row(
                        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = if (stacked) 0.dp else 12.dp, bottom = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (stacked) Spacer(Modifier.weight(1f)) else blank(Modifier.weight(1f))
                        if (step > 0) {
                            OutlinedButton(onClick = trackedClick("base.new.back") { step -= 1 }, modifier = Modifier.testTag("new-base-back")) { Text("Back") }
                        }
                        if (step < STEPS.lastIndex) {
                            Button(
                                onClick = trackedClick("base.new.next") { step += 1 },
                                enabled = source != null && facts != null,
                                modifier = Modifier.testTag("new-base-next"),
                            ) { Text("Next") }
                        } else {
                            Button(onClick = trackedClick("base.new.make", make), enabled = choice != null, modifier = Modifier.testTag("new-base-make")) { Text("Make Base") }
                        }
                    }
                }
            }
        }
    }
}

/** The steps along the top: a finished one can be gone back to. */
@Composable
private fun Steps(step: Int, onStep: (Int) -> Unit) {
    val colours = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        STEPS.forEachIndexed { index, label ->
            val done = index < step
            val here = index == step
            Row(
                Modifier
                    .weight(1f)
                    .heightIn(min = 44.dp)
                    .clickable(enabled = done, role = Role.Button, onClick = trackedClick("base.new.step") { onStep(index) })
                    .background(if (here) colours.primary.copy(alpha = 0.12f) else colours.surface)
                    .padding(horizontal = 6.dp)
                    .testTag("new-base-step-${index + 1}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
            ) {
                if (done) {
                    LucideGlyph("check", null, 16)
                } else {
                    Text("${index + 1}", style = MaterialTheme.roles.meta, color = if (here) colours.primary else colours.onSurfaceVariant)
                }
                Text(
                    label,
                    style = MaterialTheme.roles.meta.copy(fontWeight = if (here) FontWeight.Medium else FontWeight.Normal),
                    color = if (here || done) colours.onSurface else colours.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** A step's body that scrolls inside the sheet's one height. */
@Composable
private fun Scrolls(modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.verticalScroll(rememberScrollState()).padding(vertical = 8.dp), content = content)
}

/** Notes: In a Folder (the first run's Pick Folder tree), With a Tag, or Every Note. */
@Composable
private fun ColumnScope.NotesStep(
    facts: NewBaseGuide?,
    scope: String,
    folder: String?,
    tag: String?,
    chosen: Boolean,
    onScope: (String) -> Unit,
    onFolder: (String) -> Unit,
    onTag: (String) -> Unit,
) {
    if (facts == null) {
        Text("Loading…", Modifier.padding(24.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    Segments(facts.scopes.map { it.kind to it.label }, scope, "base.new.scope", "new-base-scope") { onScope(it) }
    Column(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp)) {
        when (scope) {
            NewBaseSource.FOLDER -> FolderTree(facts, folder, onFolder)
            NewBaseSource.TAG -> TagList(facts, tag, onTag)
            else -> Spacer(Modifier.weight(1f))
        }
    }
    if (chosen) {
        val words = when (scope) {
            NewBaseSource.EVERY -> "in this notebook. New notes join it as you make them."
            NewBaseSource.FOLDER -> "match now. New notes in the folder join it as you make them."
            else -> "match now. New notes with the tag join it as you make them."
        }
        Text(
            "${notesWord(facts.count)} $words",
            Modifier.padding(horizontal = 24.dp, vertical = 12.dp).testTag("new-base-matches"),
            style = MaterialTheme.roles.help,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** The notebook's folders as the first run's Pick Folder tree, each with how many notes it holds. */
@Composable
private fun ColumnScope.FolderTree(facts: NewBaseGuide, chosen: String?, onChoose: (String) -> Unit) {
    val paths = facts.folders.map { it.path }
    val counts = facts.folders.associate { it.path to it.count }
    if (paths.isEmpty()) {
        Text("This notebook has no folders yet.", style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    fun parentOf(path: String) = path.substringBeforeLast('/', "")
    fun ancestors(path: String): List<String> =
        generateSequence(parentOf(path).takeIf { path.contains('/') }) { p -> parentOf(p).takeIf { p.contains('/') } }.toList()
    val children = paths.groupBy { parentOf(it) }
    var open by rememberSaveable { mutableStateOf(chosen?.let { ancestors(it) }.orEmpty().toSet()) }
    var filter by rememberSaveable { mutableStateOf("") }
    val query = filter.trim()
    val matches = if (query.isEmpty()) emptySet() else paths.filter { it.substringAfterLast('/').contains(query, ignoreCase = true) }.toSet()
    val shown: Set<String>? = if (query.isEmpty()) null else matches.flatMap { ancestors(it) + it }.toSet()
    val rows = buildList {
        fun walk(parent: String, depth: Int) {
            for (path in children[parent].orEmpty()) {
                if (shown != null && path !in shown) continue
                add(path to depth)
                if (shown != null || path in open) walk(path, depth + 1)
            }
        }
        walk("", 0)
    }
    val line = chosen?.let { (ancestors(it) + it).toSet() }.orEmpty()
    FolderTreeBar(NEW_BASE_TREE, filter, { filter = it }, anyOpen = open.isNotEmpty(), filtered = shown != null) {
        open = if (open.isNotEmpty()) emptySet() else children.keys.filter { it.isNotEmpty() }.toSet()
    }
    LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(top = 8.dp).selectableGroup().testTag("new-base-folder-tree")) {
        items(rows.size, key = { rows[it].first }) { index ->
            val (path, depth) = rows[index]
            val kids = children[path].orEmpty().size
            val expanded = if (kids == 0) null else (shown != null || path in open)
            FolderTreeRow(
                NEW_BASE_TREE,
                name = path.substringAfterLast('/'),
                guides = (0 until depth).map { level -> line.contains(path.split('/').take(level + 1).joinToString("/")) && path in line },
                selected = chosen == path,
                onLine = path in line,
                dim = shown != null && path !in matches,
                count = if (expanded == false) kids else null,
                notebook = null,
                alreadyAdded = false,
                made = false,
                expanded = expanded,
                highlight = query.takeIf { it.isNotEmpty() },
                onOpen = null,
                onToggle = { if (shown == null) open = if (path in open) open - path else open + path },
                detail = notesWord(counts[path] ?: 0),
            ) { onChoose(path) }
        }
    }
}

/** Every tag the notes have, with how many have it. */
@Composable
private fun TagList(facts: NewBaseGuide, chosen: String?, onChoose: (String) -> Unit) {
    if (facts.tags.isEmpty()) {
        Text("No note has a tag yet.", style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    LazyColumn(Modifier.fillMaxWidth().selectableGroup()) {
        items(facts.tags.size, key = { facts.tags[it].tag }) { index ->
            val each = facts.tags[index]
            ChoiceRow(chosen == each.tag, "new-base-tag", "base.new.tag", { onChoose(each.tag) }) {
                Text("#${each.tag}", Modifier.weight(1f), style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(notesWord(each.count), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** A radio row: the whole row chooses. */
@Composable
private fun ChoiceRow(selected: Boolean, tag: String, event: String, onChoose: () -> Unit, content: @Composable RowScope.() -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .selectable(selected, role = Role.RadioButton, onClick = trackedClick(event, onChoose))
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // untracked: the row is the control, tracked above
        RadioButton(selected = selected, onClick = null)
        content()
    }
}

/** Properties: Name always, then each property the notes have, the most used first, each ticked. */
@Composable
private fun PropertiesStep(facts: NewBaseGuide?, off: Set<String>, onOff: (Set<String>) -> Unit) {
    facts ?: return
    val colours = MaterialTheme.colorScheme
    PropertyLine(checked = true, enabled = false, label = "Name", kind = "File Fact", meta = "Always shown", tag = "new-base-name-property") {}
    for (each in facts.properties) {
        PropertyLine(
            checked = each.id !in off,
            enabled = true,
            label = each.id,
            kind = each.kind,
            meta = "${each.count} of ${notesWord(facts.count)}",
            tag = "new-base-property",
        ) { on -> onOff(if (on) off - each.id else off + each.id) }
    }
    if (facts.properties.isEmpty()) {
        Text("These notes have no properties yet.", Modifier.padding(horizontal = 24.dp, vertical = 12.dp), style = MaterialTheme.roles.help, color = colours.onSurfaceVariant)
    }
}

@Composable
private fun PropertyLine(checked: Boolean, enabled: Boolean, label: String, kind: String, meta: String, tag: String, onChange: (Boolean) -> Unit) {
    val colours = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .toggleable(checked, enabled = enabled, role = Role.Checkbox, onValueChange = trackedToggle("base.new.property", onChange))
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // untracked: the row is the control, tracked above
        Checkbox(checked = checked, onCheckedChange = null, enabled = enabled)
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("$kind · $meta", style = MaterialTheme.roles.meta, color = colours.onSurfaceVariant)
        }
    }
}

/** Layout: Table, Board or Cards; a Board's lanes, or Cards' pictures. */
@Composable
private fun LayoutStep(
    facts: NewBaseGuide?,
    layout: String,
    lanes: String?,
    picture: String,
    onLayout: (String) -> Unit,
    onLanes: (String) -> Unit,
    onPicture: (String) -> Unit,
) {
    facts ?: return
    val colours = MaterialTheme.colorScheme
    Column(Modifier.padding(horizontal = 16.dp).selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (each in facts.layouts) {
            val selected = layout == each.type
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 64.dp)
                    .selectable(selected, role = Role.RadioButton, onClick = trackedClick("base.new.layout") { onLayout(each.type) })
                    .background(if (selected) colours.primary.copy(alpha = 0.12f) else colours.surfaceContainerLow)
                    .padding(horizontal = 12.dp, vertical = 8.dp)
                    .testTag("new-base-layout-${each.type}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
                    Icon(layoutIcon(each.type), contentDescription = null, tint = if (selected) colours.primary else colours.onSurfaceVariant)
                }
                Column(Modifier.weight(1f)) {
                    Text(each.label, style = MaterialTheme.roles.rowLabel.copy(fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal))
                    Text(each.help, style = MaterialTheme.roles.help, color = colours.onSurfaceVariant)
                }
                if (selected) LucideGlyph("check", "Chosen", 20)
            }
        }
    }
    if (layout == "kanban") {
        SheetLabel("Lanes From")
        val choices = facts.lanes.map { each ->
            val values = each.values.take(4).joinToString(", ") + if (each.values.size > 4) ", …" else ""
            each.id to if (values.isEmpty()) each.label else "${each.label} ($values)"
        }
        ChoiceMenu(choices, lanes, "base.new.lanes", "new-base-lanes", Modifier.padding(horizontal = 16.dp).fillMaxWidth()) { onLanes(it) }
    }
    if (layout == "cards") {
        SheetLabel("Picture From")
        val choices = listOf("none" to "None", "first" to "The Note’s First Picture") + facts.properties.map { "p:${it.id}" to it.id }
        ChoiceMenu(choices, picture, "base.new.picture", "new-base-picture", Modifier.padding(horizontal = 16.dp).fillMaxWidth()) { onPicture(it) }
        SheetHelp("A property that holds a picture, or a link to one.")
    }
}

/** Name, and what the base will be; it goes where New Base was chosen. */
@Composable
private fun NameStep(
    notebookName: String,
    model: NewBaseModel,
    ask: NewBaseAsk,
    facts: NewBaseGuide?,
    choice: NewBaseChoice?,
    name: String,
    onName: (String) -> Unit,
    onMake: () -> Unit,
) {
    // The summary's words, from core, for the choice as it stands.
    val words by produceState<NewBaseGuide?>(null, choice) {
        value = choice?.let { model.guide(it.source, it) }
    }
    OutlinedTextField(
        name,
        onName,
        Modifier.fillMaxWidth().padding(horizontal = 24.dp).testTag("new-base-name").typedLength("newBase", "name", name),
        label = { Text("Name") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onMake() }),
    )
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 16.dp).testTag("new-base-summary"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val shows = (listOf("Name") + choice?.properties.orEmpty()).joinToString(", ")
        SummaryLine("Notes", words?.sourceWords ?: facts?.sourceWords.orEmpty())
        SummaryLine("Shows", shows)
        SummaryLine("First View", words?.layoutWords.orEmpty())
        SummaryLine("Goes In", ask.path ?: "$notebookName (Top Level)")
    }
}

@Composable
private fun SummaryLine(label: String, value: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, Modifier.width(96.dp), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, Modifier.weight(1f), style = MaterialTheme.roles.help)
    }
}
