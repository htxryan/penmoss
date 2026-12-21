package app.penmoss.engine.bridge

import app.penmoss.engine.Contracts
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The plugin page's own messages (PEN-296 T4, P6), from the app's side: every example in
 * apps/android/contract/plugin-v1.json the page sends is read here, every message the app sends
 * is written exactly as the example, and the malformed ones are refused. The page's vitest suite
 * (`plugin.test.ts`) checks the same file.
 */
class PluginProtocolTest {
    private val contract: JsonObject = Json.parseToJsonElement(Contracts.read("plugin-v1.json")).jsonObject

    private fun examples(name: String): JsonArray = contract.getValue(name).jsonArray

    @Test
    fun readsEveryMessageThePageSends() {
        for (example in examples("fromPlugin")) {
            val message = PluginProtocol.decodeFromPlugin(example.toString())
            assertNotNull("not read: $example", message)
            assertEquals(example, Json.parseToJsonElement(PluginProtocol.encode(message!!)))
        }
    }

    @Test
    fun writesEveryMessageThePageReads() {
        for (example in examples("toPlugin")) {
            val message = PluginProtocol.decodeToPlugin(example.toString())
            assertNotNull("not read: $example", message)
            assertEquals(example, Json.parseToJsonElement(PluginProtocol.encode(message!!)))
        }
    }

    @Test
    fun refusesMalformedMessagesAndOtherVersions() {
        for (example in examples("invalidToPlugin")) {
            val raw = (example as JsonPrimitive).content
            assertNull("accepted: $raw", PluginProtocol.decodeToPlugin(raw))
        }
        for (example in examples("invalidFromPlugin")) {
            val raw = (example as JsonPrimitive).content
            assertNull("accepted: $raw", PluginProtocol.decodeFromPlugin(raw))
        }
    }

    @Test
    fun anEditorMessageIsNotAPluginMessage() {
        assertNull(PluginProtocol.decodeFromPlugin("""{"v":1,"type":"opened","noteId":"n1","title":"","compacted":null,"compactedPending":null}"""))
        assertNull(PluginProtocol.decodeFromPlugin("""{"v":1,"type":"update","noteId":"n1","update":"AAA="}"""))
    }
}
