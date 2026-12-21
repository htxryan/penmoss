package app.penmoss.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.DeviceGraph
import app.penmoss.analytics.TrackScroll
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.attempt
import app.penmoss.engine.settings.LocalSettings
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.engine.settings.SettingKeys
import app.penmoss.engine.settings.ThemeCatalogue
import app.penmoss.git.LaunchPrefs
import app.penmoss.git.OnLaunch
import app.penmoss.git.listedNote
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.Toggle
import app.penmoss.ui.common.roles
import app.penmoss.ui.plugins.rememberAppFeatureOn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/*
 * Settings → Note on the phone (A1634): the Mac's Note page (`NoteSettings`), with what the
 * phone's note has. Note Width moved here from Appearance. The Mac's Note Panel, Title Bar Buttons,
 * In the Status Bar are not here: the phone's note draws its panel over the note, and its bar's
 * buttons are fixed. Under the Title has only the description (PEN-161): the phone has no status bar.
 */

/** The fields under a note's title (core's `metadata.underTitle`); the phone shows only the description. */
internal const val UNDER_TITLE = "metadata.underTitle"

/** Whether the description shows under the title. */
fun descriptionUnderTitle(values: JsonObject): Boolean =
    (values[UNDER_TITLE] as? JsonArray)?.any { (it as? JsonPrimitive)?.content == "description" } == true

/** The setting with the description in or out, keeping any other field the Mac put there. */
fun withDescription(values: JsonObject, on: Boolean): JsonArray {
    val others = (values[UNDER_TITLE] as? JsonArray).orEmpty().filter { (it as? JsonPrimitive)?.content != "description" }
    return JsonArray(if (on) others + JsonPrimitive("description") else others)
}

/** Guided New Base's line (PEN-274), as the Mac's. */
internal const val GUIDED_NEW_BASE_HELP = "New Base asks for its notes, properties and layout. Off, it makes a blank base."

/** What the Settings list says of Note: its width. */
fun noteSummary(fullWidth: Boolean): String = if (fullWidth) "Full Width" else "The Theme’s Width"

@Composable
internal fun NoteSettingsRoute(graph: DeviceGraph, onBack: () -> Unit) {
    val state by graph.settings.collectAsStateWithLifecycle()
    val appearance by graph.appearance.collectAsStateWithLifecycle()
    val settings = state.settings
    val resolved = ThemeCatalogue.bundled.resolve(settings)
    val width = (resolved.theme["editorWidth"] as? JsonPrimitive)?.content?.toDoubleOrNull()?.toInt() ?: 52
    val variant = if (appearance.isDark(isSystemInDarkTheme())) "dark" else "light"
    // On Launch and the Homepage (PEN-372): this phone's own, beside the synced settings.
    val context = LocalContext.current
    var launch by remember { mutableStateOf(LaunchPrefs.choice(context)) }
    var homepage by remember { mutableStateOf(LaunchPrefs.homepage(context)) }
    // Launch's choices are the Homepage plugin's (PEN-389): without it, the last session.
    val homepageOn = rememberAppFeatureOn(graph, PluginFeatures.HOMEPAGE)
    // Its title as it changes, and whether it is still there to open (a rename, Trash).
    val homepageNote by produceState<HomepageTitle?>(null, homepage) {
        val home = homepage ?: run {
            value = null
            return@produceState
        }
        if (graph.git.list.value.none { it.localId == home.localId }) {
            value = HomepageTitle("", false)
            return@produceState
        }
        val notes = withContext(Dispatchers.IO) { attempt { graph.git.source(home.localId).graph.database.notes() }.getOrNull() }
            ?: return@produceState
        notes.observe(home.noteId).collect { note -> value = HomepageTitle(note?.title.orEmpty(), listedNote(note)) }
    }
    NoteSettingsScreen(
        fullWidth = settings.fullWidth,
        editorWidth = width,
        enabled = state.known,
        // Off is stored too, as the web stores it, so another device's copy never wins (A501).
        onFullWidth = { graph.changeSetting(SettingKeys.FULL_WIDTH, JsonPrimitive(it)) },
        descriptionUnderTitle = descriptionUnderTitle(settings.values),
        onDescriptionUnderTitle = { on -> graph.changeSetting(UNDER_TITLE, withDescription(settings.values, on)) },
        guidedNewBase = settings.guidedNewBase,
        onGuidedNewBase = { graph.changeSetting(SettingKeys.GUIDED_NEW_BASE, JsonPrimitive(it)) },
        onLaunch = launch,
        launchShown = homepageOn,
        onOnLaunch = { choice ->
            LaunchPrefs.setChoice(context, choice)
            launch = choice
        },
        homepage = if (homepage == null) null else homepageNote ?: HomepageTitle("", true),
        onClearHomepage = {
            LaunchPrefs.setHomepage(context, null)
            homepage = null
        },
        onBack = onBack,
        noteFont = familyName(settings.noteFont),
        noteSize = settings.noteFontSize,
        // The note in the preview is the editor page itself, at the width chosen (A418, A1634).
        notePreview = { modifier -> ThemePreview(resolved.theme, variant, modifier, fullWidth = settings.fullWidth) },
    )
}

