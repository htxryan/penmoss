package app.penmoss.engine.bridge

/**
 * A property's name as core's `propertyNameProblem` judges it (PEN-208 T3), with core's limits and
 * words (`PropertiesCore.kt`): `apps/android/contract/property-names-v1.json` holds names and what
 * core says of each, which `PropertyNamesTest` replays, so the phone refuses the names the Mac does.
 */
object PropertyNames {
    /** Why [name] can't be a property's, or null when it can. */
    fun problem(name: String): String? {
        val trimmed = name.trim()
        return when {
            trimmed.isEmpty() -> PropertyNameProblems.EMPTY
            trimmed != name -> PropertyNameProblems.PADDED
            name.codePointCount(0, name.length) > PropertiesCore.NAME_MAX -> PropertyNameProblems.LONG
            name.any { it == '\r' || it == '\n' || it == '/' } -> PropertyNameProblems.BREAKS
            name.lowercase() in PropertiesCore.RESERVED -> PropertyNameProblems.RESERVED.replace("{name}", name)
            else -> null
        }
    }

    /** Why [name] can't be added to a note that has [taken] (or renamed to it), or null. */
    fun problem(name: String, taken: Collection<String>): String? =
        problem(name) ?: PropertyNameProblems.TAKEN.replace("{name}", name).takeIf { name in taken }
}

/** A name the bridge carries: not empty, and no longer than core allows (its rules are the page's to apply). */
internal fun isPropertyName(name: String): Boolean =
    name.isNotEmpty() && name.codePointCount(0, name.length) <= PropertiesCore.NAME_MAX
