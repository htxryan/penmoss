package app.penmoss.ai

/**
 * The words the Mac and the phone say about descriptions (A1677, A1646): each prompt's warning
 * without the token that carries the text, what Generate All and Describe Notes Now ask, and
 * Choose an AI Provider's body. Core's `AI_DESCRIPTION_COPY` keeps them once for both, generated into
 * [AiDescriptionCore] (PEN-222); `AiDescriptionsContractTest` replays both for a few
 * counts from `apps/android/contract/ai-descriptions-v1.json`. A `{count}` is filled in
 * here.
 */
object AiDescriptionCopy {
    val TEXT: Map<String, String> = AiDescriptionCore.COPY

    fun text(key: String): String = TEXT[key] ?: error("No AI description copy for $key")

    /** What Generate All says it covers before anything is sent (core's `generateAllTagsWords`). */
    fun generateAllWords(count: Int, replace: Boolean): String {
        if (count == 0) return text(if (replace) "generateAll.none" else "generateAll.allDescribed")
        val lead = when {
            replace -> if (count == 1) "generateAll.replace.one" else "generateAll.replace.many"
            else -> if (count == 1) "generateAll.missing.one" else "generateAll.missing.many"
        }
        return "${text(lead).replace("{count}", count.toString())} ${text("generateAll.each")}"
    }

    /** What Describe Notes Now says it sends, before anything is (core's `describeNotesWords`). */
    fun describeNotesWords(count: Int): String {
        if (count == 0) return text("describeAll.none")
        val lead = text(if (count == 1) "describeAll.one" else "describeAll.many")
        return "${lead.replace("{count}", count.toString())} ${text("describeAll.each")}"
    }
}

/** The longest tag description kept (core's `TAG_DESCRIPTION_MAX`, A1364). */
const val TAG_DESCRIPTION_MAX = AiDescriptionCore.TAG_DESCRIPTION_MAX
