package app.penmoss.ui.plugins

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.selection.toggleable
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.PluginSettingSummary
import app.penmoss.engine.api.PluginSummary
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.settingId
import app.penmoss.ui.settings.settingRow
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * Plugins' own settings (API 2): the notebook's own, `plugin.<id>` holding the chosen values as
 * JSON text (core's `pluginSettingKey`), so they follow the notebook to every Mac and phone and
 * sync (Ryan's answer, 18 Dec 2026). Only values that differ from a setting's default are kept.
 */
internal object NotebookPluginSettings {
    /** Core's `PLUGIN_SETTING_PREFIX`. */
    fun key(pluginId: String) = "plugin.$pluginId"

    /** What the notebook holds for [pluginId]: setting id to value, nothing when unreadable. */
    fun chosen(settings: JsonObject, pluginId: String): Map<String, JsonPrimitive> {
        val text = (settings[key(pluginId)] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return emptyMap()
        val json = runCatching { PenmossJson.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return emptyMap()
        return json.mapNotNull { (id, value) -> (value as? JsonPrimitive)?.let { id to it } }.toMap()
    }

    /** [plugin]'s settings: each one's value in the notebook when it is one it allows, else its default. */
    fun valuesOf(plugin: PluginSummary, settings: JsonObject): Map<String, JsonPrimitive> {
        val chosen = chosen(settings, plugin.id)
        return plugin.settings.associate { setting -> setting.id to valueOf(setting, chosen[setting.id]) }
    }

    /** The notebook's `plugin.<id>` with [settingId] set to [value]; null when every value is its default (core's `withPluginValue`). */
    fun withValue(plugin: PluginSummary, settings: JsonObject, settingId: String, value: JsonPrimitive): JsonElement? {
        val chosen = chosen(settings, plugin.id) + (settingId to value)
        val kept = plugin.settings.mapNotNull { setting ->
            val now = valueOf(setting, chosen[setting.id])
            if (now == setting.default) null else setting.id to now
        }.toMap()
        return if (kept.isEmpty()) null else JsonPrimitive(JsonObject(kept).toString())
    }

    private fun valueOf(setting: PluginSettingSummary, chosen: JsonPrimitive?): JsonPrimitive = when {
        chosen == null -> setting.default
        setting.type == "toggle" && chosen.booleanOrNull != null && !chosen.isString -> chosen
        setting.type == "select" && chosen.isString && setting.options.any { it.id == chosen.content } -> chosen
        else -> setting.default
    }
}

/** Chooses one of [plugin]'s settings in [graph]'s notebook; the plugin reads it when it next answers. */
internal fun choosePluginSetting(graph: NotebookGraph, plugin: PluginSummary, settingId: String, value: JsonPrimitive) {
    val settings = graph.settings.value.settings.values
    val next = NotebookPluginSettings.withValue(plugin, settings, settingId, value)
    if (next != settings[NotebookPluginSettings.key(plugin.id)]) graph.changeSetting(NotebookPluginSettings.key(plugin.id), next)
}

/** A plugin's own settings, under it while it's on (API 2): a switch, or a choice of options, the notebook's. */
@Composable
internal fun PluginSettingRows(graph: NotebookGraph, plugin: PluginSummary) {
    val settings by graph.settings.collectAsStateWithLifecycle()
    val values = NotebookPluginSettings.valuesOf(plugin, settings.settings.values)
    for (setting in plugin.settings) {
        val value = values[setting.id] ?: setting.default
        val tag = "pluginSetting-${plugin.id}-${setting.id}"
        val row = Modifier.settingRow(settingId("${plugin.name} ${setting.title}")).padding(start = 36.dp).testTag(tag)
        if (setting.type == "toggle") {
            val on = value.booleanOrNull == true
            ListItem(
                headlineContent = { Text(setting.title) },
                supportingContent = setting.help?.let { { Text(it, style = MaterialTheme.roles.help) } },
                trailingContent = { Switch(checked = on, onCheckedChange = null) },
                modifier = row.toggleable(
                    value = on,
                    role = Role.Switch,
                    onValueChange = trackedToggle("settings.plugins.setting") { choosePluginSetting(graph, plugin, setting.id, JsonPrimitive(it)) },
                ),
            )
        } else {
            var open by remember { mutableStateOf(false) }
            val current = setting.options.firstOrNull { it.id == value.content }
            Box {
                ListItem(
                    headlineContent = { Text(setting.title) },
                    supportingContent = { Text(current?.title ?: "", style = MaterialTheme.roles.help) },
                    modifier = row.clickable(onClick = trackedClick("settings.plugins.setting") { open = true }),
                )
                DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                    for (option in setting.options) {
                        DropdownMenuItem(
                            text = { Text(option.title) },
                            leadingIcon = { RadioButton(selected = option.id == current?.id, onClick = null) },
                            onClick = trackedClick("settings.plugins.setting") {
                                open = false
                                choosePluginSetting(graph, plugin, setting.id, JsonPrimitive(option.id))
                            },
                            modifier = Modifier.testTag("$tag-${option.id}"),
                        )
                    }
                }
            }
        }
    }
}
