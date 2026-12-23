package app.penmoss.engine.search

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.text.Normalizer

/**
 * A note's other names (PEN-365), as core reads them (`packages/core/src/aliases.ts`): the
 * `aliases` property, a list or one text, trimmed, each once whatever its case, at most
 * [SearchNavCore.MAX_ALIASES]; and how well a query names one.
 */
object NoteAliases {
    private val MARKS = Regex("\\p{M}+")
    private val WORDS = Regex("[^\\p{L}\\p{N}]+")

    private val APOSTROPHES = Regex("[‘’]")
    private val QUOTES = Regex("[“”]")

    /** Text folded as core's `foldText` folds it: accents dropped, curly quotes straight, lower case. */
    fun fold(text: String): String =
        MARKS.replace(Normalizer.normalize(text, Normalizer.Form.NFD), "")
            .replace(APOSTROPHES, "'")
            .replace(QUOTES, "\"")
            .lowercase()

    /** The aliases in a property's value as stored (its JSON). */
    fun of(valueJson: String?): List<String> {
        if (valueJson.isNullOrBlank()) return emptyList()
        val value = runCatching { Json.parseToJsonElement(valueJson) }.getOrNull() ?: return emptyList()
        val raw = when (value) {
            is JsonArray -> value.mapNotNull { (it as? JsonPrimitive)?.takeIf { each -> each !is kotlinx.serialization.json.JsonNull } }
            is JsonPrimitive -> if (value is kotlinx.serialization.json.JsonNull) emptyList() else listOf(value)
            else -> emptyList()
        }
        val out = mutableListOf<String>()
        val seen = mutableSetOf<String>()
        for (each in raw) {
            // Text or a number, as core takes them; true and false are no names.
            if (!each.isString && each.contentOrNull?.toDoubleOrNull() == null) continue
            val alias = each.content.trim()
            if (alias.isEmpty() || !seen.add(alias.lowercase())) continue
            out += alias
            if (out.size == SearchNavCore.MAX_ALIASES) break
        }
        return out
    }

    private fun score(alias: String, query: String): Int {
        val folded = fold(alias)
        return when {
            folded == query -> 3
            folded.startsWith(query) -> 2
            folded.split(WORDS).any { it.startsWith(query) } -> 1
            else -> 0
        }
    }

    /** The alias [query] names best (the whole alias, its start, a word's start), or null. */
    fun hit(aliases: List<String>, query: String): String? {
        val wanted = fold(query.trim())
        if (wanted.isEmpty()) return null
        var best: String? = null
        var bestScore = 0
        for (alias in aliases) {
            val score = score(alias, wanted)
            if (score > bestScore) {
                best = alias
                bestScore = score
            }
        }
        return best
    }

    /** A search result found by an alias says so, the alias marked. */
    fun snippet(alias: String): String = "Also Called \u0002$alias\u0003"

    private val OPERATOR = Regex(SearchNavCore.OPERATOR_SHAPE, RegexOption.IGNORE_CASE)

    /** Whether [query] holds an operator: the engine page reads it (PEN-378). */
    fun hasOperator(query: String): Boolean = OPERATOR.containsMatchIn(query)
}
