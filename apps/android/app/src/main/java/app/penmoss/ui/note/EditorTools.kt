package app.penmoss.ui.note

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.PopupProperties
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.editor.BlockChoices
import app.penmoss.editor.FindOptions
import app.penmoss.editor.FindState
import app.penmoss.editor.FormatState
import app.penmoss.editor.NoteCounts
import app.penmoss.editor.NoteTools
import app.penmoss.engine.bridge.BlockAction
import app.penmoss.engine.bridge.BlockEntry
import app.penmoss.engine.bridge.BlockPurpose
import app.penmoss.engine.bridge.FindPattern
import app.penmoss.engine.bridge.PluginActionOffer
import app.penmoss.ui.bases.SlidersIcon
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.byItsWords
import app.penmoss.ui.common.roles
import app.penmoss.ui.open

/*
 * The note screen's editor tools (T40 P8): the ⋮ menu's copies, Markdown source, Find in note
 * and Word count; the find bar; the + sheet and Turn into; and the format bar's Block menu.
 */

/** The note's counts (NT24), as the web's status bar reads them, and the selection's. */
@Composable
internal fun WordCountDialog(counts: NoteCounts?, onDismiss: () -> Unit) {
    rememberTrackedDialog("wordCount")
    PenmossDialog(
        title = "Word Count",
        onDismiss = onDismiss,
        confirm = { DialogButton("OK", event = "dialog.close", onClick = onDismiss) },
    ) {
        Column(Modifier.testTag("wordCount"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (counts == null) {
                Text("Counting…")
            } else {
                Text(NoteCounts.wordsLabel(counts.words))
                Text(NoteCounts.charactersLabel(counts.characters))
                NoteCounts.readingLabel(counts.minutes)?.let { Text(it) }
                counts.selectionLabel?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
            }
        }
    }
}

/** What the find bar searches (ED18, PEN-360): the editor page's find, or a fake in tests. */
interface FindTarget {
    /** Searches for [query] with [options]; an empty query clears the matches. */
    fun find(query: String, options: FindOptions)

    fun step(forward: Boolean)

    /** Replaces the current match, or every one ([all]). */
    fun replace(replacement: String, all: Boolean)

    fun clear()
}

/**
 * The editor page's own find (PEN-360), through [NoteTools]: the search the Mac and the web run,
 * with their options and Replace, over the note or its Markdown source (A481 is replaced).
 */
class EditorFind(private val tools: NoteTools) : FindTarget {
    override fun find(query: String, options: FindOptions) = tools.find(query, options)

    override fun step(forward: Boolean) = tools.findStep(forward)

    override fun replace(replacement: String, all: Boolean) = tools.findReplace(replacement, all)

    override fun clear() = tools.findClose()
}

/**
 * What opened the bar, or asked it again: Find (⋮, Ctrl+F), Find and Replace (Ctrl+H), or the
 * next or previous match (F3, Shift+F3; [step] 1 or -1). Each request is new by [seq].
 */
data class FindRequest(val replace: Boolean = false, val step: Int = 0, val seq: Int = 0)

/** "3 of 12", "No Matches", "Not a Valid Pattern", or nothing yet: core's `findCountLabel`. */
internal fun findLabel(query: String, state: FindState): String {
    if (query.isEmpty() || state.pattern == FindPattern.EMPTY) return ""
    if (state.pattern == FindPattern.INVALID) return "Not a Valid Pattern"
    if (state.count == 0) return "No Matches"
    val total = if (state.count >= MAX_FIND_MATCHES) "1,000+" else state.count.toString()
    if (state.current >= 0) return "${state.current + 1} of $total"
    return if (state.count == 1) "1 Match" else "$total Matches"
}

private const val MAX_FIND_MATCHES = 1000

/** What Replace All does, in the Mac's words: what each match becomes, and the ones in links that stay. */
internal fun replaceAllBody(replacement: String, inLinks: Int): String {
    val each = if (replacement.isEmpty()) "Each is taken out of the note." else "Each becomes “$replacement”."
    val stay = when (inLinks) {
        0 -> ""
        1 -> " The one in a link stays."
        else -> " The $inLinks in links stay."
    }
    return "$each Undo takes them all back.$stay"
}

/** Find Options' toggles: the web's, in its order, each counted by its own name. */
private val FIND_OPTIONS = listOf(
    Triple("Match Case", "editor.find.match-case") { o: FindOptions -> o.matchCase } to { o: FindOptions -> o.copy(matchCase = !o.matchCase) },
    Triple("Whole Word", "editor.find.whole-word") { o: FindOptions -> o.wholeWord } to { o: FindOptions -> o.copy(wholeWord = !o.wholeWord) },
    Triple("Regular Expression", "editor.find.regex") { o: FindOptions -> o.regex } to { o: FindOptions -> o.copy(regex = !o.regex) },
)

/**
 * Find and Replace in the note (ED18, PEN-360), as on the Mac and the web: a bar under the top bar
 * with Show Replace, the query, "3 of 12", Previous and Next, Find Options (Match Case, Whole Word,
 * Regular Expression) and Close; Replace's row has the replacement, Replace and Replace All…, which
 * asks first. Enter goes to the next match; closing clears the highlights.
 */
@Composable
internal fun FindBar(
    target: FindTarget,
    state: FindState,
    onClose: () -> Unit,
    request: FindRequest = FindRequest(),
    /** Changes with what shows (the note or its source): the matches are found again. */
    refresh: Any? = null,
) {
    var query by rememberSaveable { mutableStateOf("") }
    var replacement by rememberSaveable { mutableStateOf("") }
    var matchCase by rememberSaveable { mutableStateOf(false) }
    var wholeWord by rememberSaveable { mutableStateOf(false) }
    var regex by rememberSaveable { mutableStateOf(false) }
    val options = FindOptions(matchCase, wholeWord, regex)
    var showReplace by rememberSaveable { mutableStateOf(request.replace) }
    var optionsOpen by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val replaceFocus = remember { FocusRequester() }
    DisposableEffect(target) { onDispose { target.clear() } }
    LaunchedEffect(request.seq) {
        if (request.replace) showReplace = true
        when {
            request.step != 0 && query.isNotEmpty() -> target.step(request.step > 0)
            request.replace && state.editable -> replaceFocus.requestFocus()
            else -> focus.requestFocus()
        }
    }
    LaunchedEffect(query, options, refresh) { target.find(query, options) }
    val canStep = state.count > 0 && query.isNotEmpty()
    val canReplace = canStep && state.editable && state.replaceable > 0
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, modifier = Modifier.fillMaxWidth().testTag("findBar")) {
        Column(Modifier.fillMaxWidth()) {
            Row(Modifier.fillMaxWidth().padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(
                    onClick = trackedClick("editor.find.toggle-replace") { showReplace = !showReplace },
                    enabled = state.editable,
                    modifier = Modifier.testTag("findToggleReplace"),
                ) {
                    Icon(
                        if (showReplace) Icons.Default.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                        contentDescription = if (showReplace) "Hide Replace" else "Show Replace",
                    )
                }
                TextField(
                    value = query,
                    onValueChange = { query = it.take(NoteTools.MAX_FIND_QUERY) },
                    placeholder = { Text("Find in Note", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    textStyle = LocalTextStyle.current.byItsWords(),
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { if (canStep) target.step(true) }),
                    colors = findFieldColors(),
                    modifier = Modifier.weight(1f).focusRequester(focus).testTag("findQuery")
                        // Named once text is typed too, when the placeholder is gone (review nit).
                        .semantics { contentDescription = "Find in Note" },
                )
                Text(
                    findLabel(query, state),
                    style = MaterialTheme.roles.meta,
                    color = if (state.pattern == FindPattern.INVALID) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .padding(horizontal = 4.dp)
                        .testTag("findCount")
                        .semantics { liveRegion = LiveRegionMode.Polite },
                )
                IconButton(onClick = trackedClick("editor.find.previous") { target.step(false) }, enabled = canStep, modifier = Modifier.testTag("findPrevious")) {
                    Icon(Icons.Default.KeyboardArrowUp, contentDescription = "Previous Match")
                }
                IconButton(onClick = trackedClick("editor.find.next") { target.step(true) }, enabled = canStep, modifier = Modifier.testTag("findNext")) {
                    Icon(Icons.Default.KeyboardArrowDown, contentDescription = "Next Match")
                }
                Box {
                    IconButton(
                        onClick = trackedClick("editor.find.options") { optionsOpen = true },
                        modifier = Modifier.testTag("findOptions"),
                    ) {
                        Icon(
                            SlidersIcon,
                            contentDescription = "Find Options",
                            tint = if (matchCase || wholeWord || regex) MaterialTheme.colorScheme.primary else LocalContentColor.current,
                        )
                    }
                    DropdownMenu(expanded = optionsOpen, onDismissRequest = { optionsOpen = false }) {
                        for ((named, toggle) in FIND_OPTIONS) {
                            val (label, event, on) = named
                            val checked = on(options)
                            DropdownMenuItem(
                                text = { Text(label) },
                                trailingIcon = { if (checked) Icon(Icons.Default.Check, contentDescription = null) },
                                onClick = trackedClick(event) {
                                    optionsOpen = false
                                    val next = toggle(options)
                                    matchCase = next.matchCase
                                    wholeWord = next.wholeWord
                                    regex = next.regex
                                },
                                modifier = Modifier.testTag("findOption:$event").semantics {
                                    role = Role.Checkbox
                                    selected = checked
                                },
                            )
                        }
                    }
                }
                IconButton(onClick = trackedClick("editor.find.close", onClose), modifier = Modifier.testTag("findClose")) {
                    Icon(Icons.Default.Close, contentDescription = "Close Find")
                }
            }
            if (showReplace && state.editable) {
                ReplaceRow(
                    replacement,
                    onChange = { replacement = it },
                    focus = replaceFocus,
                    enabled = canReplace,
                    onReplace = { target.replace(replacement, all = false) },
                    onReplaceAll = { confirming = true },
                )
            }
            if (confirming && canReplace) {
                ConfirmDialog(
                    title = if (state.replaceable == 1) "Replace 1 Match?" else "Replace All ${state.replaceable} Matches?",
                    body = replaceAllBody(replacement, state.fixed),
                    confirmLabel = "Replace All",
                    confirmEvent = "editor.find.replace-all-confirm",
                    cancelEvent = "editor.find.replace-all-cancel",
                    onConfirm = {
                        confirming = false
                        target.replace(replacement, all = true)
                    },
                    onDismiss = { confirming = false },
                    confirmTag = "findReplaceAllConfirm",
                    dialog = "findReplaceAll",
                )
            }
        }
    }
}

@Composable
private fun findFieldColors() = TextFieldDefaults.colors(
    focusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
    unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
)

/** From this text size the replacement has a row of its own: beside the answers it had no room for a word. */
private const val STACKED_REPLACE_SCALE = 1.3f

/** The replacement, Replace and Replace All…: one row, or two with large text. */
@Composable
private fun ReplaceRow(
    replacement: String,
    onChange: (String) -> Unit,
    focus: FocusRequester,
    enabled: Boolean,
    onReplace: () -> Unit,
    onReplaceAll: () -> Unit,
) {
    val field = @Composable { modifier: Modifier ->
        TextField(
            value = replacement,
            onValueChange = { onChange(it.take(NoteTools.MAX_FIND_QUERY)) },
            placeholder = { Text("Replace With", maxLines = 1, overflow = TextOverflow.Ellipsis) },
            textStyle = LocalTextStyle.current.byItsWords(),
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { if (enabled) onReplace() }),
            colors = findFieldColors(),
            modifier = modifier.focusRequester(focus).testTag("findReplacement")
                .semantics { contentDescription = "Replace With" },
        )
    }
    val answers = @Composable {
        TextButton(
            onClick = trackedClick("editor.find.replace", onReplace),
            enabled = enabled,
            modifier = Modifier.testTag("findReplace"),
        ) { Text("Replace") }
        TextButton(
            onClick = trackedClick("editor.find.replace-all", onReplaceAll),
            enabled = enabled,
            modifier = Modifier.testTag("findReplaceAll"),
        ) { Text("Replace All…") }
    }
    Column(Modifier.fillMaxWidth().padding(start = 48.dp, end = 4.dp)) {
        if (LocalDensity.current.fontScale < STACKED_REPLACE_SCALE) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                field(Modifier.weight(1f))
                answers()
            }
        } else {
            field(Modifier.fillMaxWidth())
            Row(Modifier.align(Alignment.End)) { answers() }
        }
    }
}

