package app.penmoss

import org.junit.Assert.assertTrue
import java.io.File
import java.util.Locale

/**
 * One way for every wall-clock budget to report (PEN-402), as scripts/budget.mjs does for the
 * web's and the packages': a `[budget]` line in the test's output (the budgets run shows it), the
 * number appended to $PENMOSS_PERF_OUT for scripts/perf.mjs to gather into perf.json, and a
 * failure when it is over [limit]. A null [limit] records a number with no bound of its own.
 * Returns [value].
 */
fun budget(name: String, value: Double, limit: Double?, unit: String = "ms"): Double {
    val shown = "${round(value)} $unit"
    val of = if (limit == null) "" else " (limit ${round(limit)} $unit, ${Math.round(value / limit * 100)}%)"
    println("[budget] $name: $shown$of")
    System.getenv("PENMOSS_PERF_OUT")?.takeIf { it.isNotEmpty() }?.let { path ->
        // By hand: Android's org.json is a stub outside Robolectric.
        val quoted = { text: String -> "\"" + text.replace("\\", "\\\\").replace("\"", "\\\"") + "\"" }
        File(path).appendText("{\"name\":${quoted(name)},\"value\":$value,\"limit\":${limit ?: "null"},\"unit\":${quoted(unit)}}\n")
    }
    if (limit != null) assertTrue("$name: $shown, over its ${round(limit)} $unit", value < limit)
    return value
}

/** The middle sample (the upper middle of an even count). */
fun median(samples: List<Number>): Double = samples.map { it.toDouble() }.sorted()[samples.size / 2]

private fun round(value: Double): String =
    if (Math.abs(value) >= 100) Math.round(value).toString() else String.format(Locale.ROOT, "%.2f", value).trimEnd('0').trimEnd('.')
