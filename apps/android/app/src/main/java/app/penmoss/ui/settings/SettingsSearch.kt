package app.penmoss.ui.settings

import app.penmoss.analytics.AnalyticsCopy
import app.penmoss.ui.keys.CommandRoutes

/**
 * Settings → Search Settings on the phone (PEN-146, PEN-409, A1985): every setting a person can
 * look for, by its label, its help or another word for it ("dark", "token", "hotkey"), and the
 * screen it is on. Entries are generated from `packages/core/src/settings/settings-index.ts` into
 * [SettingsSearchCore]; the ids match the Mac's `data-setting` ids so `Modifier.settingRow(id)`
 * scrolls to and marks the matching row (PEN-148).
 */
data class SettingEntry(
    val id: String,
    val label: String,
    /** The screen's name, as its row in Settings says it. */
    val section: String,
    val route: String,
    val help: String? = null,
    val aliases: List<String> = emptyList(),
    /** The built-in plugin's feature it belongs to (PEN-389): found only while that plugin is on. */
    val feature: String? = null,
)

/** The index without the settings of features whose plugin is off (PEN-389), as the web's. */
fun settingsIndexFor(featureOn: (String) -> Boolean, index: List<SettingEntry> = SETTINGS_INDEX): List<SettingEntry> =
    index.filter { entry -> entry.feature == null || featureOn(entry.feature) }

/**
 * A row's id from its label, in kebab case as the Mac's `data-setting` (`settingId` in
 * settings-index.ts): "Copy Settings…" → copy-settings, "What’s New" → whats-new.
 */
fun settingId(label: String): String =
    label.lowercase().replace(Regex("[’'‘]"), "").replace(Regex("[^a-z0-9]+"), "-").trim('-')

private val PAGE_ROUTES: Map<String, String> = mapOf(
    "appearance" to SettingsRoutes.APPEARANCE,
    "home" to SettingsRoutes.DISPLAY,
    "note" to SettingsRoutes.NOTE,
    "symbols" to SettingsRoutes.SYMBOLS,
    "daily" to SettingsRoutes.DAILY,
    "templates" to SettingsRoutes.TEMPLATES,
    "capture" to SettingsRoutes.CAPTURE,
    "ai-descriptions" to SettingsRoutes.AI,
    "shortcuts" to CommandRoutes.SHORTCUTS,
    "git" to CommandRoutes.GIT_NOTEBOOKS,
    "plugins" to SettingsRoutes.PLUGINS,
    "agent-activity" to SettingsRoutes.AGENT_ACTIVITY,
    "storage" to SettingsRoutes.STORAGE,
    "github" to SettingsRoutes.GITHUB,
    "whatsnew" to SettingsRoutes.WHATS_NEW,
    "privacy" to SettingsRoutes.PRIVACY,
)

/** Every setting on the phone's Settings, screen by screen in the list's order. */
val SETTINGS_INDEX: List<SettingEntry> = SettingsSearchCore.ENTRIES.map { spec ->
    SettingEntry(
        id = spec.id,
        label = spec.label,
        section = spec.section,
        route = PAGE_ROUTES.getValue(spec.page),
        help = spec.help ?: spec.helpKey?.let(AnalyticsCopy::text),
        aliases = spec.aliases,
        feature = spec.feature,
    )
}

private val WHITESPACE = Regex("\\s+")
private val WORD_SPLIT = Regex("[^a-z0-9']+")

private fun foldSettingText(value: String): String =
    value.lowercase().replace('’', '\'').replace('‘', '\'')

/**
 * What a search finds (PEN-146, A1985), using the same 5-tier ranker as core's `searchSettings`:
 * every word typed must be in the label, the help, the screen's name or another word for it;
 * label prefix ranks first, then word prefix in label, then label contains / all words in label,
 * then alias match, then help/section match, preserving list order within each tier.
 */
fun searchSettings(index: List<SettingEntry>, query: String): List<SettingEntry> {
    val normalized = foldSettingText(query.trim().replace(WHITESPACE, " "))
    if (normalized.isEmpty()) return emptyList()
    val words = normalized.split(" ")
    val ranked = mutableListOf<Pair<Int, SettingEntry>>()
    for (entry in index) {
        val label = foldSettingText(entry.label)
        val haystack = buildList {
            add(label)
            addAll(entry.aliases.map(::foldSettingText))
            entry.help?.takeIf { it.isNotEmpty() }?.let { add(foldSettingText(it)) }
            if (entry.section.isNotEmpty()) add(foldSettingText(entry.section))
        }.joinToString("\n")
        if (!words.all { it in haystack }) continue
        val rank = when {
            label.startsWith(normalized) -> 0
            label.split(WORD_SPLIT).any { it.startsWith(normalized) } -> 1
            normalized in label || words.all { it in label } -> 2
            entry.aliases.any { normalized in foldSettingText(it) } -> 3
            else -> 4
        }
        ranked.add(rank to entry)
    }
    return ranked.sortedBy { it.first }.map { it.second }
}