/**
 * Settings → Note (A1634): two tabs, as Appearance's and Home's (A1633). Settings holds Layout's
 * Note Width, the theme's width or the full width; Preview holds the note as the app draws it
 * ([notePreview], the editor page itself, inert) at that width, and a line naming its font and size.
 */
@Composable
fun NoteSettingsScreen(
    fullWidth: Boolean,
    /** The theme's width, in rem, which the theme's option says. */
    editorWidth: Int,
    enabled: Boolean,
    onFullWidth: (Boolean) -> Unit,
    onBack: () -> Unit,
    /** Settings → Note's Description Under the Title (PEN-161), this phone's own. */
    descriptionUnderTitle: Boolean = false,
    onDescriptionUnderTitle: (Boolean) -> Unit = {},
    /** Settings → Note's Guided New Base (PEN-274), synced: off, New Base makes a blank base at once. */
    guidedNewBase: Boolean = true,
    onGuidedNewBase: (Boolean) -> Unit = {},
    /** On Launch (PEN-372), this phone's own. */
    onLaunch: OnLaunch = OnLaunch.RESTORE,
    /** Whether Launch shows: the Homepage plugin is on in the Primary Notebook (PEN-389). */
    launchShown: Boolean = true,
    onOnLaunch: (OnLaunch) -> Unit = {},
    /** The Homepage's title and whether it is there to open; null with none. */
    homepage: HomepageTitle? = null,
    onClearHomepage: () -> Unit = {},
    /** The Note Font's name and the Note Font Size, which the Preview tab names. */
    noteFont: String = "Theme Default",
    noteSize: Int = 16,
    /** The note in the preview: the editor page itself (ThemePreview, A418); none in tests. */
    notePreview: (@Composable (Modifier) -> Unit)? = null,
) {
    var previewing by rememberSaveable { mutableStateOf(false) }
    // The tabs hold still under the title and each tab's page scrolls under them, as Appearance's.
    SectionScreen("Note", onBack, notice = if (enabled) null else SETTINGS_WAIT, fill = true) {
        SettingsPreviewTabs(previewing, "note") { previewing = it }
        val panel = rememberScrollState()
        // How far down the page is (PEN-175); the preview is no page of settings, so it records nothing.
        if (!previewing) TrackScroll("settings", panel, "note")
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(panel).padding(top = 12.dp, bottom = 24.dp).testTag(if (previewing) "notePreviewPanel" else "noteSettingsPanel")) {
            if (previewing) {
                NotePreview(notePreview, noteFont, noteSize)
                return@Column
            }
            GroupTitle("Layout", deviceOnly = LocalSettings.isLocal(SettingKeys.FULL_WIDTH))
            Text("Note Width", Modifier.settingRow("note-width").padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.roles.rowLabel)
            Segments(
                listOf("theme" to "The Theme’s Width", "full" to "Full Width"),
                if (fullWidth) "full" else "theme",
                enabled,
                "width",
                event = "settings.note.width",
            ) { onFullWidth(it == "full") }
            if (launchShown) LaunchGroup(onLaunch, onOnLaunch, homepage, onClearHomepage)
            GroupTitle("Under the Title", deviceOnly = LocalSettings.isLocal(UNDER_TITLE))
            Toggle(
                "Description",
                null,
                descriptionUnderTitle,
                enabled,
                "underTitle-description",
                event = "settings.note.under-title",
                onChange = onDescriptionUnderTitle,
            )
            GroupTitle("Bases", deviceOnly = LocalSettings.isLocal(SettingKeys.GUIDED_NEW_BASE))
            Toggle(
                "Guided New Base",
                GUIDED_NEW_BASE_HELP,
                guidedNewBase,
                enabled,
                "guided-new-base",
                event = "settings.guided-new-base",
                onChange = onGuidedNewBase,
            )
        }
    }
}

