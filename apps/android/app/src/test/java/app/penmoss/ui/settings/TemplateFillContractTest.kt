package app.penmoss.ui.settings

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/**
 * A template's placeholders fill as core's `fillTemplate` fills them (A4): every case core wrote to
 * `apps/android/contract/periodic-fixture.json` comes out the same from [fillTemplate], the
 * preview Settings → Daily Notes shows.
 */
class TemplateFillContractTest {
    private val fixture = Json.parseToJsonElement(
        (System.getProperty("penmoss.contract")?.let { File(it).resolveSibling("periodic-fixture.json") } ?: File("../contract/periodic-fixture.json")).readText(),
    ).jsonObject

    @Test
    fun everyFillIsCores() {
        val cases = fixture.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 5)
        val wrong = cases.mapNotNull { case ->
            val weekly = case.getValue("kind").jsonPrimitive.content == "weekly"
            val period = case.getValue("period").jsonPrimitive.content
            val date = if (weekly) LocalDate.parse("$period-1", DateTimeFormatter.ISO_WEEK_DATE) else LocalDate.parse(period)
            val want = case.getValue("body").jsonPrimitive.content
            val got = fillTemplate(case.getValue("template").jsonPrimitive.content, weekly, date)
            if (got == want) null else "$period: core \"$want\", Kotlin \"$got\""
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
