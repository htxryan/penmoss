package app.penmoss.ui.common

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val WHEN = DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.US)
private val WHEN_AND_YEAR = DateTimeFormatter.ofPattern("MMM d, yyyy, h:mm a", Locale.US)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

/**
 * A moment in a list or a sentence, in the apps' one way of writing it: "Oct 24, 5:53 AM", with
 * the year only when it is not this one, "Oct 24, 2025, 5:53 AM"; "never" without a time. Core's
 * `shortWhen` (`@penmoss/core/words`) writes the same: `WordsContractTest` replays
 * `contract/words-v1.json`.
 */
internal fun shortWhen(time: Long?, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
    if (time == null || time == 0L) return "never"
    val date = Instant.ofEpochMilli(time).atZone(zone)
    val thisYear = date.year == Instant.ofEpochMilli(now).atZone(zone).year
    return (if (thisYear) WHEN else WHEN_AND_YEAR).format(date)
}

/** A time of day: "4:48 PM" (core's `clockTime`). */
fun clockTime(at: Long, zone: ZoneId = ZoneId.systemDefault()): String = CLOCK.format(Instant.ofEpochMilli(at).atZone(zone))

/**
 * A day's heading in a list grouped by day (History): "Today", "Yesterday, Nov 13", then the day,
 * "Nov 12", with its year when that is not this year (core's `dayLabel`).
 */
fun dayLabel(at: Long, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
    val day = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    if (day == today) return "Today"
    val shown = shortDay(at, now, zone)
    return if (day == today.minusDays(1)) "Yesterday, $shown" else shown
}
