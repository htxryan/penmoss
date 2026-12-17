package app.penmoss.ui.common

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.stringOrNull
import app.penmoss.ui.plugins.rememberPlugins
import app.penmoss.ui.settings.CharacterPicker
import app.penmoss.ui.settings.IconPicker
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Icons on notes, folders and tags (PEN-371), as the web's `item-icons`: each is the notebook's
 * own setting, `icon.<target>.<id>`, holding `lucide:<name>` or a character, so every device
 * shows the same one. Shown, and offered in the menus, only while a plugin that adds icons on
 * that target is on here ([targets]).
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

        /** As `iconValueProblem` (`@penmoss/core/item-icons`): Lucide's name, or a few code points. */
        fun valid(value: String): Boolean = when {
            value.isEmpty() || value.length > 64 -> false
            value.startsWith("lucide:") -> LUCIDE.matches(value)
            else -> value.codePointCount(0, value.length) <= 12 && value.none { it.isWhitespace() || it.isISOControl() }
        }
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
    var characters by remember(request) { mutableStateOf(false) }
    val title = "Choose an Icon for the ${NOUNS[request.target] ?: "Item"}"
    val close = { ItemIconRequests.asked.value = null }
    val pick = { value: String ->
        icons.set(request.target, request.id, value)
        close()
    }
    val current = icons.of(request.target, request.id)
    if (characters) {
        CharacterPicker(
            current = current?.takeUnless { it.startsWith("lucide:") } ?: "",
            refusal = { glyph -> if (ItemIcons.valid(glyph)) null else "An icon is one character." },
            onPick = pick,
            onDismiss = close,
            title = title,
        )
    } else {
        IconPicker(
            current = current?.removePrefix("lucide:")?.takeIf { current.startsWith("lucide:") },
            onPick = pick,
            onDismiss = close,
            title = title,
            onCharacters = { characters = true },
        )
    }
}

/** An item's icon: Lucide's, drawn as the app's icons are, or its character. */
@Composable
fun ItemIconView(value: String, modifier: Modifier = Modifier, size: Dp = 20.dp) {
    if (value.startsWith("lucide:")) {
        val icons = rememberLucideIcons()
        val icon = icons?.icon(value.removePrefix("lucide:"))
        Box(modifier.size(size).testTag("item-icon"), contentAlignment = Alignment.Center) {
            if (icon != null) Icon(LucideAssets.vector(icon), contentDescription = null, Modifier.size(size), tint = MaterialTheme.colorScheme.primary)
        }
    } else {
        val text = with(LocalDensity.current) { (size * 0.9f).toSp() }
        Box(modifier.size(size).testTag("item-icon"), contentAlignment = Alignment.Center) {
            Text(value, fontSize = text, lineHeight = text, textAlign = TextAlign.Center, maxLines = 1)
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
