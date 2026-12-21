package app.penmoss.ui.bases

import app.penmoss.engine.Contracts
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Bulk property value merging and wording match core (`packages/core/src/bases/bulk.ts`,
 * `apps/android/contract/bulk-property-v1.json`, PEN-409, A1985).
 */
class BulkPropertyContractTest {
    private val contract = Json.parseToJsonElement(Contracts.read("bulk-property-v1.json")).jsonObject

    @Test
    fun everyBulkPropertyCaseMatchesCore() {
        val cases = contract.getValue("cases").jsonArray
        assertTrue(cases.size >= 15)
        for (entry in cases) {
            val obj = entry.jsonObject
            val name = obj.getValue("name").jsonPrimitive.content
            val actual = computeBulkPropertyValue(
                current = obj.getValue("current"),
                op = obj.getValue("op").jsonPrimitive.content,
                value = obj.getValue("value"),
                type = obj.getValue("type").jsonPrimitive.content,
            )
            assertEquals(name, obj.getValue("expected"), actual)
        }
    }

    @Test
    fun everyBulkPropertySummaryMatchesCore() {
        val summaries = contract.getValue("summaries").jsonArray
        assertTrue(summaries.size >= 4)
        for (entry in summaries) {
            val obj = entry.jsonObject
            val op = obj.getValue("op").jsonPrimitive.content
            val name = obj.getValue("name").jsonPrimitive.content
            val count = obj.getValue("count").jsonPrimitive.int
            val expected = obj.getValue("text").jsonPrimitive.content
            assertEquals("$op $name $count", expected, bulkPropertySummary(op, name, count))
        }
        assertEquals("Restored status.", bulkPropertyRestored("status"))
    }
}
