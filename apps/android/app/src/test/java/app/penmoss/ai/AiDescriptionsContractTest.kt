package app.penmoss.ai

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * Generate All's sentence on the phone is core's (PEN-161 T6, A1677): every case in
 * `contract/ai-descriptions-v1.json`, which the editor page's vitest writes from
 * `packages/core/src/ai-description.ts`. The data itself is generated (`AiDescriptionCore.kt`).
 */
class AiDescriptionsContractTest {
    private val contract: JsonObject = run {
        val file = System.getProperty("penmoss.contract")?.let { File(it).resolveSibling("ai-descriptions-v1.json") }
            ?: File("../contract/ai-descriptions-v1.json")
        Json.parseToJsonElement(file.readText()).jsonObject
    }

    @Test
    fun generateAllSaysWhatCoreSays() {
        for (sample in contract.getValue("generateAll").jsonArray.map { it.jsonObject }) {
            val count = sample.getValue("count").jsonPrimitive.int
            val replace = sample.getValue("replace").jsonPrimitive.boolean
            assertEquals("$count, $replace", sample.getValue("words").jsonPrimitive.content, AiDescriptionCopy.generateAllWords(count, replace))
        }
    }
}
