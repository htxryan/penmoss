package app.penmoss.ui.bases

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.BaseLane
import app.penmoss.engine.api.BaseQueryRow
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.ui.common.KeyChip
import app.penmoss.ui.common.OutlinedButton
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.note.OptionChip
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

/** A lane's width, as the view's `penmossLaneWidth` names it (the Mac's 220, 272 and 340). */
internal fun laneWidthDp(view: BaseViewSpec) = when (view.setting("penmossLaneWidth")) {
    "narrow" -> 220.dp
    "wide" -> 340.dp
    else -> 272.dp
}

/** A lane's name: its value, or No and the property's name for the None lane. */
internal fun laneName(reply: BaseScreenReply, lane: BaseLane): String =
    if (lane.key is kotlinx.serialization.json.JsonNull) "No ${laneProperty(reply)}" else lane.label

/** The name of the property the Board's lanes come from. */
internal fun laneProperty(reply: BaseScreenReply): String {
    val by = reply.shownView?.groupBy?.property ?: return ""
    return reply.property(by)?.label ?: by
}

/** A card's fields: the view's columns but its name and the lanes' own property. */
internal fun cardFields(reply: BaseScreenReply, view: BaseViewSpec): List<String> {
    val by = view.groupBy?.property
    val lane = by?.let { noteProperty(it) }
    return reply.columns.map { it.id }.filter { !isNameColumn(it) && it != by && (lane == null || noteProperty(it) != lane) }
}

/**
 * A Board (Obsidian's `kanban`, B9, B12): a lane for each value of the view's grouping, snapping
 * as they scroll, with the None lane. A card moves by a long press and a drag (the lane under it
 * lights up) or by Move To in its sheet; each lane has its own New Note.
 */
