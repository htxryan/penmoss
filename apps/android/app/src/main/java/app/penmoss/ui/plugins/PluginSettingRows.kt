package app.penmoss.ui.plugins

import android.content.Context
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
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.selection.toggleable
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.PluginSettingSummary
import app.penmoss.engine.api.PluginSummary
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.settingId
import app.penmoss.ui.settings.settingRow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject

/**
 * Plugins' own settings on this phone (API 2, A1810): what was chosen for each, by plugin and
 * setting id, kept in this phone's preferences for every notebook, as the Mac keeps them in its
 * own storage. Never in a notebook, never synced.
 */
internal object DevicePluginSettings {
    private const val FILE = "penmoss.ui"
    private const val KEY = "penmoss.pluginSettings"
    private val state = MutableStateFlow<Map<String, Map<String, JsonPrimitive>>?>(null)

    /** Every plugin's choices here, read once from the preferences. */
    fun flow(context: Context): StateFlow<Map<String, Map<String, JsonPrimitive>>?> {
        if (state.value == null) state.value = read(context)
        return state
    }

    fun set(context: Context, pluginId: String, settingId: String, value: JsonPrimitive) {
        val now = state.value ?: read(context)
        val next = now + (pluginId to (now[pluginId].orEmpty() + (settingId to value)))
        state.value = next
        val json = JsonObject(next.mapValues { (_, values) -> JsonObject(values) }).toString()
        prefs(context).edit().putString(KEY, json).apply()
    }

    /** Reads the preferences again next time (a test's fresh start). */
    internal fun forget() {
        state.value = null
    }

    /** [plugin]'s settings: each one's value here when it is one it allows, else its default. */
    fun valuesOf(plugin: PluginSummary, chosen: Map<String, Map<String, JsonPrimitive>>?): Map<String, JsonPrimitive> =
        plugin.settings.associate { setting -> setting.id to valueOf(setting, chosen?.get(plugin.id)?.get(setting.id)) }

    private fun valueOf(setting: PluginSettingSummary, chosen: JsonPrimitive?): JsonPrimitive = when {
        chosen == null -> setting.default
        setting.type == "toggle" && chosen.booleanOrNull != null && !chosen.isString -> chosen
        setting.type == "select" && chosen.isString && setting.options.any { it.id == chosen.content } -> chosen
        else -> setting.default
    }

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    private fun read(context: Context): Map<String, Map<String, JsonPrimitive>> =
        runCatching {
            PenmossJson.parseToJsonElement(prefs(context).getString(KEY, null) ?: "{}").jsonObject.mapValues { (_, values) ->
                values.jsonObject.mapNotNull { (id, value) -> (value as? JsonPrimitive)?.let { id to it } }.toMap()
            }
        }.getOrDefault(emptyMap())
}

/** A plugin's own settings, under it while it's on (API 2): a switch, or a choice of options. */
@Composable
internal fun PluginSettingRows(plugin: PluginSummary) {
    val context = LocalContext.current
    val chosen by DevicePluginSettings.flow(context).collectAsState()
    val values = DevicePluginSettings.valuesOf(plugin, chosen)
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
                    onValueChange = trackedToggle("settings.plugins.setting") { DevicePluginSettings.set(context, plugin.id, setting.id, JsonPrimitive(it)) },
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
                                DevicePluginSettings.set(context, plugin.id, setting.id, JsonPrimitive(option.id))
                            },
                            modifier = Modifier.testTag("$tag-${option.id}"),
                        )
                    }
                }
            }
        }
    }
}
