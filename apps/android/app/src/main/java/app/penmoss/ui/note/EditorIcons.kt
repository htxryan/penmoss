package app.penmoss.ui.note

import androidx.compose.ui.graphics.vector.ImageVector
import app.penmoss.ui.common.KindIcons

/**
 * The formatting bar's icons (T33): generated from `@penmoss/core/icon-paths` (`KindIconsCore.kt`)
 * on the app's 24-unit grid with a 1.5 stroke, so the phone's bar matches the web's. Tinted with
 * the content colour where they are shown.
 */
object EditorIcons {
    val Bold: ImageVector by lazy { KindIcons.of("bold") }
    val Italic: ImageVector by lazy { KindIcons.of("italic") }
    val Code: ImageVector by lazy { KindIcons.of("code") }
    val Link: ImageVector by lazy { KindIcons.of("link") }
    val Heading: ImageVector by lazy { KindIcons.of("heading") }
    val List: ImageVector by lazy { KindIcons.of("list") }
    // PEN-362: the Footnotes tab, the web's `footnote`: text over a short rule, a raised 1.
    val Footnote: ImageVector by lazy { KindIcons.of("footnote") }
    // PEN-366: Hidden Comment on the format bar, the web's `eyeOff`.
    val HiddenComment: ImageVector by lazy { KindIcons.of("eyeOff") }
    val NumberedList: ImageVector by lazy { KindIcons.of("numberedList") }
    val Checklist: ImageVector by lazy { KindIcons.of("checklist") }
    val Indent: ImageVector by lazy { KindIcons.of("indent") }
    val Outdent: ImageVector by lazy { KindIcons.of("outdent") }
    val Picture: ImageVector by lazy { KindIcons.of("picture") }
    val Undo: ImageVector by lazy { KindIcons.of("undo") }
    val Redo: ImageVector by lazy { KindIcons.of("redo") }

    // T40 P8 (ED4–ED6): the + sheet, the Block menu and the table buttons, in the same style.
    val Plus: ImageVector by lazy { KindIcons.of("plus") }
    // T44 (A747): the bar's Symbol menu, the web's `star`, and its ticks.
    val Star: ImageVector by lazy { KindIcons.of("star") }
    val Tick: ImageVector by lazy { KindIcons.of("check") }
    val Block: ImageVector by lazy { KindIcons.of("grip") }
    val NextCell: ImageVector by lazy { KindIcons.of("nextCell") }
    val PreviousCell: ImageVector by lazy { KindIcons.of("previousCell") }
    val AddRow: ImageVector by lazy { KindIcons.of("addRow") }
    val AddColumn: ImageVector by lazy { KindIcons.of("addColumn") }

    // T40 P8 (ED12): Attach a file, a paper clip.
    val Attach: ImageVector by lazy { KindIcons.of("attach") }
}
