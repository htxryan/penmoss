package app.penmoss.ui.bases

import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.NotebookGraph
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.BasePicture
import app.penmoss.engine.api.BaseQueryRow
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.engine.attempt
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.KeyChip
import app.penmoss.ui.common.roles
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A card's width, as Obsidian's `cardSize` gives it (the Mac's 160, 200 and 260 pixels). */
internal fun cardSizeOf(view: BaseViewSpec): String {
    val size = view.number("cardSize") ?: return "medium"
    return if (size <= 180) "small" else if (size >= 230) "large" else "medium"
}

/** A picture's shape: its width over its height, from Obsidian's `imageAspectRatio` (height over width). */
internal fun pictureShapeOf(view: BaseViewSpec): String {
    val ratio = view.number("imageAspectRatio") ?: return "portrait"
    return if (ratio >= 1.25) "portrait" else if (ratio <= 0.8) "landscape" else "square"
}

private fun widthOverHeight(shape: String) = when (shape) {
    "square" -> 1f
    "landscape" -> 1f / 0.67f
    else -> 1f / 1.5f
}

/** Where a view's pictures come from: `none`, `first` (the note's first picture) or a property's id. */
internal fun pictureSourceOf(view: BaseViewSpec): String = when {
    view.setting("penmossImage") == "first-picture" -> "first"
    !view.setting("image").isNullOrEmpty() -> view.setting("image")!!
    else -> "none"
}

/**
 * Cards (B9, B12): a grid of notes, at least two across on a phone, each with its picture (none,
 * the note's first, or a property's: an attachment, a web address or a colour), Cover or Contain
 * in its shape, the view's fields, and sections when the view groups.
 */
@Composable
internal fun BaseCards(
    graph: NotebookGraph,
    state: BaseScreenState,
    reply: BaseScreenReply,
    view: BaseViewSpec,
    selected: Set<String> = emptySet(),
    onToggleSelect: (String) -> Unit = {},
    onOpenNote: (String) -> Unit,
) {
    if (reply.rows.isEmpty()) {
        EmptyMessage("No notes match this view’s filter.")
        return
    }
    val size = when (cardSizeOf(view)) {
        "small" -> 160
        "large" -> 260
        else -> 200
    }
    val fields = reply.columns.map { it.id }.filter { !isNameColumn(it) }
    val pictures = pictureSourceOf(view) != "none"
    val grid = rememberLazyGridState()
    val rowsById = reply.rows.associateBy { it.id }
    val selecting = selected.isNotEmpty()
    LaunchedEffect(grid, reply.next) {
        snapshotFlow { grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }
            .collect { last -> if (reply.next != null && last >= grid.layoutInfo.totalItemsCount - 12) state.more() }
    }
    BoxWithConstraints(Modifier.fillMaxSize().testTag("baseCards")) {
        val across = maxOf(2, (maxWidth.value / (size * 0.8f)).toInt())
        LazyVerticalGrid(
            columns = GridCells.Fixed(across),
            state = grid,
            contentPadding = PaddingValues(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize().semantics { contentDescription = "${view.name}, Cards" },
        ) {
            val card: LazyGridScope.(List<BaseQueryRow>, String) -> Unit = { rows, key ->
                items(rows, key = { "$key-${it.id}" }) { row ->
                    Card(
                        graph = graph,
                        reply = reply,
                        view = view,
                        row = row,
                        fields = fields,
                        pictures = pictures,
                        selected = row.id in selected,
                        selecting = selecting,
                        onOpen = { onOpenNote(row.id) },
                        onToggleSelect = { onToggleSelect(row.id) },
                    )
                }
            }
            val groups = reply.groups
            if (groups == null) {
                card(reply.rows, "all")
            } else {
                groups.forEachIndexed { index, group ->
                    item(key = "group-$index", span = { GridItemSpan(maxLineSpan) }) {
                        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(group.label.ifEmpty { "None" }, Modifier.weight(1f), style = MaterialTheme.roles.listHead)
                            Text(group.count.toString(), style = MaterialTheme.roles.meta)
                        }
                    }
                    card(group.rows.mapNotNull { rowsById[it] }, "g$index")
                }
            }
        }
    }
}

@Composable
private fun Card(
    graph: NotebookGraph,
    reply: BaseScreenReply,
    view: BaseViewSpec,
    row: BaseQueryRow,
    fields: List<String>,
    pictures: Boolean,
    selected: Boolean,
    selecting: Boolean,
    onOpen: () -> Unit,
    onToggleSelect: () -> Unit,
) {
    val title = rowTitle(reply, row)
    val haptics = LocalHapticFeedback.current
    val selectClick = trackedClick("base.bulk.select", onToggleSelect)
    Surface(
        shape = RectangleShape,
        color = if (selected) MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.25f) else MaterialTheme.colorScheme.surface,
        border = BorderStroke(if (selected) 2.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier
            .fillMaxWidth()
            // untracked: both branches invoke trackedClick
            .combinedClickable(
                role = Role.Button,
                onLongClickLabel = if (selected) "Deselect" else "Select",
                onClick = if (selecting) selectClick else trackedClick("base.cards.open", onOpen),
                onLongClick = {
                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    selectClick()
                },
            )
            .testTag("baseGridCard-${row.id}"),
    ) {
        Column {
            if (pictures) CardPicture(graph, reply.pictures[row.id], title, pictureShapeOf(view), view.setting("imageFit") == "contain")
            Column(Modifier.padding(10.dp)) {
                val keyText = if ("file.key" !in fields) row.key?.takeIf { it.isNotEmpty() } ?: displayText(row.values["file.key"]) else ""
                if (keyText.isNotEmpty()) {
                    KeyChip(keyText, Modifier.padding(bottom = 4.dp))
                }
                Text(title, style = MaterialTheme.roles.rowLabel, maxLines = 2, overflow = TextOverflow.Ellipsis)
                CardFields(reply, row, fields)
            }
        }
    }
}

/** A card's picture: an attachment, a web address, or a colour; No Picture when there's none. */
@Composable
private fun CardPicture(graph: NotebookGraph, picture: BasePicture?, title: String, shape: String, contain: Boolean) {
    val box = Modifier.fillMaxWidth().aspectRatio(widthOverHeight(shape))
    val colour = picture?.colour?.let(::parseColour)
    if (picture?.kind == "colour" && colour != null) {
        Box(box.background(colour).semantics { contentDescription = "Colour of $title" })
        return
    }
    val src = picture?.src
    val image by produceState<ImageBitmap?>(null, src) { value = src?.let { loadPicture(graph, it) } }
    val shown = image
    if (shown != null) {
        Image(shown, "Picture of $title", box.background(MaterialTheme.colorScheme.surfaceContainerLow), contentScale = if (contain) ContentScale.Fit else ContentScale.Crop)
    } else {
        Box(box.background(MaterialTheme.colorScheme.surfaceContainerLow).testTag("baseNoPicture"), contentAlignment = Alignment.Center) {
            Text(if (src == null) "No Picture" else "", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** A picture's pixels: from the notebook's attachments, or a public web address (https only, at most 8 MB). */
private suspend fun loadPicture(graph: NotebookGraph, src: String): ImageBitmap? = withContext(Dispatchers.IO) {
    attempt {
        val bytes = when {
            src.startsWith("https://", ignoreCase = true) -> {
                val connection = URL(src).openConnection() as HttpURLConnection
                connection.connectTimeout = 10_000
                connection.readTimeout = 10_000
                connection.inputStream.use { input -> input.readNBytes(8 * 1024 * 1024) }
            }
            else -> graph.attachments.document(src.removePrefix("/"))?.readBytes()
        } ?: return@attempt null
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
    }.getOrNull()
}

/** A colour a property holds: `#rgb`, `#rrggbb`, `#rrggbbaa`, or a CSS name Android knows. */
internal fun parseColour(text: String): Color? {
    val value = text.trim()
    if (value.startsWith("#")) {
        val hex = value.drop(1)
        val full = when (hex.length) {
            3 -> hex.map { "$it$it" }.joinToString("") + "ff"
            6 -> hex + "ff"
            8 -> hex
            else -> return null
        }
        val n = full.toLongOrNull(16) ?: return null
        return Color(red = ((n shr 24) and 0xff).toInt(), green = ((n shr 16) and 0xff).toInt(), blue = ((n shr 8) and 0xff).toInt(), alpha = (n and 0xff).toInt())
    }
    return runCatching { Color(android.graphics.Color.parseColor(value)) }.getOrNull()
}
