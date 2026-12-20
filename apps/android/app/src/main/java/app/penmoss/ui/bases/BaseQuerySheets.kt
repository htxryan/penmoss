package app.penmoss.ui.bases

import android.content.ClipData
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseSortSpec
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.TextButton
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseSortSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseSort")
    val sorts = view.sort
    val save = { next: List<BaseSortSpec> -> state.change(BaseChanges.setView(view.id, "sort", if (next.isEmpty()) JsonNull else BaseChanges.sorts(next))) }
    val sortable = reply.properties.filter { it.id != "file.backlinks" }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Sort", tracked.done(onDismiss))
        SheetBody("baseSortSheet") {
            if (sorts.isEmpty()) SheetHelp("No sort: notes show by name.")
            sorts.forEachIndexed { index, sort ->
                val property = reply.property(sort.property)
                SheetLabel(if (index == 0) "Sort By" else "Then By")
                PropertyMenu(sortable, sort.property, "base.sort.property", "baseSortProperty-$index") { id ->
                    save(sorts.mapIndexed { i, each -> if (i == index) each.copy(property = id) else each })
                }
                val words = property?.directions ?: listOf("A to Z", "Z to A")
                Segments(listOf("ASC" to words[0], "DESC" to words[1]), sort.direction, "base.sort.direction", "baseSortDirection-$index") { dir ->
                    save(sorts.mapIndexed { i, each -> if (i == index) each.copy(direction = dir) else each })
                }
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                    if (index > 0) {
                        TextButton(onClick = trackedClick("base.sort.move") { save(sorts.toMutableList().apply { add(index - 1, removeAt(index)) }) }) { Text("Move Up") }
                    }
                    TextButton(onClick = trackedClick("base.sort.remove") { save(sorts.filterIndexed { i, _ -> i != index }) }, modifier = Modifier.testTag("baseSortRemove-$index")) { Text("Remove") }
                }
            }
            TextButton(
                onClick = trackedClick("base.sort.add") {
                    val next = sortable.firstOrNull { p -> sorts.none { it.property == p.id } } ?: return@trackedClick
                    save(sorts + BaseSortSpec(next.id, "ASC"))
                },
                modifier = Modifier.padding(horizontal = 12.dp).testTag("baseSortAdd"),
            ) { Text("Add Sort") }
            SheetHelp("Only ${view.name} sorts this way; each view keeps its own.")
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseGroupSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseGroup")
    val by = view.groupBy
    val save = { property: String?, direction: String ->
        state.change(
            BaseChanges.setView(
                view.id,
                "groupBy",
                property?.let { buildJsonObject { put("property", it); put("direction", direction) } } ?: JsonNull,
            ),
        )
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Group", tracked.done(onDismiss))
        SheetBody("baseGroupSheet") {
            SheetAction("None", "baseGroup-none", "base.group.property", { save(null, "ASC") }, checked = by == null)
            for (property in reply.properties) {
                SheetAction(property.label, "baseGroup-${property.id}", "base.group.property", { save(property.id, by?.direction ?: "ASC") }, checked = by?.property == property.id)
            }
            if (by != null) {
                val words = reply.property(by.property)?.directions ?: listOf("A to Z", "Z to A")
                SheetLabel("Direction")
                Segments(listOf("ASC" to words[0], "DESC" to words[1]), by.direction, "base.group.direction", "baseGroupDirection") { save(by.property, it) }
            }
            SheetHelp("A Select follows its options’ order.")
        }
    }
}

/** Results: how many notes the view shows, and its rows copied or shared. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseResultsSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit, say: (Said) -> Unit) {
    val tracked = rememberTrackedDialog("baseResults")
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboard.current
    val context = LocalContext.current
    val limits = listOf(null, 10, 25, 50, 100).let { if (view.limit != null && view.limit !in it) it + view.limit else it }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Results", tracked.done(onDismiss))
        SheetBody("baseResultsSheet") {
            SheetLabel("Show at Most")
            for (limit in limits) {
                SheetAction(
                    if (limit == null) "All Notes" else "$limit Notes",
                    "baseLimit-${limit ?: "all"}",
                    "base.results.limit",
                    { state.change(BaseChanges.setView(view.id, "limit", limit?.let(::JsonPrimitive) ?: JsonNull)) },
                    checked = view.limit == limit,
                )
            }
            HorizontalDivider()
            SheetAction("Copy as Table", "baseCopyTable", "base.results.copy", {
                scope.launch {
                    val text = state.export("markdown")
                    if (text == null) {
                        say(Said("Couldn’t copy the table", SnackbarTone.Error))
                    } else {
                        clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("${view.name}.md", text)))
                        say(Said("Copied as a table", SnackbarTone.Done))
                    }
                }
            })
            SheetAction("Share CSV…", "baseShareCsv", "base.results.export", {
                scope.launch {
                    val text = state.export("csv") ?: return@launch say(Said("Couldn’t make the CSV", SnackbarTone.Error))
                    val share = Intent(Intent.ACTION_SEND).apply {
                        type = "text/csv"
                        putExtra(Intent.EXTRA_SUBJECT, "${Items.noteTitle(reply.base.title)}.csv")
                        putExtra(Intent.EXTRA_TEXT, text)
                    }
                    context.startActivity(Intent.createChooser(share, "Share CSV"))
                }
            })
        }
    }
}

/** A column's summary: None, a built-in one, or one of the base's own. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseSummarySheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, property: String, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseSummary")
    val label = reply.columns.firstOrNull { it.id == property }?.label ?: property
    val current = view.summaries[property]
    val pick = { name: String? ->
        val next = view.summaries.toMutableMap().apply { if (name == null) remove(property) else put(property, name) }
        tracked.done(onDismiss)()
        state.change(BaseChanges.setView(view.id, "summaries", if (next.isEmpty()) JsonNull else JsonObject(next.mapValues { JsonPrimitive(it.value) })))
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseSummarySheet") {
            SheetTitle("Summary of $label")
            SheetAction("None", "baseSummary-none", "base.summary.pick", { pick(null) }, checked = current == null)
            for (name in reply.summaryNames) {
                SheetAction(name, "baseSummary-$name", "base.summary.pick", { pick(name) }, checked = current == name)
            }
        }
    }
}
