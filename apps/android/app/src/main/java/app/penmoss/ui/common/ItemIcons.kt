package app.penmoss.ui.common

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.stringOrNull
import app.penmoss.ui.plugins.rememberPlugins
import app.penmoss.ui.settings.CharacterPicker
import app.penmoss.ui.settings.ColourPicker
import app.penmoss.ui.settings.IconPicker
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Icons on notes, folders and tags (PEN-371), as the web's `item-icons`: each is the notebook's
 * own setting, `icon.<target>.<id>`, holding `lucide:<name>` or a character, then after a space
 * its colour when it has one (a badge preset's name or `#rrggbb`, core's `iconParts`), so every
 * device shows the same one. Shown, and offered in the menus, only while a plugin that adds icons
 * on that target is on here ([targets]).
 */
class ItemIcons(
    /** `note`, `folder` and `tag`, for each a plugin on here adds icons on. */
    val targets: Set<String>,
    private val values: JsonObject,
    private val change: (key: String, value: String?) -> Unit,
) {
    /** The icon on [target] [id], or null for none (or one this can't read). */
    fun of(target: String, id: String): String? =
        if (target !in targets) null else values[key(target, id)]?.stringOrNull?.takeIf(::valid)

    fun set(target: String, id: String, value: String?) = change(key(target, id), value)

    companion object {
        val NONE = ItemIcons(emptySet(), JsonObject(emptyMap())) { _, _ -> }

        fun key(target: String, id: String) = "icon.$target.$id"

        private val LUCIDE = Regex("^lucide:[a-z0-9]+(?:-[a-z0-9]+)*$")
        private val HEX = Regex("^#[0-9a-f]{6}$")

        /** Core's `ICON_COLOUR_PRESETS`: the notebook badge's presets. */
        val COLOURS: List<String> = app.penmoss.engine.settings.NotebookBadges.PRESETS.map { it.id }

        /** A stored value's icon and colour (null: the text's own), as core's `iconParts`. */
        fun parts(value: String): Pair<String, String?> {
            val space = value.indexOf(' ')
            return if (space < 0) value to null else value.substring(0, space) to value.substring(space + 1)
        }

        /** The stored value of an icon and its colour, as core's `iconValue`. */
        fun valueOf(icon: String, colour: String?): String = if (colour == null) icon else "$icon ${colour.lowercase()}"

        fun isColour(colour: String): Boolean = colour in COLOURS || HEX.matches(colour)

        /** As `iconValueProblem` (`@penmoss/core/item-icons`): Lucide's name, or a few code points, and a colour or none. */
        fun valid(value: String): Boolean {
            if (value.isEmpty() || value.length > 64) return false
            val (icon, colour) = parts(value)
            if (colour != null && !isColour(colour)) return false
            return when {
                icon.startsWith("lucide:") -> LUCIDE.matches(icon)
                else -> icon.isNotEmpty() && icon.codePointCount(0, icon.length) <= 12 && icon.none { it.isWhitespace() || it.isISOControl() }
            }
        }

        /** An icon's colour as the screen draws it: a preset's or its hex; null for the text's own. */
        fun colourHex(colour: String?): String? =
            colour?.let { name -> app.penmoss.engine.settings.NotebookBadges.PRESETS.firstOrNull { it.id == name }?.hex ?: name }
    }
}

val LocalItemIcons = staticCompositionLocalOf { ItemIcons.NONE }

/** What Set Icon… asks for: the target, its id and the name its title says. */
data class IconRequest(val target: String, val id: String, val name: String)

/** Set Icon… from any menu: [ItemIconsHost] shows the picker. */
object ItemIconRequests {
    val asked = MutableStateFlow<IconRequest?>(null)

    fun ask(target: String, id: String, name: String) {
        asked.value = IconRequest(target, id, name)
    }
}

/** The notebook's icons for the screens under it, and the picker Set Icon… opens. */
@Composable
fun ItemIconsHost(graph: NotebookGraph, content: @Composable () -> Unit) {
    val plugins = rememberPlugins(graph)
    val settings by graph.settings.collectAsStateWithLifecycle()
    val targets = plugins.summary?.plugins.orEmpty().filter { it.status == "on" }.flatMap { it.icons }.toSet()
    val values = settings.settings.values
    val icons = remember(targets, values, graph) {
        ItemIcons(targets, values) { key, value -> graph.changeSetting(key, value?.let(::JsonPrimitive)) }
    }
    CompositionLocalProvider(LocalItemIcons provides icons) {
        content()
        ItemIconPicker(icons)
    }
}

private val NOUNS = mapOf("note" to "Note", "folder" to "Folder", "tag" to "Tag")