@Composable
internal fun BaseBoard(
    state: BaseScreenState,
    reply: BaseScreenReply,
    view: BaseViewSpec,
    selected: Set<String> = emptySet(),
    onToggleSelect: (String) -> Unit = {},
    onOpenNote: (String) -> Unit,
    onSheet: (BaseSheet) -> Unit,
) {
    val lanes = reply.lanes
    if (view.groupBy == null || lanes == null) {
        Column(Modifier.fillMaxSize().padding(24.dp).testTag("baseBoard")) {
            Text("A Board needs a property for its lanes.", style = MaterialTheme.roles.help)
            Spacer(Modifier.height(12.dp))
            OutlinedButton(onClick = trackedClick("base.board.choose-lanes") { onSheet(BaseSheet.ViewSettings) }, modifier = Modifier.testTag("baseChooseLanes")) {
                Text("Choose Lanes From…")
            }
        }
        return
    }
    val rowsById = reply.rows.associateBy { it.id }
    val fixed = reply.laneKind == "fixed"
    val fields = cardFields(reply, view)
    val list = rememberLazyListState()
    val bounds = remember { mutableStateMapOf<Int, Rect>() }
    var dragging by remember { mutableStateOf<Dragged?>(null) }
    val over = dragging?.let { drag -> bounds.entries.firstOrNull { it.value.contains(drag.at) }?.key }
    var origin by remember { mutableStateOf(Offset.Zero) }
    // Near either edge while dragging, the lanes scroll on.
    LaunchedEffect(dragging != null) {
        while (dragging != null) {
            val drag = dragging ?: break
            val width = list.layoutInfo.viewportSize.width
            val x = drag.at.x - origin.x
            when {
                x > width - 64 -> list.scrollBy(24f)
                x < 64 -> list.scrollBy(-24f)
            }
            delay(16)
        }
    }
    Box(Modifier.fillMaxSize().onGloballyPositioned { origin = it.positionInRoot() }.testTag("baseBoard")) {
        LazyRow(
            state = list,
            flingBehavior = rememberSnapFlingBehavior(list),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize().testTag("baseLanes").semantics { contentDescription = "${view.name}, Board, Lanes From ${laneProperty(reply)}" },
        ) {
            itemsIndexed(lanes, key = { index, lane -> "$index:${lane.label}" }) { index, lane ->
                val name = laneName(reply, lane)
                Surface(
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    shape = RectangleShape,
                    border = if (over == index && dragging != null) BorderStroke(2.dp, MaterialTheme.colorScheme.primary) else null,
                    modifier = Modifier
                        .width(laneWidthDp(view))
                        .fillMaxHeight()
                        .onGloballyPositioned { bounds[index] = it.boundsInRoot() }
                        .semantics { contentDescription = "$name, ${lane.count} ${if (lane.count == 1) "Note" else "Notes"}" }
                        .testTag("baseLane-${lane.label}"),
                ) {
                    Column {
                        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            val options = view.groupBy?.property?.let { choiceOptions(reply, it) }
                            Box(Modifier.weight(1f)) {
                                if (lane.key !is kotlinx.serialization.json.JsonNull && options != null) OptionChip(lane.label, options)
                                else Text(name, style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Text(lane.count.toString(), style = MaterialTheme.roles.meta)
                        }
                        LazyColumn(Modifier.weight(1f, fill = false).padding(horizontal = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(lane.rows.mapNotNull { rowsById[it] }, key = { it.id }) { row ->
                                val isSelected = row.id in selected
                                val selecting = selected.isNotEmpty()
                                BoardCard(
                                    reply = reply,
                                    row = row,
                                    fields = fields,
                                    selected = isSelected,
                                    selecting = selecting,
                                    faded = dragging?.noteId == row.id || (dragging != null && isSelected && dragging!!.noteId in selected),
                                    movable = !fixed && lanes.size > 1,
                                    onOpen = { if (selecting) onToggleSelect(row.id) else onOpenNote(row.id) },
                                    // A long press selects, as Cards' does; held and moved, it drags (the selection with it).
                                    onSelect = { if (!isSelected) onToggleSelect(row.id) },
                                    onMenu = { onSheet(BaseSheet.Card(row.id)) },
                                    onDrag = { at ->
                                        val label = if (isSelected && selected.size > 1) "${selected.size} Notes" else rowTitle(reply, row)
                                        dragging = Dragged(row.id, label, index, at)
                                    },
                                    onDragEnd = {
                                        val drag = dragging
                                        dragging = null
                                        val target = drag?.let { d -> bounds.entries.firstOrNull { it.value.contains(d.at) }?.key }
                                        if (drag != null && target != null && target != drag.from) {
                                            if (isSelected && selected.size > 1) {
                                                state.moveCards(selected.toList(), lanes[target].key)
                                            } else {
                                                state.moveCard(row.id, lanes[target].key)
                                            }
                                        }
                                    },
                                )
                            }
                        }
                        if (!fixed) {
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                                    .clickable(role = Role.Button, onClick = trackedClick("base.board.new-note") { state.newNote(lane.key, onOpenNote) })
                                    .semantics { contentDescription = "New Note in $name" }
                                    .padding(horizontal = 12.dp)
                                    .testTag("baseLaneNew-${lane.label}"),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null, Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("New Note", style = MaterialTheme.roles.rowLabel)
                            }
                        }
                    }
                }
            }
        }
        // The card being dragged, under the finger.
        dragging?.let { drag ->
            val density = LocalDensity.current
            val width = with(density) { laneWidthDp(view).toPx() } - with(density) { 16.dp.toPx() }
            Surface(
                shape = RectangleShape,
                tonalElevation = 6.dp,
                shadowElevation = 6.dp,
                modifier = Modifier
                    .offset { IntOffset((drag.at.x - origin.x - width / 2).roundToInt(), (drag.at.y - origin.y - 24).roundToInt()) }
                    .width(with(density) { width.toDp() }),
            ) {
                Text(drag.title, Modifier.padding(12.dp), style = MaterialTheme.roles.rowLabel, maxLines = 2)
            }
        }
    }
}

/** A card being dragged: its note, its title, the lane it came from and where the finger is (in the window). */
private data class Dragged(val noteId: String, val title: String, val from: Int, val at: Offset)

@Composable
private fun BoardCard(
    reply: BaseScreenReply,
    row: BaseQueryRow,
    fields: List<String>,
    selected: Boolean,
    selecting: Boolean,
    faded: Boolean,
    movable: Boolean,
    onOpen: () -> Unit,
    onSelect: () -> Unit,
    onMenu: () -> Unit,
    onDrag: (Offset) -> Unit,
    onDragEnd: () -> Unit,
) {
    var corner by remember { mutableStateOf(Offset.Zero) }
    var at by remember { mutableStateOf(Offset.Zero) }
    // The drag outlives a recomposition (a long press selects the card), so it calls the latest.
    val drag by rememberUpdatedState(onDrag)
    val dragEnd by rememberUpdatedState(onDragEnd)
    val haptics = LocalHapticFeedback.current
    val selectClick = trackedClick("base.bulk.select", onSelect)
    Surface(
        shape = RectangleShape,
        color = if (selected) MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.3f) else MaterialTheme.colorScheme.surface,
        border = BorderStroke(if (selected) 2.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier
            .fillMaxWidth()
            .alpha(if (faded) 0.4f else 1f)
            .onGloballyPositioned { corner = it.positionInRoot() }
            .then(
                if (movable) {
                    Modifier.pointerInput(row.id) {
                        // The card follows the finger only once it moves: a press held still selects.
                        detectDragGesturesAfterLongPress(
                            onDragStart = { start -> at = corner + start },
                            onDrag = { change, amount ->
                                change.consume()
                                at += amount
                                drag(at)
                            },
                            onDragEnd = { dragEnd() },
                            onDragCancel = { dragEnd() },
                        )
                    }
                } else Modifier,
            )
            .testTag("baseCard-${row.id}"),
    ) {
        Row(verticalAlignment = Alignment.Top) {
            Column(
                Modifier
                    .weight(1f)
                    // untracked: both branches invoke trackedClick
                    .combinedClickable(
                        role = Role.Button,
                        onLongClickLabel = "Select",
                        onClick = trackedClick(if (selecting) "base.bulk.select" else "base.board.open", onOpen),
                        onLongClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            selectClick()
                        },
                    )
                    .padding(start = 12.dp, top = 10.dp, bottom = 10.dp),
            ) {
                val keyText = if ("file.key" !in fields) row.key?.takeIf { it.isNotEmpty() } ?: displayText(row.values["file.key"]) else ""
                if (keyText.isNotEmpty()) {
                    KeyChip(keyText, Modifier.padding(bottom = 4.dp))
                }
                Text(rowTitle(reply, row), style = MaterialTheme.roles.rowLabel, maxLines = 2, overflow = TextOverflow.Ellipsis)
                CardFields(reply, row, fields)
            }
            TipIconButton(
                Icons.Default.MoreVert,
                "${rowTitle(reply, row)} Actions",
                onClick = trackedClick("base.board.card-menu", onMenu),
                modifier = Modifier.testTag("baseCardMenu-${row.id}"),
            )
        }
    }
}

/** A card's fields: each one's value, a Select's as its chips; empty ones left out. */
@Composable
internal fun CardFields(reply: BaseScreenReply, row: BaseQueryRow, fields: List<String>) {
    val shown = fields.filter { displayText(row.values[it]).isNotEmpty() }
    if (shown.isEmpty()) return
    Column(Modifier.padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (id in shown) {
            val label = reply.property(id)?.label ?: id
            Box(Modifier.semantics { contentDescription = label }) {
                CellValue(reply, row, id, maxLines = 2)
            }
        }
    }
}
