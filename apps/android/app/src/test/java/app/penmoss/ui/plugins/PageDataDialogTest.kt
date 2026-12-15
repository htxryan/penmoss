package app.penmoss.ui.plugins

import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Page Data… JSON snapshot parsing and CSV export on Android (PEN-342 T5). */
class PageDataDialogTest {
    @Test
    fun parsesKvSharedAndCollectionsSnapshot() {
        val raw = """
            {
              "kv": {"theme": "moss", "count": 3},
              "shared": {"banner": "Hello"},
              "collections": {
                "responses": [
                  {"id": "01A", "name": "Ryan", "note": "Likes, \"CRDT\""},
                  {"id": "01B", "name": "Alex", "score": 10}
                ]
              }
            }
        """.trimIndent()
        val parsed = parsePageDataSnapshot(raw, raw.length)
        assertEquals(3, parsed.keys.size)
        assertEquals(PageDataKeyEntry("theme", shared = false, value = "\"moss\""), parsed.keys[0])
        assertEquals(PageDataKeyEntry("count", shared = false, value = "3"), parsed.keys[1])
        assertEquals(PageDataKeyEntry("banner", shared = true, value = "\"Hello\""), parsed.keys[2])
        val rows = parsed.collections["responses"].orEmpty()
        assertEquals(2, rows.size)
        assertEquals("01A", rows[0].id)
        assertEquals(JsonPrimitive("Ryan"), rows[0].fields["name"])
    }

    @Test
    fun exportsRecordsAsQuotedRfc4180Csv() {
        val rows = listOf(
            PageDataRecordEntry(
                id = "01A",
                createdAt = "2026-12-14T00:00:00Z",
                summary = "name: Ryan",
                fields = mapOf(
                    "id" to JsonPrimitive("01A"),
                    "createdAt" to JsonPrimitive("2026-12-14T00:00:00Z"),
                    "updatedAt" to JsonPrimitive("2026-12-14T00:00:00Z"),
                    "name" to JsonPrimitive("Ryan"),
                    "note" to JsonPrimitive("Likes, \"CRDT\""),
                ),
            ),
            PageDataRecordEntry(
                id = "01B",
                createdAt = "2026-12-14T00:01:00Z",
                summary = "name: Alex",
                fields = mapOf(
                    "id" to JsonPrimitive("01B"),
                    "createdAt" to JsonPrimitive("2026-12-14T00:01:00Z"),
                    "updatedAt" to JsonPrimitive("2026-12-14T00:01:00Z"),
                    "name" to JsonPrimitive("Alex"),
                    "score" to JsonPrimitive(10),
                ),
            ),
        )
        val csv = recordsToCsv(rows)
        val expected = listOf(
            "id,createdAt,updatedAt,name,note,score",
            "01A,2026-12-14T00:00:00Z,2026-12-14T00:00:00Z,Ryan,\"Likes, \"\"CRDT\"\"\",",
            "01B,2026-12-14T00:01:00Z,2026-12-14T00:01:00Z,Alex,,10",
        ).joinToString("\r\n") + "\r\n"
        assertEquals(expected, csv)
    }

    @Test
    fun malformedJsonFallsBackToEmptySnapshot() {
        val parsed = parsePageDataSnapshot("{not-json", 9)
        assertTrue(parsed.isEmpty)
        assertEquals(0, parsed.keys.size)
        assertEquals(0, parsed.collections.size)
    }
}