/**
 * The + sheet (ED4) and Turn into (ED5): the slash menu's catalogue as a bottom sheet, with
 * search. The page filters and ranks as the slash menu does: each search asks it again
 * ([onQuery]), and [choices] is its latest answer for this [purpose].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BlockSheet(
    purpose: BlockPurpose,
    choices: BlockChoices?,
    onQuery: (String) -> Unit,
    onPick: (BlockEntry) -> Unit,
    onDismiss: () -> Unit,
) {
    var query by rememberSaveable(purpose) { mutableStateOf("") }
    LaunchedEffect(purpose, query) { onQuery(query) }
    val items = choices?.takeIf { it.purpose == purpose && it.query == query }?.items
    val tracked = rememberTrackedDialog("blockPicker")
    ModalBottomSheet(onDismissRequest = onDismiss, modifier = Modifier.testTag("blockSheet")) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            SheetTitle(if (purpose == BlockPurpose.INSERT) "Insert" else "Turn Into", Modifier.padding(bottom = 8.dp), padded = false)
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text(if (purpose == BlockPurpose.INSERT) "Search blocks" else "Search kinds") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = {
                    items?.firstOrNull()?.let { first ->
                        tracked.done()
                        onPick(first)
                    }
                }),
                modifier = Modifier.fillMaxWidth().testTag("blockSearch").typedLength("blockPicker", "query", query),
            )
            when {
                items == null -> Unit
                items.isEmpty() -> Text(
                    if (purpose == BlockPurpose.INSERT && query.isEmpty()) "Nothing can be inserted here." else if (query.isEmpty()) "This can’t be turned into another kind here." else "No blocks match.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(vertical = 16.dp).testTag("blockNone"),
                )
                else -> LazyColumn(Modifier.heightIn(max = 480.dp).padding(vertical = 8.dp)) {
                    items(items, key = { it.id }) { entry -> BlockRow(entry, tracked.done { onPick(entry) }) }
                }
            }
        }
    }
}

@Composable
private fun BlockRow(entry: BlockEntry, onClick: () -> Unit) {
    val active = entry.active == true
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = trackedClick("editor.block-sheet.pick", onClick))
            .semantics(mergeDescendants = true) { selected = active }
            .testTag("block-${entry.id}")
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // The slash menu's glyph, in a tile as the web's menu shows it.
        Surface(
            shape = RectangleShape,
            color = if (active) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh,
            // The glyph ("H1", "{}") says nothing the label does not (review nit).
            modifier = Modifier.size(36.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Text(
                    entry.icon,
                    style = MaterialTheme.roles.item,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                    modifier = Modifier.semantics { hideFromAccessibility() },
                )
            }
        }
        Text(entry.label, style = MaterialTheme.roles.rowLabel, modifier = Modifier.weight(1f))
        entry.hint?.let {
            Text(
                it,
                style = MaterialTheme.roles.meta,
                fontFamily = FontFamily.Monospace,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                // Markdown punctuation read aloud is noise: the hint is for the eye.
                modifier = Modifier.widthIn(max = 120.dp).semantics { hideFromAccessibility() },
                maxLines = 1,
            )
        }
    }
}

/**
 * The format bar's Block button (ED5, _adapted_ from the drag handle): Move up, Move down,
 * Turn into…, Duplicate block and Delete block, in a menu that leaves the keyboard open; below
 * them, the plugins' editor actions that apply at the caret (PEN-367), as the Mac's commands.
 */
