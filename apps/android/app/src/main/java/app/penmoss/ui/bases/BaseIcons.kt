package app.penmoss.ui.bases

import androidx.compose.ui.graphics.vector.ImageVector
import app.penmoss.ui.common.BaseIcon
import app.penmoss.ui.common.KindIcons

/*
 * The base screen's line icons (PEN-271), backed by `@penmoss/core/icon-paths` via
 * `KindIconsCore.kt`: each layout's, Options (sliders), and Filter, Sort, and Group.
 */

/** A Board: three lanes of different heights. */
internal val BoardIcon: ImageVector by lazy { KindIcons.of("board") }

/** Cards: four tiles. */
internal val CardsIcon: ImageVector by lazy { KindIcons.of("cards") }

internal val FilterIcon: ImageVector by lazy { KindIcons.of("filter") }
internal val EyeOffIcon: ImageVector by lazy { KindIcons.of("eyeOff") }
internal val SortIcon: ImageVector by lazy { KindIcons.of("sort") }
internal val GroupIcon: ImageVector by lazy { KindIcons.of("group") }

/** Options (PEN-278): two sliders, as the Mac's Options shows. */
internal val SlidersIcon: ImageVector by lazy { KindIcons.of("sliders") }

/** More: three dots across, apart from the base's ⋮ (Base Actions) in the bar above. */
internal val MoreIcon: ImageVector by lazy { KindIcons.of("more") }

/** A List (PEN-376): three lines with a dot before each. */
internal val ListIcon: ImageVector by lazy { KindIcons.of("list") }

/** A plugin's layout (PEN-376), such as a Map: the plugin icon, as the Mac's. */
internal val PluginLayoutIcon: ImageVector by lazy { KindIcons.of("plugin") }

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
