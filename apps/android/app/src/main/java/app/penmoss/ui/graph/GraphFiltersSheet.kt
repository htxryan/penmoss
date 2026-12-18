package app.penmoss.ui.graph

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.bridge.GraphProtocol
import app.penmoss.engine.search.GraphSliderSpec
import app.penmoss.engine.search.SearchNavCore
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.SectionTitle
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.Toggle
import app.penmoss.ui.common.roles
import kotlin.math.roundToInt

/** The colour groups under the graph's controls (PEN-379): each colour and its search, as the web's legend. */
@Composable
internal fun GraphLegend(groups: List<GraphColourGroup>, swatches: List<Color>, ungrouped: Color) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp).testTag("graphLegend"),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // As the web's: a group with no search yet is left out.
        for (group in groups) if (group.query.isNotBlank()) LegendEntry(swatches[group.colour % swatches.size], group.query.trim())
        LegendEntry(ungrouped, "Other Notes")
    }
}

@Composable
private fun LegendEntry(colour: Color, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(10.dp).background(colour, CircleShape))
        Text(label, style = MaterialTheme.roles.meta, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * The graph's filters (PEN-379), the web's graph controls on a phone: the Filter field (a search,
 * with operators), Unresolved Links and Attachments, and the colour groups, each a search in one
 * of the eight colours, the first that finds a note colouring it. Each change applies at once.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun GraphFiltersSheet(
    filters: GraphFilters,
    onChange: (GraphFilters) -> Unit,
    swatches: List<Color>,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("graphFilters")
    ModalBottomSheet(onDismissRequest = tracked.done(onDismiss), sheetState = sheet) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
            SheetTitle("Graph Filters")
            OutlinedTextField(
                value = filters.query,
                onValueChange = { onChange(filters.copy(query = it.take(GraphFilters.MAX_QUERY))) },
                label = { Text("Filter") },
                placeholder = { Text("Search notes…") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).testTag("graphFilter").typedLength("graphFilters", "filter", filters.query),
            )
            Toggle(
                label = "Unresolved Links",
                supporting = "Links to notes that don’t exist yet.",
                on = filters.unresolved,
                enabled = true,
                tag = "graphUnresolved",
                event = "graph.unresolved",
            ) { onChange(filters.copy(unresolved = it)) }
            Toggle(
                label = "Attachments",
                supporting = "The pictures and files notes show.",
                on = filters.attachments,
                enabled = true,
                tag = "graphAttachments",
                event = "graph.attachments",
            ) { onChange(filters.copy(attachments = it)) }
            SectionTitle("Colour Groups", Modifier.testTag("graphColourGroups"))
            filters.colourGroups.forEachIndexed { index, group ->
                ColourGroupRow(
                    index = index,
                    group = group,
                    last = index == filters.colourGroups.lastIndex,
                    swatch = swatches[group.colour % swatches.size],
                    onChange = { change -> onChange(filters.changed(index, change)) },
                    onMove = { by -> onChange(filters.moved(index, by)) },
                    onRemove = { onChange(filters.removed(index)) },
                )
            }
            if (filters.colourGroups.size < GraphProtocol.MAX_COLOUR_GROUPS) {
                TextButton(
                    onClick = trackedClick("graph.colour-group.new") { onChange(filters.withNewGroup()) },
                    modifier = Modifier.padding(horizontal = 8.dp).testTag("graphNewColourGroup"),
                ) { Text("New Colour Group") }
            }
        }
    }
}

