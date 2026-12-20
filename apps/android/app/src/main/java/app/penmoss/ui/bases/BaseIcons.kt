package app.penmoss.ui.bases

import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp
import app.penmoss.ui.common.BaseIcon

/*
 * The base screen's line icons (PEN-271), drawn from the Mac's (packages/ui/src/icons/Icon.tsx):
 * each layout's, Options (sliders) and its Filter, Sort and Group.
 */

/** A rounded rectangle as path data, as an SVG `<rect rx>` draws it. */
private fun rect(x: Float, y: Float, w: Float, h: Float, r: Float): String =
    "M${x + r} ${y}h${w - 2 * r}a$r $r 0 0 1 $r ${r}v${h - 2 * r}a$r $r 0 0 1 -$r ${r}h-${w - 2 * r}a$r $r 0 0 1 -$r -${r}v-${h - 2 * r}a$r $r 0 0 1 $r -${r}z"

private fun lineIcon(name: String, path: String): ImageVector =
    ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        addPath(
            pathData = addPathNodes(path),
            stroke = SolidColor(androidx.compose.ui.graphics.Color.Black),
            strokeLineWidth = 1.5f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        )
    }.build()

/** A Board: three lanes of different heights. */
internal val BoardIcon: ImageVector by lazy {
    lineIcon("Board", rect(3.5f, 4.5f, 5f, 15f, 1.2f) + rect(9.5f, 4.5f, 5f, 10f, 1.2f) + rect(15.5f, 4.5f, 5f, 12f, 1.2f))
}

/** Cards: four tiles. */
internal val CardsIcon: ImageVector by lazy {
    lineIcon(
        "Cards",
        rect(3.5f, 4.5f, 7.5f, 7f, 1.2f) + rect(13f, 4.5f, 7.5f, 7f, 1.2f) + rect(3.5f, 13.5f, 7.5f, 6f, 1.2f) + rect(13f, 13.5f, 7.5f, 6f, 1.2f),
    )
}

internal val FilterIcon: ImageVector by lazy { lineIcon("Filter", "M4 5.5h16l-6 7.5v5l-4 1.5v-6.5z") }
internal val EyeOffIcon: ImageVector by lazy {
    lineIcon(
        "Hide Column",
        "M9.8 6.1A9.8 9.8 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.8 16.8 0 0 1-3.3 4.1" +
            "M6.3 7.6A16.8 16.8 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.6 0 3.1-.4 4.3-1" +
            "M10.1 10.1a2.8 2.8 0 0 0 3.8 3.8M3.5 3.5l17 17",
    )
}
internal val SortIcon: ImageVector by lazy { lineIcon("Sort", "M7.5 4.5v15m0 0-3-3m3 3 3-3M16.5 19.5v-15m0 0-3 3m3-3 3 3") }
internal val GroupIcon: ImageVector by lazy { lineIcon("Group", rect(3.5f, 4.5f, 17f, 6f, 1.5f) + rect(3.5f, 13.5f, 17f, 6f, 1.5f)) }

/** Options (PEN-278): two sliders, as the Mac's Options shows. */
internal val SlidersIcon: ImageVector by lazy { lineIcon("Options", "M4 7h10M18 7h2M4 17h4M12 17h8" + rect(14f, 5f, 4f, 4f, 2f) + rect(8f, 15f, 4f, 4f, 2f)) }

/** More: three dots across, apart from the base's ⋮ (Base Actions) in the bar above. */
internal val MoreIcon: ImageVector by lazy { lineIcon("More", rect(4.5f, 11.25f, 1.5f, 1.5f, 0.75f) + rect(11.25f, 11.25f, 1.5f, 1.5f, 0.75f) + rect(18f, 11.25f, 1.5f, 1.5f, 0.75f)) }

/** A List (PEN-376): three lines with a dot before each. */
internal val ListIcon: ImageVector by lazy {
    lineIcon("List", "M9.5 6.5H20M9.5 12H20M9.5 17.5H20" + rect(3.9f, 5.4f, 2.2f, 2.2f, 1.1f) + rect(3.9f, 10.9f, 2.2f, 2.2f, 1.1f) + rect(3.9f, 16.4f, 2.2f, 2.2f, 1.1f))
}

/** A plugin's layout (PEN-376), such as a Map: the plugin icon, as the Mac's. */
internal val PluginLayoutIcon: ImageVector by lazy {
    lineIcon("Plugin", "M5 8h3.25a2 2 0 1 1 3.5 0H15v3.25a2 2 0 1 1 0 3.5V19.5H5V15a2 2 0 1 0 0-3.5z")
}

/** A layout's icon by the `type` its view writes: a Table's is the base's own; a plugin's, the plugin icon. */
internal fun layoutIcon(type: String): ImageVector = when (type) {
    "table" -> BaseIcon
    "kanban" -> BoardIcon
    "cards" -> CardsIcon
    "list" -> ListIcon
    else -> PluginLayoutIcon
}

/** The layouts Penmoss shows, as New View offers them: the file's `type` and its name. */
internal val LAYOUTS = listOf("table" to "Table", "kanban" to "Board", "cards" to "Cards", "list" to "List")

/** Whether Penmoss shows this layout itself (a plugin's is drawn by its plugin). */
internal fun isShownLayout(type: String): Boolean = LAYOUTS.any { it.first == type }
