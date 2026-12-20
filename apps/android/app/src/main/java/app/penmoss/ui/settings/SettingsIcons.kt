package app.penmoss.ui.settings

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp
import app.penmoss.ui.common.KindIcons

/**
 * The Settings sections' and navigation line icons (T40 P1): shared icons delegate to
 * `@penmoss/core/icon-paths` via `KindIcons`, while Android-only icons (sync clouds, Storage,
 * What's New, Tag, Drag) are drawn on the same 24-unit grid with a 1.5 stroke.
 */
object SettingsIcons {
    val Palette: ImageVector by lazy { KindIcons.of("palette") }
    val Journal: ImageVector by lazy { KindIcons.of("journal") }
    val Inbox: ImageVector by lazy { KindIcons.of("inbox") }
    val Refresh: ImageVector by lazy { KindIcons.of("refresh") }
    /** Display (T42, A650): the web's `panelL`, a window with its sidebar. */
    val PanelLeft: ImageVector by lazy { KindIcons.of("panelL") }
    /** Settings → Note (A1634): the web's `file`. */
    val Note: ImageVector by lazy { KindIcons.of("file") }
    /** Symbols (T44, A747): the web's `star`. */
    val Star: ImageVector by lazy { KindIcons.of("star") }
    val Sun: ImageVector by lazy { KindIcons.of("sun") }
    val Moon: ImageVector by lazy { KindIcons.of("moon") }
    val Monitor: ImageVector by lazy { KindIcons.of("monitor") }
    /** An agent author, as the history panel draws one (T40 P3b, NT16): a four-pointed star. */
    val Spark = icon("Agent", "M12 3.5 13.9 10 20.5 12 13.9 14 12 20.5 10.1 14 3.5 12 10.1 10z")
    /** Where a note's AI Descriptions comes from (PEN-161): the web's folder, notebook and globe. */
    val Folder: ImageVector by lazy { KindIcons.of("folder") }

    /** New's Folder and Base (PEN-341): the web's `folderPlus` and `base`. */
    val FolderPlus: ImageVector by lazy { KindIcons.of("folderPlus") }
    val Base: ImageVector by lazy { KindIcons.of("base") }
    val Notebook: ImageVector by lazy { KindIcons.of("notebook") }
    val Globe: ImageVector by lazy { KindIcons.of("globe") }
    /** AI Descriptions (PEN-161): the web's sparkle, a star and a small one. */
    val Sparkle: ImageVector by lazy { KindIcons.of("sparkle") }
    /** The note's sync state (PL10, A429): a cloud with what it means. */
    private const val CLOUD = "M7 18.5h10.3a3.9 3.9 0 0 0 .7-7.75A5.4 5.4 0 0 0 7.6 9.2 4.7 4.7 0 0 0 7 18.5z"
    val CloudDone = icon("Synced", CLOUD + "M9.6 14l1.7 1.7 3.2-3.2")
    val CloudSync = icon("Syncing", CLOUD + "M9.6 14.6a2.5 2.5 0 0 1 4.4-1.6M14.4 13.4a2.5 2.5 0 0 1-4.4 1.6M14 11.6V13h-1.4M10 16.4V15h1.4")
    val CloudUpload = icon("Waiting to Upload", CLOUD + "M12 16.6v-4.8M9.9 13.7 12 11.6l2.1 2.1")
    val CloudOff = icon("Offline", CLOUD + "M4 4.5l16 16")
    val CloudAlert = icon("Not Synced", CLOUD + "M12 11.4v3M12 16.3v.2")
    /** Git notebooks (T50, A856): the web's `terminal`. */
    val Terminal: ImageVector by lazy { KindIcons.of("terminal") }
    val Key: ImageVector by lazy { KindIcons.of("key") }
    /** Settings → What’s New (PEN-109): a speaker announcing. */
    val WhatsNew = icon("What’s New", "M4 10v4h3l6 4V6l-6 4zM16 9.5a3.5 3.5 0 0 1 0 5M18.5 7a7 7 0 0 1 0 10")
    /** The note's Info sheet (T40 P7, NT23), the web's Info panel button. */
    val Info: ImageVector by lazy { KindIcons.of("info") }
    /** A setting kept on this phone alone (A1559): the web's `laptop`, the same mark on every platform. */
    val Laptop: ImageVector by lazy { KindIcons.of("laptop") }

