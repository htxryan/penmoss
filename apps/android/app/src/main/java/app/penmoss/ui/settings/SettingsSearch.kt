package app.penmoss.ui.settings

import app.penmoss.analytics.AnalyticsCopy
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.ui.keys.CommandRoutes

/**
 * Settings → Search Settings on the phone (PEN-146): every setting a person can look for, by its
 * label, its help or another word for it ("dark", "token", "hotkey"), and the screen it is on.
 * The ids are the rows' labels in kebab case, as the Mac's `data-setting` ids are: the row with
 * `Modifier.settingRow(id)` is the one a result scrolls to and marks (PEN-148).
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

private fun entry(label: String, section: String, route: String, help: String? = null, vararg aliases: String) =
    SettingEntry(settingId(label), label, section, route, help, aliases.toList())

/** An entry of a built-in plugin's feature (PEN-389). */
private fun SettingEntry.of(feature: String) = copy(feature = feature)

/** Every setting on the phone's Settings, screen by screen in the list's order. */
val SETTINGS_INDEX: List<SettingEntry> = listOf(
    entry("Mode", "Appearance", SettingsRoutes.APPEARANCE, "Light, dark, or the same as this phone", "dark", "light", "night", "system"),
    entry("Theme", "Appearance", SettingsRoutes.APPEARANCE, "Penmoss, Paper, Slate, Nord and your own", "colours", "colors", "palette"),
    entry("Customize Theme", "Appearance", SettingsRoutes.APPEARANCE, "Your own copy of a theme, its colours and fonts", "theme editor", "custom theme", "duplicate"),
    entry("Interface Font", "Appearance", SettingsRoutes.APPEARANCE, "The app’s own text", "typeface"),
    entry("Note Font", "Appearance", SettingsRoutes.APPEARANCE, "Your notes’ text", "typeface"),
    entry("Note Font Size", "Appearance", SettingsRoutes.APPEARANCE, "12 to 28 px", "text size", "bigger", "smaller"),
    entry("Shortcuts on Home", "Home", SettingsRoutes.DISPLAY, "Tags, Today, This Week, Graph and Commands", "hide", "sidebar", "buttons"),
    entry("Sections", "Home", SettingsRoutes.DISPLAY, "Quick Access, Recent Notes and Notebooks, in your order", "reorder", "sidebar"),
    entry("Show Notebook Names", "Home", SettingsRoutes.DISPLAY, "In Quick Access", "quick access"),
    entry("Notes in the Sidebar", "Home", SettingsRoutes.DISPLAY, "Quick Access's notes, one tap each", "quick access", "drawer", "menu", "pinned"),
    entry("Recent Notes", "Home", SettingsRoutes.DISPLAY, "How many Home lists", "recent count"),
    entry("Note Width", "Note", SettingsRoutes.NOTE, "The theme’s width or the full width", "full width", "wide", "layout"),
    entry("On Launch", "Note", SettingsRoutes.NOTE, "Last Session, Today’s Note, Homepage or New Note", "startup", "start", "open at launch", "restore", "session", "default note").of(PluginFeatures.HOMEPAGE),
    entry("Homepage", "Note", SettingsRoutes.NOTE, "The note On Launch and Go to Homepage open", "home page", "start page", "default note", "startup note").of(PluginFeatures.HOMEPAGE),
    entry("Description Under the Title", "Note", SettingsRoutes.NOTE, "The note’s description under its title", "description", "under the title", "metadata", "ai"),
    entry("Guided New Base", "Note", SettingsRoutes.NOTE, "New Base asks for its notes, properties and layout", "new base", "base", "wizard", "steps", "blank base", "database"),
    entry("Symbols", "Symbols", SettingsRoutes.SYMBOLS, "Mark a line with a symbol at its start", "line symbols", "glyph", "emoji", "star").of(PluginFeatures.LINE_SYMBOLS),
    entry("Add a Symbol or List Item", "Symbols", SettingsRoutes.SYMBOLS, "Up to nine: a symbol, Checkbox, Bulleted or Numbered List Item").of(PluginFeatures.LINE_SYMBOLS),
    entry("Change Their Shortcuts", "Symbols", SettingsRoutes.SYMBOLS, null, "symbol keys", "keys").of(PluginFeatures.LINE_SYMBOLS),
    entry("Restore Defaults", "Symbols", SettingsRoutes.SYMBOLS, null, "reset symbols", "default symbols").of(PluginFeatures.LINE_SYMBOLS),
    entry("Time Zone", "Daily Notes", SettingsRoutes.DAILY, "Which day today is", "timezone", "zone", "clock"),
    entry("Daily Template", "Daily Notes", SettingsRoutes.DAILY, "What a new daily note starts with", "journal", "today"),
    entry("Weekly Template", "Daily Notes", SettingsRoutes.DAILY, "What a new weekly note starts with", "journal", "week"),
    entry("Templates Folder", "Templates", SettingsRoutes.TEMPLATES, "The folder whose notes are templates", "template", "templater", "placeholders"),
    entry("Folder Templates", "Templates", SettingsRoutes.TEMPLATES, "The template a new note in a folder starts from", "template", "folder template", "new note"),
    entry("Saves To", "Quick Capture", SettingsRoutes.CAPTURE, "Today’s note or a new note in Inbox", "capture", "inbox", "share", "widget", "tile"),
    entry("Save Page Text", "Quick Capture", SettingsRoutes.CAPTURE, "A link’s page saved in a new note", "links", "web page", "clip", "article", "url"),
    entry("Save Screenshot", "Quick Capture", SettingsRoutes.CAPTURE, "A full-length picture of a link’s page", "links", "web page", "clip", "screenshot", "url"),
    entry("Describe Notes", "AI Descriptions", SettingsRoutes.AI, "AI writes a short description of each note, for agents", "ai", "claude", "anthropic", "summary", "description"),
    entry("Describe a Note", "AI Descriptions", SettingsRoutes.AI, "After a pause, or at each sync", "ai", "when", "pause"),
    entry("Describe All Notes", "AI Descriptions", SettingsRoutes.AI, "Every notebook’s notes that want a description, now", "ai", "describe notes now", "bulk", "every note", "all notebooks"),
    entry("AI Provider", "AI Descriptions", SettingsRoutes.AI, "Anthropic with an API key, or Not Set Up", "ai", "anthropic", "api key", "claude"),
    entry("Model", "AI Descriptions", SettingsRoutes.AI, null, "ai", "claude", "haiku", "sonnet"),
    entry("Note Prompt", "AI Descriptions", SettingsRoutes.AI, "What the AI is asked for each note, with tokens", "ai", "prompt", "tokens", "template"),
    entry("Tag Prompt", "AI Descriptions", SettingsRoutes.AI, "What the AI is asked to generate a tag’s description, with tokens", "ai", "prompt", "tags", "tag description", "tokens", "template"),
    entry("Keyboard Shortcuts", "Keyboard Shortcuts", CommandRoutes.SHORTCUTS, "For a hardware keyboard", "keys", "hotkey", "keybindings"),
    entry("All Notebooks", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, "The notebooks on this phone", "git", "repository", "repo"),
    entry("Add Notebook", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, "From a private GitHub repository", "new notebook", "clone", "repository"),
    entry("Primary Notebook", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, "Holds your journal, Inbox and these settings", "journal notebook", "default notebook"),
    entry("Keep Settings in Step", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, "The primary notebook’s changes go to the others", "between notebooks", "sync settings", "same settings"),
    entry("Copy Tags When Copying Notes", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, "Copy to Notebook’s starting choice", "between notebooks"),
    entry("Copy Settings…", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, null, "between notebooks", "same settings", "duplicate settings"),
    entry("Commit Identity", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, "The name and email commits are made with", "commits from this phone", "author", "commit name", "commit email", "signing", "git config", "git identity", "email", "signing key", "ssh"),
    entry("Background Sync", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, null, "battery", "doze", "every", "period"),
    entry("Relay URL", "All Notebooks", CommandRoutes.GIT_NOTEBOOKS, null, "relay", "open in browser", "browser", "app.penmoss.app", "mcp.penmoss.app"),
    entry("Pages", "Plugins", SettingsRoutes.PLUGINS, "Small web apps in your notebook, made with your agents", "plugins", "plug-ins", "extensions", "web app", "artifact", "page", "turn off"),
    entry("Natural Language Dates", "Plugins", SettingsRoutes.PLUGINS, "Type @ and a day to put that date in a note", "dates", "today", "tomorrow", "insert dates as", "date format", "iso date"),
    entry("Icons", "Plugins", SettingsRoutes.PLUGINS, "An icon of their own for notes, folders and tags", "icon", "emoji", "set icon"),
    entry("Advanced Tables", "Plugins", SettingsRoutes.PLUGINS, "Sort a table by a column, and fill cells from formulas", "tables", "sort", "formulas", "tblfm"),
    entry("Outliner", "Plugins", SettingsRoutes.PLUGINS, "Move a list item with its children, and zoom into one", "outline", "list", "move item", "zoom", "hoist"),
    entry("Same Plugins in Every Notebook", "Plugins", SettingsRoutes.PLUGINS, "Every notebook uses the primary notebook’s plugins", "sync plugins", "all notebooks", "between notebooks", "primary notebook"),
    entry("From GitHub", "Plugins", SettingsRoutes.PLUGINS, "Copies a plugin’s latest release into this notebook", "install from github", "install plugin", "add plugin", "plugin", "github"),
    entry("Plugin Updates", "Plugins", SettingsRoutes.PLUGINS, "Compares each plugin installed from GitHub with its latest release", "check for updates", "update plugin", "plugin update"),
    entry("Agent Activity", "Agent Activity", SettingsRoutes.AGENT_ACTIVITY, "What agents changed, in every notebook, with Undo", "agents", "undo", "mcp", "cli"),
    entry("Files and Pictures in Notes", "Storage", SettingsRoutes.STORAGE, "The space they take on this phone", "attachments", "space", "disk"),
    entry("Pictures from the Web", "Storage", SettingsRoutes.STORAGE, "Kept to show again; Clear empties them", "cache", "images"),
    entry("Load Pictures from the Web", "Storage", SettingsRoutes.STORAGE, "Always, On Wi-Fi or Never", "privacy", "images", "mobile data", "wifi"),
    entry("GitHub", "GitHub", SettingsRoutes.GITHUB, "Your GitHub account on this phone", "account", "sign in", "sign out", "login"),
    entry("GitHub Token", "GitHub", SettingsRoutes.GITHUB, "Use a token instead of signing in, or add an account with one", "token", "personal access token", "pat"),
    entry("Send Feedback", "GitHub", SettingsRoutes.GITHUB, "Files an issue in htxryan/penmoss with your GitHub account", "bug", "report", "feature request", "outbox"),
    entry("What’s New", "What’s New", SettingsRoutes.WHATS_NEW, "This version and earlier ones", "version", "release notes", "changelog", "update"),
    entry("Open Source Notices", "What’s New", SettingsRoutes.WHATS_NEW, "The licences of the open source software Penmoss includes", "licences", "licenses", "third-party notices", "credits", "about", "lucide"),
    // Settings → Privacy (PEN-137): the Mac's data-setting ids and aliases, "Privacy" or "Privacy › Advanced".
    entry("Share Usage Data", PRIVACY, SettingsRoutes.PRIVACY, AnalyticsCopy.text("privacy.share.hint"), "analytics", "telemetry", "tracking", "usage", "usage data", "statistics", "opt out", "consent"),
    entry("View Analytics Data", PRIVACY, SettingsRoutes.PRIVACY, AnalyticsCopy.text("privacy.lead"), "analytics", "telemetry", "tracking", "events", "what is recorded", "usage"),
    entry("Analytics ID", PRIVACY, SettingsRoutes.PRIVACY, null, "analytics", "telemetry", "install id", "identifier"),
    entry("Reset My Analytics ID", PRIVACY, SettingsRoutes.PRIVACY, null, "analytics", "telemetry", "new id", "reset"),
    entry("Delete My Shared Data", PRIVACY, SettingsRoutes.PRIVACY, AnalyticsCopy.text("forget.title"), "analytics", "telemetry", "tracking", "forget", "erase", "gdpr", "delete data"),
    entry("Logs", PRIVACY, SettingsRoutes.PRIVACY, AnalyticsCopy.text("privacy.logs.button"), "logs", "log file", "diagnostics", "debug", "crash", "share logs"),
    entry("Advanced", PRIVACY, SettingsRoutes.PRIVACY, null, "analytics", "telemetry", "limits", "storage", "retention", "diagnostics"),
    entry("Keep Events For", PRIVACY_ADVANCED, SettingsRoutes.PRIVACY, "1–360 days", "analytics", "telemetry", "usage", "retention", "history", "limit"),
    entry("Keep at Most", PRIVACY_ADVANCED, SettingsRoutes.PRIVACY, "500–800,000 events", "analytics", "telemetry", "usage", "retention", "history", "limit"),
    entry("Log File Size", PRIVACY_ADVANCED, SettingsRoutes.PRIVACY, "250–80,000 KB", "logs", "diagnostics", "disk space", "retention"),
    entry("Log Files Kept", PRIVACY_ADVANCED, SettingsRoutes.PRIVACY, "1–5 files", "logs", "diagnostics", "disk space", "retention"),
    entry("Keep Log Lines For", PRIVACY_ADVANCED, SettingsRoutes.PRIVACY, "1–360 days", "logs", "diagnostics", "disk space", "retention"),
    entry("Attach Logs from the Last", PRIVACY_ADVANCED, SettingsRoutes.PRIVACY, "1–168 hours of logs in a bug report", "logs", "diagnostics", "bug report", "feedback"),
    SettingEntry("report-at-most-lines", "At Most", PRIVACY_ADVANCED, SettingsRoutes.PRIVACY, "50–2,000 lines in a bug report", listOf("logs", "diagnostics", "bug report", "feedback")),
    SettingEntry("report-at-most-kb", "At Most", PRIVACY_ADVANCED, SettingsRoutes.PRIVACY, "4–40 KB of logs in a bug report", listOf("logs", "diagnostics", "bug report", "feedback")),
)

/** Where Privacy's rows are, as a result says it. */
private const val PRIVACY = "Privacy"
private const val PRIVACY_ADVANCED = "Privacy › Advanced"

/**
 * What a search finds (PEN-146): every word typed must be in the label, the help, the screen's
 * name or another word for it. A label's matches come first, then the rest in the list's order.
 */
fun searchSettings(index: List<SettingEntry>, query: String): List<SettingEntry> {
    val words = query.trim().lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return emptyList()
    fun haystack(entry: SettingEntry) = (listOf(entry.label, entry.section, entry.help.orEmpty()) + entry.aliases).joinToString(" ").lowercase().replace('’', '\'')
    val found = index.filter { entry -> val text = haystack(entry); words.all { it.replace('’', '\'') in text } }
    val (labelled, rest) = found.partition { entry -> words.all { it in entry.label.lowercase() } }
    return labelled + rest
}
