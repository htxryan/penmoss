package app.penmoss.ui.bases

import androidx.compose.ui.graphics.Color
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.engine.api.FilterNode
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The base screen's small rules on the phone (PEN-271), as the Mac's. */
class BaseHelpersTest {
    private fun view(vararg settings: Pair<String, Any>) = BaseViewSpec(
        "v",
        "cards",
        "Covers",
        settings = JsonObject(settings.associate { (key, value) -> key to if (value is Number) JsonPrimitive(value) else JsonPrimitive(value.toString()) }),
    )

    @Test
    fun aCellsTextBecomesItsTypesValue() {
        assertEquals(JsonPrimitive(4), cellValue("number", "4"))
        assertEquals(JsonPrimitive(4.5), cellValue("number", "4.5"))
        assertEquals(JsonNull, cellValue("number", " "))
        assertNull(cellValue("number", "four"))
        assertEquals(JsonPrimitive("2026-12-03"), cellValue("date", "2026-12-03"))
        assertNull(cellValue("date", "3 December"))
        assertEquals(JsonArray(listOf(JsonPrimitive("fiction"), JsonPrimitive("trees"))), cellValue("list", "fiction, , trees"))
        assertEquals(JsonPrimitive("as typed"), cellValue("text", " as typed "))
        assertEquals(JsonNull, cellValue("text", " "))
        assertEquals(JsonNull, cellValue("date", ""))
    }

    /** What core would refuse, or read as other than what was typed (A2042). */
    @Test
    fun aHalfTypedValueIsNoValue() {
        for (typed in listOf("5e", "4,5", "1,234", "5f", "NaN", "-", ".", "1e999")) assertNull(typed, cellValue("number", typed))
        assertEquals(JsonPrimitive(1e300), cellValue("number", "1e300"))
        for (typed in listOf("2026-13-01", "2026-12-32", "2026-12")) assertNull(typed, cellValue("date", typed))
        for (typed in listOf("2026-12-03", "2026-12-03 9:30", "2026-12-03 25:00")) assertNull(typed, cellValue("datetime", typed))
        assertEquals(JsonPrimitive("2026-12-03T09:30"), cellValue("datetime", "2026-12-03 09:30"))
        assertEquals(JsonPrimitive("2026-12-03T09:30:00Z"), cellValue("datetime", "2026-12-03T09:30:00Z"))
    }

    @Test
    fun aColourIsReadAsCssWritesIt() {
        assertEquals(Color(0xFFB8862B), parseColour("#b8862b"))
        assertEquals(Color(0xFFFF0000), parseColour("#f00"))
        assertEquals(Color(0x80000000), parseColour("#00000080"))
        assertNull(parseColour("#12345"))
        assertNull(parseColour("not a colour"))
    }

    @Test
    fun cardsSizeShapeAndPictureFollowObsidiansKeys() {
        assertEquals("medium", cardSizeOf(view()))
        assertEquals("small", cardSizeOf(view("cardSize" to 160)))
        assertEquals("large", cardSizeOf(view("cardSize" to 260)))
        assertEquals("portrait", pictureShapeOf(view()))
        assertEquals("square", pictureShapeOf(view("imageAspectRatio" to 1)))
        assertEquals("landscape", pictureShapeOf(view("imageAspectRatio" to 0.67)))
        assertEquals("none", pictureSourceOf(view()))
        assertEquals("first", pictureSourceOf(view("penmossImage" to "first-picture")))
        assertEquals("cover", pictureSourceOf(view("image" to "cover")))
    }

    @Test
    fun aColumnsConditionsAreTheTopLevelOnesOfAnAllTree() {
        val rating = FilterNode.condition("note.rating", "atMost", JsonPrimitive(4))
        val status = FilterNode.condition("status", "is", JsonPrimitive("Reading"))
        val tree = FilterNode.group("all", listOf(rating, status, FilterNode.group("any", listOf(rating))))
        assertEquals(listOf(0), columnConditions(tree, "rating"))
        assertEquals(emptyList<Int>(), columnConditions(tree.copy(mode = "any"), "rating"))
        // An Any tree gains the column's condition beside it, in a new All.
        val any = FilterNode.group("any", listOf(status))
        assertEquals(FilterNode.group("all", listOf(any, rating)), addColumnCondition(any, rating))
        assertEquals(JsonArray(emptyList()), emptyValueFor("hasAny", true))
        assertEquals(JsonNull, emptyValueFor("isEmpty", false))
    }
}
