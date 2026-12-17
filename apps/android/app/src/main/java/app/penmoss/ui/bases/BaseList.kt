package app.penmoss.ui.bases

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.BaseQueryRow
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.roles
import kotlinx.serialization.json.JsonPrimitive

/** A List's markers (PEN-376), from the file's `markers`: `bullet` (absent), `number` or `none`. */
internal fun listMarkersOf(view: BaseViewSpec): String = when (view.setting("markers")) {
    "number" -> "number"
    "none" -> "none"
    else -> "bullet"
}

/** Whether a List shows the properties after the first as indented lines (`indentProperties`). */
internal fun indentsProperties(view: BaseViewSpec): Boolean = (view.settings["indentProperties"] as? JsonPrimitive)?.content == "true"

/** What joins a List item's properties on its line; a comma by default, as the Mac's. */
internal const val DEFAULT_LIST_SEPARATOR = ", "

internal fun listSeparatorOf(view: BaseViewSpec): String = view.setting("separator")?.takeIf { it.length <= 8 } ?: DEFAULT_LIST_SEPARATOR

/**
 * List (PEN-376): the view's notes as bullets, numbers or a plain list, as the Mac draws them.
 * Each item's line is the view's first property (the note's name unless the order puts another
 * first) and opens the note; the rest follow on the line, joined by the separator, or as
 * indented lines. A grouped view shows a list under each group's name, numbered afresh.
 */
@Composable
internal fun BaseList(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onOpenNote: (String) -> Unit) {
    if (reply.rows.isEmpty()) {
        EmptyMessage("No notes match this view’s filter.")
        return
    }
    val ids = reply.columns.map { it.id }.ifEmpty { listOf("file.name") }
    val first = ids.first()
    val rest = ids.drop(1)
    val markers = listMarkersOf(view)
    val indent = indentsProperties(view)
    val separator = listSeparatorOf(view)
    val rowsById = reply.rows.associateBy { it.id }
    val list = rememberLazyListState()
    LaunchedEffect(list, reply.next) {
        snapshotFlow { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }
            .collect { last -> if (reply.next != null && last >= list.layoutInfo.totalItemsCount - 12) state.more() }
    }
    LazyColumn(
        state = list,
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
        modifier = Modifier.fillMaxSize().testTag("baseList").semantics { contentDescription = "${view.name}, List" },
    ) {
        val items: LazyListScope.(List<BaseQueryRow>, String) -> Unit = { rows, key ->
            itemsIndexed(rows, key = { _, row -> "$key-${row.id}" }) { index, row ->
                ListItem(reply, row, index, markers, first, rest, indent, separator) { onOpenNote(row.id) }
            }
        }
        val groups = reply.groups
        if (groups == null) {
            items(reply.rows, "all")
        } else {
            groups.forEachIndexed { index, group ->
                item(key = "group-$index") {
                    Row(Modifier.fillMaxWidth().padding(top = if (index == 0) 0.dp else 16.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(group.label.ifEmpty { "None" }, Modifier.weight(1f), style = MaterialTheme.roles.listHead)
                        Text(group.count.toString(), style = MaterialTheme.roles.meta)
                    }
                }
                items(group.rows.mapNotNull { rowsById[it] }, "g$index")
            }
        }
    }
}

@Composable
private fun ListItem(
    reply: BaseScreenReply,
    row: BaseQueryRow,
    index: Int,
    markers: String,
    first: String,
    rest: List<String>,
    indent: Boolean,
    separator: String,
    onOpen: () -> Unit,
) {
    val shown = rest.filter { displayText(row.values[it]).isNotEmpty() }
    val marker = when (markers) {
        "number" -> "${index + 1}."
        "none" -> null
        else -> "•"
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = trackedClick("base.list.open", onOpen))
            .padding(vertical = 6.dp)
            .testTag("baseListItem-${row.id}"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (marker != null) {
            Text(marker, Modifier.widthIn(min = 18.dp), style = MaterialTheme.roles.item, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Column(Modifier.weight(1f)) {
            val line = if (isNameColumn(first) || displayText(row.values[first]).isEmpty()) "file.name" else first
            if (indent || shown.isEmpty()) {
                CellValue(reply, row, line, maxLines = 2)
                for (id in shown) {
                    val label = reply.property(id)?.label ?: id
                    Column(Modifier.padding(start = 12.dp, top = 2.dp).semantics { contentDescription = label }) {
                        CellValue(reply, row, id, maxLines = 2)
                    }
                }
            } else {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    CellValue(reply, row, line, maxLines = 2)
                    Text(
                        shown.joinToString(separator) { valueTexts(row.values[it]).joinToString(", ") },
                        style = MaterialTheme.roles.meta,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                    )
                }
            }
        }
    }
}