    /** Keyboard shortcuts (T40 P9, ST8): the web's keyboard icon. */
    val Keyboard: ImageVector by lazy { KindIcons.of("keyboard") }
    val WidthFull: ImageVector by lazy { KindIcons.of("widthFull") }

    /*
     * Home's row and the note panel (T51, A932, A935, A936): the web's `search`, `today`, `week`,
     * `graph`, `command`, `gear`, `comment`, `history` and `pin`, so the phone's icons are the sidebar's.
     */
    val Search: ImageVector by lazy { KindIcons.of("search") }
    val Today: ImageVector by lazy { KindIcons.of("today") }
    val Week: ImageVector by lazy { KindIcons.of("week") }
    val Graph: ImageVector by lazy { KindIcons.of("graph") }
    val Command: ImageVector by lazy { KindIcons.of("command") }
    val Gear: ImageVector by lazy { KindIcons.of("gear") }
    val Comment: ImageVector by lazy { KindIcons.of("comment") }
    val History: ImageVector by lazy { KindIcons.of("history") }
    /** A notebook's heading on Home (T52 items 8, 10): the web's `sort`, `trash` and `plus`. */
    val Sort: ImageVector by lazy { KindIcons.of("sort") }
    val Trash: ImageVector by lazy { KindIcons.of("trash") }
    val Plus: ImageVector by lazy { KindIcons.of("plus") }
    val Pin: ImageVector by lazy { KindIcons.of("pin") }

    /** Home's Tags shortcut (A1438; PEN-146): the web's `tag`. */
    val Tag = icon("Tags", "M3.5 11.6V4.5a1 1 0 0 1 1-1h7.1l8.9 8.9a1.4 1.4 0 0 1 0 2l-6.1 6.1a1.4 1.4 0 0 1-2 0z" + circle(8f, 8f, 1.4f))

    /** Home's Tasks shortcut (PEN-214): the web's `checklist`. */
    val Checklist: ImageVector by lazy { KindIcons.of("checklist") }

    /** Settings → Storage (PEN-146): a drive, the web's `hard-drive`. */
    val Storage = icon("Storage", rect(3.5f, 13f, 17f, 6.5f, 1.5f) + "M3.5 14.5 6.5 5.5h11l3 9M7.5 16.3h.01M10.5 16.3h.01")

    /** Settings → Privacy (PEN-137, N15): the web's `shield`, an outline shield with a tick. */
    val Shield: ImageVector by lazy { KindIcons.of("shield") }

    /** A row's drag handle (PEN-146): two columns of dots. */
    val Drag = icon("Drag", "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01")

    /** Settings → Templates (PEN-363): the web's `copy`. */
    val Copy: ImageVector by lazy { KindIcons.of("copy") }

    /**
     * A Settings page's icon by the name core's registry gives it (`SettingsCore.PAGES`, the web's
     * icon names); `SettingsIconsTest` checks every page has one.
     */
    fun of(name: String): ImageVector? = when (name) {
        "palette" -> Palette
        "panelL" -> PanelLeft
        "file" -> Note
        "copy" -> Copy
        "star" -> Star
        "journal" -> Journal
        "inbox" -> Inbox
        "keyboard" -> Keyboard
        "sparkle" -> Sparkle
        "terminal" -> Terminal
        "history" -> History
        "storage" -> Storage
        "key" -> Key
        "whatsNew" -> WhatsNew
        "shield" -> Shield
        "plugin" -> KindIcons.of("plugin")
        else -> null
    }

    /*
     * A shape closes its subpath, so a path after one starts with an absolute M: a relative m
     * would move from the shape's start, not from the origin as in the web's own <path> (T51).
     */
    private fun circle(cx: Float, cy: Float, r: Float) = "M${cx - r} ${cy}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0z"

    private fun rect(x: Float, y: Float, w: Float, h: Float, r: Float) =
        "M${x + r} ${y}h${w - 2 * r}a$r $r 0 0 1 $r ${r}v${h - 2 * r}a$r $r 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a$r $r 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a$r $r 0 0 1 $r ${-r}z"

    private fun icon(name: String, path: String): ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        addPath(
            pathData = addPathNodes(path),
            stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.5f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        )
    }.build()
}