@Composable
internal fun BlockMenuButton(
    state: FormatState,
    onAction: (BlockAction) -> Unit,
    onTurnInto: () -> Unit,
    onPluginAction: (PluginActionOffer) -> Unit = {},
) {
    var open by remember { mutableStateOf(false) }
    Box {
        BarTool("Block Actions", EditorIcons.Block, tag = "blockMenu", event = "editor.format.block") { open = true }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            properties = PopupProperties(focusable = false),
        ) {
            val close = { open = false }
            BlockMenuItem("Move Up", "blockMoveUp", state.canMoveUp, close, event = "editor.block.move-up") { onAction(BlockAction.MOVE_UP) }
            BlockMenuItem("Move Down", "blockMoveDown", state.canMoveDown, close, event = "editor.block.move-down") { onAction(BlockAction.MOVE_DOWN) }
            BlockMenuItem("Turn Into…", "blockTurnInto", state.canTurnInto, close, event = "editor.block.turn-into", action = onTurnInto)
            BlockMenuItem("Duplicate Block", "blockDuplicate", true, close, event = "editor.block.duplicate") { onAction(BlockAction.DUPLICATE) }
            BlockMenuItem("Delete Block", "blockDelete", true, close, event = "editor.block.delete") { onAction(BlockAction.DELETE) }
            if (state.actions.isNotEmpty()) HorizontalDivider()
            for (offer in state.actions) {
                BlockMenuItem(offer.title, "pluginAction-${offer.plugin}-${offer.id}", true, close, event = "editor.block.plugin-action") { onPluginAction(offer) }
            }
        }
    }
}