@Composable
private fun ItemIconPicker(icons: ItemIcons) {
    val asked by ItemIconRequests.asked.collectAsState()
    val request = asked ?: return
    val current = icons.of(request.target, request.id)?.let(ItemIcons::parts)
    var characters by remember(request) { mutableStateOf(current != null && !current.first.startsWith("lucide:")) }
    // The Colour (Ryan's answer, 18 Dec 2026): a new one applies at once to the icon it has; a pick takes it.
    var colour by remember(request) { mutableStateOf(current?.second) }
    val title = "Choose an Icon for the ${NOUNS[request.target] ?: "Item"}"
    val close = { ItemIconRequests.asked.value = null }
    val pick = { value: String ->
        icons.set(request.target, request.id, ItemIcons.valueOf(value, colour))
        close()
    }
    val chooseColour = { chosen: String? ->
        colour = chosen
        if (current != null) icons.set(request.target, request.id, ItemIcons.valueOf(current.first, chosen))
    }
    val header: @Composable () -> Unit = { IconColourRow(colour, chooseColour) }
    if (characters) {
        CharacterPicker(
            current = current?.first?.takeUnless { it.startsWith("lucide:") } ?: "",
            refusal = { glyph -> if (ItemIcons.valid(glyph)) null else "An icon is one character." },
            onPick = pick,
            onDismiss = close,
            title = title,
            header = header,
        )
    } else {
        IconPicker(
            current = current?.first?.removePrefix("lucide:")?.takeIf { current.first.startsWith("lucide:") },
            onPick = pick,
            onDismiss = close,
            title = title,
            onCharacters = { characters = true },
            header = header,
            tint = ItemIcons.colourHex(colour)?.let(::badgeColour),
        )
    }
}

/**
 * Set Icon…'s Colour, as the web's: Default (the text's own colour), the badge's ten presets, and
 * Custom… with the colour picker, wrapped so each shows on a narrow phone.
 */
@Composable
private fun IconColourRow(colour: String?, onChoose: (String?) -> Unit) {
    var custom by remember { mutableStateOf(false) }
    Column(Modifier.testTag("item-icon-colour")) {
        Text("Colour", style = MaterialTheme.roles.groupHead)
        FlowRow(
            Modifier.fillMaxWidth().padding(vertical = 6.dp).selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            ColourSwatch("Default", null, colour == null, "itemIconColour-default") { onChoose(null) }
            for (preset in app.penmoss.engine.settings.NotebookBadges.PRESETS) {
                ColourSwatch(preset.label, preset.hex, colour == preset.id, "itemIconColour-${preset.id}") { onChoose(preset.id) }
            }
            TextButton(onClick = trackedClick("colour-picker.open") { custom = true }, modifier = Modifier.testTag("itemIconColour-custom")) {
                Text(if (colour != null && colour.startsWith("#")) "Custom: ${colour.uppercase()}" else "Custom…")
            }
        }
    }
    if (custom) {
        val tracked = rememberTrackedDialog("colourPicker")
        PenmossDialog(
            onDismiss = { custom = false },
            title = "Custom Colour",
            content = {
                // An icon's colour is opaque: the picker's opacity is left out.
                ColourPicker(hex = ItemIcons.colourHex(colour) ?: "#5b6b5a", onChange = { onChoose(it.take(7).lowercase()) })
            },
            confirm = { DialogButton("Done", event = "colour-picker.done", onClick = tracked.done { custom = false }, modifier = Modifier.testTag("itemIconColourDone")) },
        )
    }
}

/** One colour to choose: its swatch (Default shows the text's colour), checked when chosen. */
@Composable
private fun ColourSwatch(label: String, hex: String?, checked: Boolean, tag: String, onClick: () -> Unit) {
    val fill = hex?.let(::badgeColour) ?: MaterialTheme.colorScheme.onSurface
    Box(
        Modifier
            .size(36.dp)
            .background(fill, RectangleShape)
            .border(2.dp, if (checked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface, RectangleShape)
            .selectable(selected = checked, role = Role.RadioButton, onClick = trackedClick("colour-picker.swatch", onClick))
            .testTag(tag)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        if (checked) Icon(Icons.Default.Check, contentDescription = null, tint = MaterialTheme.colorScheme.surface)
    }
}

/** An item's icon: Lucide's, drawn as the app's icons are, or its character. */
@Composable
fun ItemIconView(value: String, modifier: Modifier = Modifier, size: Dp = 20.dp) {
    val (glyph, colour) = ItemIcons.parts(value)
    val tint = ItemIcons.colourHex(colour)?.let(::badgeColour)
    if (glyph.startsWith("lucide:")) {
        val icons = rememberLucideIcons()
        val icon = icons?.icon(glyph.removePrefix("lucide:"))
        Box(modifier.size(size).testTag("item-icon").semantics { stateDescription = value }, contentAlignment = Alignment.Center) {
            if (icon != null) Icon(LucideAssets.vector(icon), contentDescription = null, Modifier.size(size), tint = tint ?: MaterialTheme.colorScheme.primary)
        }
    } else {
        val text = with(LocalDensity.current) { (size * 0.9f).toSp() }
        Box(modifier.size(size).testTag("item-icon").semantics { stateDescription = value }, contentAlignment = Alignment.Center) {
            Text(glyph, fontSize = text, lineHeight = text, textAlign = TextAlign.Center, maxLines = 1, color = tint ?: androidx.compose.ui.graphics.Color.Unspecified)
        }
    }
}

/** Set Icon… (Change Icon… when it has one) and Remove Icon, for a menu that offers them. */
@Composable
fun ItemIconSheetActions(target: String, id: String, name: String, tagPrefix: String, done: (() -> Unit) -> () -> Unit) {
    val icons = LocalItemIcons.current
    if (target !in icons.targets) return
    val has = icons.of(target, id) != null
    SheetAction(if (has) "Change Icon…" else "Set Icon…", "$tagPrefix-setIcon", event = "item-icon.set", done { ItemIconRequests.ask(target, id, name) })
    if (has) SheetAction("Remove Icon", "$tagPrefix-removeIcon", event = "item-icon.remove", done { icons.set(target, id, null) })
}
