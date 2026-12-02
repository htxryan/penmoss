package app.penmoss.engine.settings

/**
 * The look and layout this phone keeps alone (Ryan, 18 Nov 2026, A1626): Appearance's theme, mode,
 * fonts and text size, Home's shortcuts and sections, Quick Access's display, and the note's width
 * and bars, which the phone ignores. Written only to this phone's database, never to a notebook,
 * so a theme picked on another device never reaches it. Core's `isLocalSetting`, from the list
 * generated from core (`LocalSettingsCore.kt`).
 */
object LocalSettings {
    /** The keys, by name. */
    val KEYS: List<String> = LocalSettingsCore.KEYS

    /** The keys, by prefix: the note's title-bar buttons. */
    val PREFIXES: List<String> = LocalSettingsCore.PREFIXES

    /** Whether [key] is kept on this phone alone. */
    fun isLocal(key: String): Boolean = key in KEYS || PREFIXES.any { key.startsWith(it) }
}
