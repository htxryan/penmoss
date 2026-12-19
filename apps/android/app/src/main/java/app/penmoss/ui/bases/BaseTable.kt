package app.penmoss.ui.bases

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseQueryRow
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.roles
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** A column's width on the phone, from the Mac's width in pixels. */
internal fun columnDp(reply: BaseScreenReply, id: String): Dp = ((reply.widths[id] ?: 170) * 0.62f).coerceIn(88f, 320f).dp

/** A row's height, as the view's `rowHeight` names it. */
internal fun rowHeightDp(view: BaseViewSpec): Dp = when (view.setting("rowHeight")) {
    "medium" -> 56.dp
    "tall" -> 80.dp
    else -> 44.dp
}

/** Whether a column has conditions of its own in the view's filter (its header's filter button lit). */
internal fun hasColumnFilter(reply: BaseScreenReply, id: String): Boolean {
    val tree = reply.filters.view
    val bare = noteProperty(id) ?: id
    return tree.mode == "all" && tree.items.orEmpty().any { it.kind == "condition" && (noteProperty(it.property.orEmpty()) ?: it.property) == bare }
}

/** The view's column order with [id] hidden (A1892), never leaving no columns. */
internal fun hideColumnOrder(reply: BaseScreenReply, view: BaseViewSpec, id: String): List<String> {
    val current = view.order.ifEmpty { reply.columns.map { it.id } }
    val target = noteProperty(id)
    val next = current.filter { each -> each != id && (target == null || noteProperty(each) != target) }
    return next.ifEmpty { listOf("file.name") }
}

/**
 * A base's Table on the phone (B5, B12): the first column fixed and the rest scrolling across
 * together, each header's name sorting by it (again reverses) and its filter button opening that
 * column's sheet, group sections, the summary row, and a cell's sheet on a tap.
 */
@Composable
internal fun BaseTable(
    state: BaseScreenState,
    reply: BaseScreenReply,
    view: BaseViewSpec,
    selected: Set<String> = emptySet(),
    onToggleSelect: (String) -> Unit = {},
    onOpenNote: (String) -> Unit,
    onSheet: (BaseSheet) -> Unit,
) {
    val columns = reply.columns
    if (columns.isEmpty()) {
        EmptyMessage("This view shows no properties. Choose some in More › Properties.")
        return
    }
    val across = rememberScrollState()
    val list = rememberLazyListState()
    val rowsById = reply.rows.associateBy { it.id }
    LaunchedEffect(list, reply.next) {
        snapshotFlow { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }
            .collect { last -> if (reply.next != null && last >= list.layoutInfo.totalItemsCount - 20) state.more() }
    }
    Column(Modifier.fillMaxSize().testTag("baseTable").semantics { contentDescription = "${view.name}, Table" }) {
        TableRow(reply, across, header = true) { id -> HeaderCell(state, reply, view, id, onSheet) }
        HorizontalDivider()
        if (reply.rows.isEmpty()) {
            EmptyMessage("No notes match this view’s filter.")
        } else {
            LazyColumn(Modifier.weight(1f), state = list) {
                val groups = reply.groups
                if (groups == null) {
                    items(reply.rows, key = { it.id }) { row -> DataRow(state, reply, view, row, across, selected, onToggleSelect, onOpenNote, onSheet) }
                } else {
                    groups.forEachIndexed { index, group ->
                        item(key = "group-$index") {
                            Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(group.label.ifEmpty { "None" }, Modifier.weight(1f), style = MaterialTheme.roles.listHead)
                                Text(group.count.toString(), style = MaterialTheme.roles.meta)
                            }
                        }
                        items(group.rows.mapNotNull { rowsById[it] }, key = { "${index}-${it.id}" }) { row ->
                            DataRow(state, reply, view, row, across, selected, onToggleSelect, onOpenNote, onSheet)
                        }
                    }
                }
            }
        }
        if (!view.isOff("penmossSummaryRow")) {
            HorizontalDivider()
            TableRow(reply, across, header = true) { id -> SummaryCell(reply, view, id, onSheet) }
        }
    }
}

/** One line of the table: the first column fixed, the rest in the shared across-scroll. */
@Composable
private fun TableRow(reply: BaseScreenReply, across: ScrollState, header: Boolean, height: Dp = 44.dp, selected: Boolean = false, cell: @Composable (String) -> Unit) {
    val first = reply.columns.first().id
    val bg = when {
        selected -> Modifier.background(MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.4f))
        header -> Modifier.background(MaterialTheme.colorScheme.surfaceContainerLow)
        else -> Modifier
    }
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).heightIn(min = height).then(bg)) {
        Box(Modifier.width(columnDp(reply, first)).fillMaxHeight()) { cell(first) }
        VerticalDivider()
        Row(Modifier.fillMaxHeight().horizontalScroll(across)) {
            for (column in reply.columns.drop(1)) {
                Box(Modifier.width(columnDp(reply, column.id)).fillMaxHeight()) { cell(column.id) }
            }
        }
    }
}