/**
 * The graph's Display and Forces (Ryan's "add the sliders"), the web's panel of the same name:
 * text fade, node size and link thickness, then the layout's four forces, from core's list. Each
 * change applies at once; Restore Defaults puts every slider back at 1.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun GraphTuningSheet(filters: GraphFilters, onChange: (GraphFilters) -> Unit, onDismiss: () -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("graphTuning")
    ModalBottomSheet(onDismissRequest = tracked.done(onDismiss), sheetState = sheet) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
            SheetTitle("Display and Forces")
            for ((section, title) in listOf("display" to "Display", "forces" to "Forces")) {
                SectionTitle(title, Modifier.testTag("graphSliders-$section"))
                for (slider in SearchNavCore.GRAPH_SLIDERS) {
                    if (slider.section == section) {
                        TuningSlider(slider, filters.tuning[slider.key] ?: 1.0) { onChange(filters.tuned(slider.key, it)) }
                    }
                }
            }
            TextButton(
                onClick = trackedClick("graph.tuning.reset") { onChange(filters.copy(tuning = GraphFilters.DEFAULT_TUNING)) },
                enabled = filters.tuning != GraphFilters.DEFAULT_TUNING,
                modifier = Modifier.padding(horizontal = 8.dp).testTag("graphTuningReset"),
            ) { Text("Restore Defaults") }
        }
    }
}

@Composable
private fun TuningSlider(slider: GraphSliderSpec, value: Double, onChange: (Double) -> Unit) {
    Column(Modifier.padding(horizontal = 16.dp)) {
        // Seen, not read: the slider says its name and value itself.
        Text(slider.label, Modifier.clearAndSetSemantics {}, style = MaterialTheme.roles.body)
        val state = "${(value * 100).roundToInt()}%"
        Slider(
            value = value.toFloat(),
            // No tick marks, which crowd a fine step; `tuned` holds it to the step.
            onValueChange = { onChange(it.toDouble()) },
            // Counted when let go (PEN-175), never its value.
            onValueChangeFinished = trackedClick(slider.event) {},
            valueRange = slider.min.toFloat()..slider.max.toFloat(),
            modifier = Modifier.semantics { contentDescription = slider.label; stateDescription = state }.testTag("graphSlider-${slider.key}"),
        )
    }
}

@Composable
private fun ColourGroupRow(
    index: Int,
    group: GraphColourGroup,
    last: Boolean,
    swatch: Color,
    onChange: ((GraphColourGroup) -> GraphColourGroup) -> Unit,
    onMove: (Int) -> Unit,
    onRemove: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp).testTag("graphColourGroup-$index"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // A tap moves on to the next of the eight colours, as the web's swatch does.
        IconButton(
            onClick = trackedClick("graph.colour-group.colour") {
                onChange { it.copy(colour = (it.colour + 1) % GraphProtocol.COLOURS) }
            },
            modifier = Modifier.testTag("graphColourGroupColour-$index"),
        ) {
            Box(
                Modifier
                    .size(20.dp)
                    .background(swatch, CircleShape)
                    .semantics { contentDescription = "Colour ${group.colour + 1} of ${GraphProtocol.COLOURS}: Change Colour" },
            )
        }
        OutlinedTextField(
            value = group.query,
            onValueChange = { text -> onChange { it.copy(query = text.take(GraphFilters.MAX_QUERY)) } },
            label = { Text("Search") },
            placeholder = { Text("tag:garden  path:Projects") },
            singleLine = true,
            modifier = Modifier.weight(1f).testTag("graphColourGroupQuery-$index").typedLength("graphFilters", "colourGroup", group.query),
        )
        IconButton(
            onClick = trackedClick("graph.colour-group.up") { onMove(-1) },
            enabled = index > 0,
            modifier = Modifier.testTag("graphColourGroupUp-$index"),
        ) { Icon(Icons.Default.KeyboardArrowUp, contentDescription = "Move Up") }
        IconButton(
            onClick = trackedClick("graph.colour-group.down") { onMove(1) },
            enabled = !last,
            modifier = Modifier.testTag("graphColourGroupDown-$index"),
        ) { Icon(Icons.Default.KeyboardArrowDown, contentDescription = "Move Down") }
        IconButton(
            onClick = trackedClick("graph.colour-group.remove", onRemove),
            modifier = Modifier.testTag("graphColourGroupRemove-$index"),
        ) { Icon(Icons.Default.Close, contentDescription = "Remove") }
    }
}