/** One item of the Block menu: it closes the menu, then does [action], counted as [event]; it never takes the focus. */
@Composable
private fun BlockMenuItem(label: String, tag: String, enabled: Boolean, close: () -> Unit, event: String, action: () -> Unit) {
    DropdownMenuItem(
        text = { Text(label) },
        enabled = enabled,
        onClick = trackedClick(event) {
            close()
            action()
        },
        modifier = Modifier.focusProperties { canFocus = false }.testTag(tag),
    )
}

/** A bar button for the tools (the bar's own style: 44 dp, never taking the focus). */
@Composable
internal fun BarTool(
    label: String,
    icon: ImageVector,
    tag: String,
    enabled: Boolean = true,
    /** The button's tracked id (PEN-137). */
    event: String,
    onClick: () -> Unit,
) {
    val colours = MaterialTheme.colorScheme
    Surface(
        onClick = trackedClick(event, onClick),
        enabled = enabled,
        shape = RectangleShape,
        color = colours.surfaceContainer,
        contentColor = if (enabled) colours.onSurface else colours.onSurface.copy(alpha = 0.38f),
        modifier = Modifier
            .focusProperties { canFocus = false }
            .size(44.dp)
            .testTag(tag)
            .semantics {
                contentDescription = label
                role = Role.Button
            },
    ) {
        Box(contentAlignment = Alignment.Center) { Icon(icon, contentDescription = null, modifier = Modifier.size(22.dp)) }
    }
}
