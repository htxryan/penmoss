package app.penmoss.ui.settings

import app.penmoss.engine.Contracts
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Search Settings id normalization and 5-tier ranking match core
 * (`packages/core/src/settings/settings-index.ts`, `apps/android/contract/settings-search-v1.json`,
 * PEN-146, PEN-409, A1985).
 */
class SettingsSearchContractTest {
    private val contract = Json.parseToJsonElement(Contracts.read("settings-search-v1.json")).jsonObject

    @Test
    fun everySettingIdMatchesCore() {
        val cases = contract.getValue("ids").jsonArray
        assertTrue(cases.size >= 6)
        for (entry in cases) {
            val obj = entry.jsonObject
            val label = obj.getValue("label").jsonPrimitive.content
            val expected = obj.getValue("id").jsonPrimitive.content
            assertEquals(label, expected, settingId(label))
        }
    }

    @Test
    fun everyFiveTierSearchQueryMatchesCore() {
        val entries = contract.getValue("entries").jsonArray.map { raw ->
            val obj = raw.jsonObject
            val helpEl = obj.getValue("help")
            val featureEl = obj.getValue("feature")
            SettingEntry(
                id = obj.getValue("id").jsonPrimitive.content,
                label = obj.getValue("label").jsonPrimitive.content,
                section = obj.getValue("section").jsonPrimitive.content,
                route = SettingsRoutes.APPEARANCE,
                help = if (helpEl is JsonNull) null else helpEl.jsonPrimitive.content,
                aliases = obj.getValue("aliases").jsonArray.map { it.jsonPrimitive.content },
                feature = if (featureEl is JsonNull) null else featureEl.jsonPrimitive.content,
            )
        }
        val queries = contract.getValue("queries").jsonArray
        assertTrue(queries.size >= 8)
        for (raw in queries) {
            val obj = raw.jsonObject
            val query = obj.getValue("query").jsonPrimitive.content
            val expected = obj.getValue("expected").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(query, expected, searchSettings(entries, query).map { it.id })
        }
    }

    @Test
    fun settingsIndexMatchesGeneratedCoreEntries() {
        assertEquals(SettingsSearchCore.ENTRIES.map { it.id }, SETTINGS_INDEX.map { it.id })
    }
}
