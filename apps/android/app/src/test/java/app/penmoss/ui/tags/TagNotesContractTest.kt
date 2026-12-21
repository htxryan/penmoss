package app.penmoss.ui.tags

import app.penmoss.engine.Contracts
import app.penmoss.engine.notes.Tags
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Add/Remove Tag wording matches core (`packages/core/src/tag-notes.ts`,
 * `apps/android/contract/tag-notes-v1.json`, PEN-409, A1985).
 */
class TagNotesContractTest {
    private val contract = Json.parseToJsonElement(Contracts.read("tag-notes-v1.json")).jsonObject

    @Test
    fun invalidTagMessageMatchesCore() {
        val expected = contract.getValue("invalid").jsonPrimitive.content
        assertEquals(expected, TagNotesCore.INVALID)
        assertEquals(expected, Tags.INVALID)
    }

    @Test
    fun everyTargetTitleAndLeadMatchesCore() {
        val targets = contract.getValue("targets").jsonArray
        assertTrue(targets.size >= 6)
        for (entry in targets) {
            val obj = entry.jsonObject
            val mode = obj.getValue("mode").jsonPrimitive.content
            val count = obj.getValue("count").jsonPrimitive.int
            val nameEl = obj.getValue("name")
            val name = if (nameEl is JsonNull) null else nameEl.jsonPrimitive.content
            val folder = obj.getValue("folder").jsonPrimitive.boolean
            val target = TagNotesTarget(
                add = mode == "add",
                ids = List(count) { "n$it" },
                name = name,
                folder = folder,
            )
            assertEquals(obj.getValue("title").jsonPrimitive.content, TagNotesWords.title(target))
            assertEquals(obj.getValue("leadWithTags").jsonPrimitive.content, TagNotesWords.lead(target, mapOf("a" to 1)))
            assertEquals(obj.getValue("leadEmpty").jsonPrimitive.content, TagNotesWords.lead(target, emptyMap()))
        }
    }

    @Test
    fun everyPreviewAndSaidMessageMatchesCore() {
        val previews = contract.getValue("previews").jsonArray
        assertTrue(previews.size >= 6)
        for (entry in previews) {
            val obj = entry.jsonObject
            val mode = obj.getValue("mode").jsonPrimitive.content
            val tag = obj.getValue("tag").jsonPrimitive.content
            val total = obj.getValue("total").jsonPrimitive.int
            val carriedCount = obj.getValue("carried").jsonPrimitive.int
            val target = TagNotesTarget(add = mode == "add", ids = List(total) { "n$it" }, name = null, folder = false)
            val carried = if (carriedCount > 0) mapOf(tag to carriedCount) else emptyMap()
            assertEquals(obj.getValue("changes").jsonPrimitive.int, TagNotesWords.changes(target, tag, carried))
            assertEquals(obj.getValue("preview").jsonPrimitive.content, TagNotesWords.preview(target, tag, carried))
        }

        val said = contract.getValue("said").jsonArray
        assertTrue(said.size >= 4)
        for (entry in said) {
            val obj = entry.jsonObject
            val add = obj.getValue("mode").jsonPrimitive.content == "add"
            val tag = obj.getValue("tag").jsonPrimitive.content
            val count = obj.getValue("count").jsonPrimitive.int
            assertEquals(obj.getValue("text").jsonPrimitive.content, TagNotesWords.said(add, tag, count))
        }
    }
}
