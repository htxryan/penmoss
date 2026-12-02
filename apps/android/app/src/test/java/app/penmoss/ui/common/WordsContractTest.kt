package app.penmoss.ui.common

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.ZoneId

/**
 * Sizes, how long ago and when are core's (PEN-188): every case core wrote to
 * `apps/android/contract/words-v1.json` comes out the same from [formatBytes], [timeAgo] and
 * [shortWhen].
 */
class WordsContractTest {
    private val contract = Json.parseToJsonElement(
        (System.getProperty("penmoss.contract")?.let { File(it).resolveSibling("words-v1.json") } ?: File("../contract/words-v1.json")).readText(),
    ).jsonObject

    private fun cases(key: String): List<Pair<Long, String>> =
        contract.getValue(key).jsonArray.map { pair -> pair.jsonArray.let { it[0].jsonPrimitive.long to it[1].jsonPrimitive.content } }

    @Test
    fun everySizeIsCores() {
        val sizes = cases("sizes")
        assertTrue(sizes.size > 30)
        val wrong = sizes.filter { (bytes, want) -> formatBytes(bytes) != want }
            .map { (bytes, want) -> "$bytes: core \"$want\", Kotlin \"${formatBytes(bytes)}\"" }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun everyTimeAgoIsCores() {
        val now = contract.getValue("now").jsonPrimitive.long
        val zone = ZoneId.of(contract.getValue("zone").jsonPrimitive.content)
        val ago = cases("ago")
        assertTrue(ago.size > 15)
        val wrong = ago.filter { (at, want) -> timeAgo(at, now, zone) != want }
            .map { (at, want) -> "$at: core \"$want\", Kotlin \"${timeAgo(at, now, zone)}\"" }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun everyShortWhenIsCores() {
        val now = contract.getValue("now").jsonPrimitive.long
        val zone = ZoneId.of(contract.getValue("zone").jsonPrimitive.content)
        val shown = cases("when")
        assertTrue(shown.size > 15)
        val wrong = shown.filter { (at, want) -> shortWhen(at, now, zone) != want }
            .map { (at, want) -> "$at: core \"$want\", Kotlin \"${shortWhen(at, now, zone)}\"" }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun everyDayLabelAndClockTimeIsCores() {
        val now = contract.getValue("now").jsonPrimitive.long
        val zone = ZoneId.of(contract.getValue("zone").jsonPrimitive.content)
        val days = cases("days")
        val clock = cases("clock")
        assertTrue(days.size > 15 && clock.size > 15)
        val wrong = days.filter { (at, want) -> dayLabel(at, now, zone) != want }
            .map { (at, want) -> "day $at: core \"$want\", Kotlin \"${dayLabel(at, now, zone)}\"" } +
            clock.filter { (at, want) -> clockTime(at, zone) != want }
                .map { (at, want) -> "clock $at: core \"$want\", Kotlin \"${clockTime(at, zone)}\"" }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun everyFullDayExactWhenAndListDateIsCores() {
        val now = contract.getValue("now").jsonPrimitive.long
        val zone = ZoneId.of(contract.getValue("zone").jsonPrimitive.content)
        val checks = listOf<Pair<String, (Long) -> String>>(
            "full" to { at -> fullDay(at, zone) },
            "exact" to { at -> exactWhen(at, zone) },
            "list" to { at -> listDate(at, now, zone) },
        )
        val wrong = checks.flatMap { (key, kotlin) ->
            cases(key).also { assertTrue(key, it.size > 15) }
                .filter { (at, want) -> kotlin(at) != want }
                .map { (at, want) -> "$key $at: core \"$want\", Kotlin \"${kotlin(at)}\"" }
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
