package app.penmoss.ui.plugins

import app.penmoss.engine.api.PluginSettingOption
import app.penmoss.engine.api.PluginSettingSummary
import app.penmoss.engine.api.PluginSummary
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/** Every plugin off until turned on, as `@penmoss/plugins`' `keepOnceOn`; plugins' settings the notebook's, as its `withPluginValue`. */
class PluginsBeganOffTest {
    @Test
    fun keepsPagesAndExcalidrawOnUnlessTurnedOff() {
        val kept = Json.parseToJsonElement(PluginsBeganOff.keepOnceOn("{}")).jsonObject
        assertEquals(setOf("app.penmoss.pages", "app.penmoss.excalidraw") + FEATURES, kept.keys)
        assertEquals(true, kept.getValue("app.penmoss.pages").jsonObject.getValue("on").jsonPrimitive.boolean)
        val off = """{"app.penmoss.pages":{"on":false,"permissions":[],"network":[]}}"""
        val after = Json.parseToJsonElement(PluginsBeganOff.keepOnceOn(off)).jsonObject
        assertFalse(after.getValue("app.penmoss.pages").jsonObject.getValue("on").jsonPrimitive.boolean)
        val done = PluginsBeganOff.keepOnceOn("{}")
        assertSame(done, PluginsBeganOff.keepOnceOn(done))
    }

    /** The app's own features that became plugins (PEN-389) stay on as they were; Dad Jokes stays off where jokes were off. */
    @Test
    fun keepsTheAppsFeaturesOnAndJokesOffWhereTheyWereOff() {
        val kept = Json.parseToJsonElement(PluginsBeganOff.keepOnceOn("{}", jokesOff = true)).jsonObject
        assertEquals(setOf("app.penmoss.pages", "app.penmoss.excalidraw") + FEATURES - "app.penmoss.dad-jokes", kept.keys)
        for (id in FEATURES - "app.penmoss.dad-jokes") {
            assertEquals(true, kept.getValue(id).jsonObject.getValue("on").jsonPrimitive.boolean)
        }
    }

    private companion object {
        val FEATURES = setOf(
            "app.penmoss.mermaid",
            "app.penmoss.token-count",
            "app.penmoss.line-symbols",
            "app.penmoss.dad-jokes",
            "app.penmoss.hover-previews",
            "app.penmoss.workspaces",
            "app.penmoss.homepage",
            "app.penmoss.footnotes-tab",
            "app.penmoss.note-keys",
        )
    }

    private val dates = PluginSummary(
        id = "app.penmoss.dates",
        name = "Natural Language Dates",
        version = "1.0.0",
        author = "Penmoss",
        description = "",
        shipped = true,
        status = "on",
        adds = "",
        settings = listOf(
            PluginSettingSummary(
                id = "format",
                title = "Insert Dates As",
                type = "select",
                options = listOf(PluginSettingOption("link", "Link to Journal"), PluginSettingOption("iso", "ISO Date")),
                default = JsonPrimitive("link"),
            ),
        ),
    )

    @Test
    fun keepsOnlyWhatDiffersFromTheDefaultInTheNotebook() {
        val none = JsonObject(emptyMap())
        assertEquals(JsonPrimitive("link"), NotebookPluginSettings.valuesOf(dates, none)["format"])
        val iso = NotebookPluginSettings.withValue(dates, none, "format", JsonPrimitive("iso"))
        assertEquals(JsonPrimitive("""{"format":"iso"}"""), iso)
        val stored = JsonObject(mapOf("plugin.app.penmoss.dates" to iso!!))
        assertEquals(JsonPrimitive("iso"), NotebookPluginSettings.valuesOf(dates, stored)["format"])
        assertNull(NotebookPluginSettings.withValue(dates, stored, "format", JsonPrimitive("link")))
        // A value it no longer offers reads as the default.
        val odd = JsonObject(mapOf("plugin.app.penmoss.dates" to JsonPrimitive("""{"format":"roman"}""")))
        assertEquals(JsonPrimitive("link"), NotebookPluginSettings.valuesOf(dates, odd)["format"])
    }
}
