package app.penmoss.git.firstrun

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.ui.common.LucideGlyph
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.roles

/*
 * Pick Folder's tree, shared (A1620, A1703; PEN-274): the bar above it (Filter Folders and one
 * square Collapse All / Expand All) and each folder's row. The first run's Pick Folder
 * (FirstRunFolderPick.kt) and Guided New Base's Notes step (ui/bases/NewBaseSheet.kt) draw the
 * same tree, each with its own tracked ids and test tags, as the Mac's FolderTreeRows.tsx.
 */

/**
 * A tree's ids, each written out (an id is never built from data): its controls' tracked ids,
 * and the start of its test tags (`first-run-folder` → `-option`, `-toggle`, `-filter`, `-all` …).
 */
internal data class FolderTreeIds(
    /** A folder's radio. */
    val choose: String,
    val toggle: String,
    val open: String,
    val clearFilter: String,
    val expandAll: String,
    val tag: String,
)

/** Filter Folders, and Collapse All or Expand All while nothing is filtered. */
@Composable
internal fun FolderTreeBar(
    ids: FolderTreeIds,
    filter: String,
    onFilter: (String) -> Unit,
    /** Some folder is open: the button collapses them all. */
    anyOpen: Boolean,
    /** A filter is on: every folder it keeps is open, so the button waits. */
    filtered: Boolean,
    onAll: () -> Unit,
) {
    val colours = MaterialTheme.colorScheme
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            filter,
            onFilter,
            Modifier.weight(1f).testTag("${ids.tag}-filter"),
            placeholder = { Text("Filter Folders") },
            leadingIcon = { LucideGlyph("search", null, 20) },
            trailingIcon = if (filter.isEmpty()) null else ({
                Box(Modifier.size(44.dp).clickable(role = Role.Button, onClickLabel = "Clear Filter", onClick = trackedClick(ids.clearFilter) { onFilter("") }).testTag("${ids.tag}-clear"), contentAlignment = Alignment.Center) {
                    LucideGlyph("x", "Clear Filter", 20)
                }
            }),
            singleLine = true,
        )
        Box(
            Modifier
                .size(56.dp)
                .border(1.dp, colours.outlineVariant)
                .clickable(enabled = !filtered, role = Role.Button, onClickLabel = if (anyOpen) "Collapse All" else "Expand All", onClick = trackedClick(ids.expandAll, onAll))
                .testTag("${ids.tag}-all"),
            contentAlignment = Alignment.Center,
        ) { LucideGlyph(if (anyOpen) "chevrons-down-up" else "chevrons-up-down", if (anyOpen) "Collapse All" else "Expand All", 20) }
    }
}

/**
 * One folder in Pick Folder's tree, as the canvas draws it: a guide line for each level above
 * (the accent on the chosen folder's own line), a chevron when it holds folders, then the row
 * itself: its folder icon, name, count while closed, and a tick when chosen. A folder holding a
 * notebook has the notebook's icon and name instead, and isn't a place for another. [detail],
 * when given, is the line under its name (Guided New Base: how many notes it holds).
 */
@Composable
internal fun FolderTreeRow(
    ids: FolderTreeIds,
    name: String,
    guides: List<Boolean>,
    selected: Boolean,
    onLine: Boolean,
    dim: Boolean,
    count: Int?,
    notebook: FolderNotebook?,
    alreadyAdded: Boolean,
    made: Boolean,
    expanded: Boolean?,
    highlight: String?,
    onOpen: (() -> Unit)?,
    detail: String? = null,
    onToggle: () -> Unit,
    onSelect: () -> Unit,
) {
    val colours = MaterialTheme.colorScheme
    val accent = colours.primary
    // As tall as its words when they are large; its guides and its chevron as tall as it.
    Row(Modifier.fillMaxWidth().heightIn(min = if (notebook != null) 56.dp else 44.dp).height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
        for (lit in guides) {
            Box(Modifier.width(18.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
                Box(Modifier.width(1.dp).fillMaxHeight().background(if (lit) accent.copy(alpha = 0.55f) else colours.outlineVariant))
            }
        }
        Box(
            Modifier.width(30.dp).fillMaxHeight().then(
                if (expanded != null) Modifier.clickable(role = Role.Button, onClickLabel = if (expanded) "Collapse" else "Expand", onClick = trackedClick(ids.toggle, onToggle)).testTag("${ids.tag}-toggle") else Modifier,
            ),
            contentAlignment = Alignment.Center,
        ) {
            if (expanded != null) {
                CompositionLocalProvider(LocalContentColor provides colours.onSurfaceVariant) {
                    LucideGlyph(if (expanded) "chevron-down" else "chevron-right", if (expanded) "Collapse $name" else "Expand $name", 20)
                }
            }
        }
        Row(
            Modifier
                .weight(1f)
                .fillMaxHeight()
                .then(if (notebook == null) Modifier.selectable(selected, role = Role.RadioButton, onClick = trackedClick(ids.choose, onSelect)) else Modifier)
                .background(if (selected) accent.copy(alpha = 0.18f) else Color.Transparent)
                .padding(start = 4.dp, end = 10.dp)
                .testTag(if (notebook != null) "${ids.tag}-notebook" else "${ids.tag}-option")
                .semantics { if (expanded != null) stateDescription = if (expanded) "Expanded" else "Collapsed" },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            CompositionLocalProvider(
                LocalContentColor provides if (notebook != null || selected || onLine) accent else colours.onSurfaceVariant,
            ) { LucideGlyph(if (notebook != null) "notebook" else "folder", null, 20) }
            Column(Modifier.weight(1f).padding(vertical = 2.dp)) {
                Text(
                    highlighted(name, highlight, accent),
                    style = MaterialTheme.roles.rowLabel.copy(fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal),
                    color = if (dim) colours.onSurfaceVariant else colours.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                when {
                    notebook != null -> Text(
                        if (alreadyAdded) "Notebook: ${notebook.name} · Already Added" else "Notebook: ${notebook.name}",
                        Modifier.testTag("${ids.tag}-notebook-chip"),
                        style = MaterialTheme.roles.meta,
                        color = accent,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    made -> Text("New, made at the first sync", style = MaterialTheme.roles.meta, color = colours.onSurfaceVariant)
                    detail != null -> Text(detail, style = MaterialTheme.roles.meta, color = colours.onSurfaceVariant)
                }
            }
            if (count != null) {
                Text(
                    "$count",
                    Modifier.background(colours.surfaceContainerHigh, RoundedCornerShape(10.dp)).padding(horizontal = 6.dp),
                    style = MaterialTheme.roles.meta,
                    color = colours.onSurfaceVariant,
                )
            }
            if (selected) CompositionLocalProvider(LocalContentColor provides accent) { LucideGlyph("check", "Chosen", 20) }
            if (onOpen != null) Plain("Open", "${ids.tag}-open", "folder-open", onClick = onOpen, event = ids.open)
        }
    }
}

/** [name] with each match of [query] in the accent and bold, as the filter finds it. */
internal fun highlighted(name: String, query: String?, mark: Color) = buildAnnotatedString {
    if (query.isNullOrEmpty()) { append(name); return@buildAnnotatedString }
    var at = 0
    while (true) {
        val hit = name.indexOf(query, at, ignoreCase = true)
        if (hit < 0) { append(name.substring(at)); break }
        append(name.substring(at, hit))
        withStyle(SpanStyle(color = mark, fontWeight = FontWeight.SemiBold)) { append(name.substring(hit, hit + query.length)) }
        at = hit + query.length
    }
}
