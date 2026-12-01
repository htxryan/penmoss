package app.penmoss.analytics

/**
 * Every string the analytics screens show on the phone (PEN-137, Copy and Title Case): the consent
 * question, Settings → Privacy, Advanced, the viewer, the confirmations and Send Feedback's logs
 * box. Core's `copy.ts` keeps them once for both platforms; its Android words are generated into
 * `AnalyticsCopyText.kt` (PEN-222).
 * A `{name}` is filled in by [AnalyticsCopy.text], numbers in en-US.
 */
object AnalyticsCopy {
    val TEXT: Map<String, String> = ANALYTICS_COPY_TEXT

    /** The words for [key], with [vars] filled in (a number as en-US writes it). */
    fun text(key: String, vararg vars: Pair<String, Any>): String {
        val template = TEXT[key] ?: error("No analytics copy for $key")
        val values = vars.toMap()
        return Regex("\\{(\\w+)\\}").replace(template) { match ->
            when (val value = values[match.groupValues[1]]) {
                null -> match.value
                is Int -> AnalyticsFormat.number(value.toLong())
                is Long -> AnalyticsFormat.number(value)
                else -> value.toString()
            }
        }
    }
}
