package app.penmoss.engine.settings

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The built-in plugins' features on the phone (PEN-389), as their manifests name them. */
class PluginFeaturesTest {
    @Test
    fun eachFeatureIsTheOneItsPluginsManifestNames() {
        val plugins = File("../../../plugins").takeIf { it.isDirectory } ?: File("../../plugins")
        for ((feature, id) in PluginFeatures.PLUGINS) {
            val folder = id.removePrefix("app.penmoss.")
            val manifest = Json.parseToJsonElement(File(plugins, "$folder/penmoss-plugin.json").readText()).jsonObject
            assertEquals(id, manifest["id"]!!.jsonPrimitive.content)
            assertEquals(listOf(feature), manifest["features"]!!.jsonArray.map { it.jsonPrimitive.content })
        }
    }

    @Test
    fun onOnlyWhileItsPluginIsOnHere() {
        val on = """{"app.penmoss.line-symbols":{"on":true,"permissions":[],"network":[]},"app.penmoss.note-keys":{"on":false}}"""
        assertTrue(PluginFeatures.on(on, PluginFeatures.LINE_SYMBOLS))
        assertFalse(PluginFeatures.on(on, PluginFeatures.NOTE_KEYS))
        assertFalse(PluginFeatures.on(on, PluginFeatures.HOMEPAGE))
        assertFalse(PluginFeatures.on("{}", PluginFeatures.LINE_SYMBOLS))
        assertFalse(PluginFeatures.on("nope", PluginFeatures.LINE_SYMBOLS))
        assertFalse(PluginFeatures.on(null, PluginFeatures.LINE_SYMBOLS))
        assertFalse(PluginFeatures.on(on, "workspaces"))
    }
}