/** A header: tapping its name sorts, long-pressing offers Hide Column (A1892), and the filter button opens its filter. */
@Composable
private fun HeaderCell(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, id: String, onSheet: (BaseSheet) -> Unit) {
    val label = reply.columns.firstOrNull { it.id == id }?.label ?: id
    val at = view.sort.indexOfFirst { it.property == id }
    val sort = view.sort.getOrNull(at)
    val property = reply.property(id)
    val words = property?.directions ?: listOf("A to Z", "Z to A")
    val said = sort?.let { if (it.direction == "ASC") words[0] else words[1] }
    var menu by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    val canHide = !isNameColumn(id) && reply.columns.size > 1
    Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .combinedClickable(
                        role = Role.Button,
                        onClickLabel = "Sort",
                        onLongClickLabel = "Column Options",
                        onClick = trackedClick("base.column.sort") { state.change(BaseChanges.sortColumn(view.id, id)) },
                        onLongClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            menu = true
                        },
                    )
                    .semantics { contentDescription = "Sort by $label" + (said?.let { ", sorted $it" } ?: "") }
                    .padding(start = 12.dp)
                    .testTag("baseSort-$id"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (property?.source == "formula") Text("ƒx ", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(label, style = MaterialTheme.roles.listHead, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (sort != null) {
                    Icon(if (sort.direction == "ASC") Icons.Default.KeyboardArrowUp else Icons.Default.KeyboardArrowDown, contentDescription = null, Modifier.padding(start = 2.dp).size(14.dp))
                    if (view.sort.size > 1) Text("${at + 1}", style = MaterialTheme.roles.meta)
                }
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(
                    text = { Text("Hide Column") },
                    leadingIcon = { Icon(EyeOffIcon, contentDescription = null, Modifier.size(18.dp)) },
                    enabled = canHide,
                    onClick = trackedClick("base.column.hide") {
                        menu = false
                        state.change(BaseChanges.setView(view.id, "order", BaseChanges.strings(hideColumnOrder(reply, view, id))))
                    },
                    modifier = Modifier.testTag("baseColumnHide-$id"),
                )
            }
        }
        val lit = hasColumnFilter(reply, id)
        TipIconButton(
            FilterIcon,
            "Filter $label" + if (lit) ", Filtered" else "",
            onClick = trackedClick("base.column.filter") { onSheet(BaseSheet.ColumnFilter(id)) },
            modifier = Modifier.size(40.dp).testTag("baseColumnFilter-$id"),
            tint = if (lit) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** A row: its name opens the note; a note property's cell edits it (a checkbox toggles); long-press selects (PEN-352). */
@Composable
private fun DataRow(
    state: BaseScreenState,
    reply: BaseScreenReply,
    view: BaseViewSpec,
    row: BaseQueryRow,
    across: ScrollState,
    selected: Set<String>,
    onToggleSelect: (String) -> Unit,
    onOpenNote: (String) -> Unit,
    onSheet: (BaseSheet) -> Unit,
) {
    val height = rowHeightDp(view)
    val lines = if (height > 44.dp) 2 else 1
    val haptics = LocalHapticFeedback.current
    val isSelected = row.id in selected
    val selecting = selected.isNotEmpty()
    val selectClick = trackedClick("base.bulk.select") { onToggleSelect(row.id) }
    Column {
        TableRow(reply, across, header = false, height = height, selected = isSelected) { id ->
            val name = noteProperty(id)
            val type = name?.let { reply.schema[it]?.type ?: reply.property(id)?.type }
            val tap: (() -> Unit)? = when {
                selecting -> selectClick
                isNameColumn(id) -> trackedClick("base.cell.open") { onOpenNote(row.id) }
                name == null -> null
                type == "checkbox" -> trackedClick("base.cell.check") {
                    val now = (row.values[id] as? JsonPrimitive)?.booleanOrNull == true
                    state.setCell(row.id, name, JsonPrimitive(!now))
                }
                type == "select" || type == "multiselect" -> trackedClick("base.cell.choose") { onSheet(BaseSheet.Cell(row.id, id)) }
                else -> trackedClick("base.cell.edit") { onSheet(BaseSheet.Cell(row.id, id)) }
            }
            Box(
                Modifier
                    .fillMaxSize()
                    .heightIn(min = height)
                    // untracked: tap and selectClick are trackedClick handlers chosen above
                    .combinedClickable(
                        role = Role.Button,
                        onLongClickLabel = if (isSelected) "Deselect" else "Select",
                        onClick = tap ?: {},
                        onLongClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            selectClick()
                        },
                    )
                    .padding(horizontal = 12.dp, vertical = 6.dp)
                    .testTag("baseCell-${row.id}-$id"),
                contentAlignment = Alignment.CenterStart,
            ) { CellValue(reply, row, id, maxLines = lines) }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
    }
}

/** A column's summary, or Summarise, opening the summary sheet. */
@Composable
private fun SummaryCell(reply: BaseScreenReply, view: BaseViewSpec, id: String, onSheet: (BaseSheet) -> Unit) {
    val label = reply.columns.firstOrNull { it.id == id }?.label ?: id
    val name = view.summaries[id]
    val summary = reply.summaries[id]
    val text = when {
        name == null -> null
        summary?.error != null -> "Error"
        else -> "$name ${displayText(summary?.value)}".trim()
    }
    Box(
        Modifier
            .fillMaxSize()
            .heightIn(min = 44.dp)
            .clickable(role = Role.Button, onClick = trackedClick("base.summary.open") { onSheet(BaseSheet.Summary(id)) })
            .semantics { contentDescription = "Summary of $label" + (text?.let { ": $it" } ?: "") }
            .padding(horizontal = 12.dp)
            .testTag("baseSummary-$id"),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(text ?: "Summarise", style = MaterialTheme.roles.meta, color = if (text == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    Spacer(Modifier.height(0.dp))
}