/** The Homepage as Settings names it: its [title], and whether it is there to open ([listed]). */
data class HomepageTitle(val title: String, val listed: Boolean)

/** The Homepage's line: its title, Untitled, or why it won't open (the Mac's words). */
fun homepageLine(homepage: HomepageTitle?): String = when {
    homepage == null -> "None. Set as Homepage in a note’s ⋮ menu chooses one."
    !homepage.listed -> "Not found: it is in Trash or in a notebook that isn’t on this phone. Last Session opens instead."
    homepage.title.isBlank() -> "Untitled"
    else -> homepage.title
}

/**
 * Settings → Note → Launch (PEN-372): what a launch opens, the four choices as the Mac's, and the
 * Homepage, chosen from a note's ⋮ menu, with Clear. This phone's own (the laptop mark).
 */
@Composable
private fun LaunchGroup(choice: OnLaunch, onChoose: (OnLaunch) -> Unit, homepage: HomepageTitle?, onClear: () -> Unit) {
    GroupTitle("Launch", deviceOnly = true)
    Text("On Launch", Modifier.settingRow("on-launch").padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.roles.rowLabel)
    Help("What Penmoss opens when it starts from the launcher. A link or a shortcut still opens what it asks for.")
    OnLaunch.entries.forEach { each ->
        ChoiceRow(each.label, null, choice == each, true, "onLaunch-${each.value}", event = "settings.note.on-launch") { onChoose(each) }
    }
    Text("Homepage", Modifier.settingRow("homepage").padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp), style = MaterialTheme.roles.rowLabel)
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            homepageLine(homepage),
            Modifier.weight(1f).testTag("homepageTitle"),
            style = MaterialTheme.roles.help,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        TextButton(
            onClick = trackedClick("settings.note.homepage-clear", onClear),
            enabled = homepage != null,
            modifier = Modifier.testTag("homepageClear"),
        ) { Text("Clear") }
    }
}

/** The Preview tab's note: tall enough for the whole sample note at the default sizes, as Appearance's. */
private val PREVIEW_NOTE_HEIGHT = 548.dp

/** The note as the app draws it, inert (A1564), at its real size, then the line naming its text. */
@Composable
private fun NotePreview(note: (@Composable (Modifier) -> Unit)?, noteFont: String, noteSize: Int) {
    val colours = MaterialTheme.colorScheme
    InertPreview(Modifier.padding(horizontal = 16.dp).fillMaxWidth().testTag("notePreviewApp"), "notePreviewShield") {
        Box(Modifier.fillMaxWidth().height(PREVIEW_NOTE_HEIGHT).border(1.dp, colours.outlineVariant).background(colours.surface)) {
            if (note != null) note(Modifier.fillMaxSize())
        }
    }
}
