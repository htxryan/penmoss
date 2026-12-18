package app.penmoss.ui.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.platform.testTag
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.clickable
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.filter
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.onChildren
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.data.NoteStore
import app.penmoss.engine.settings.SettingKeys
import app.penmoss.engine.settings.SettingLimits
import app.penmoss.engine.settings.Settings
import app.penmoss.engine.settings.ThemeCatalogue
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onRoot
import org.robolectric.annotation.Config
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode
import app.penmoss.ui.common.PenmossTheme

/** Settings on the phone (T40 P1; PEN-146): the list's groups and search, Appearance, Daily Notes and Quick Capture. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SettingsScreensTest {
    @get:Rule
    val compose = createComposeRule()

    private val cards = ThemeCatalogue.bundled.builtIns.map { themeCard(it, custom = false) }

    /** PEN-146: five captioned groups, each row with what it holds now (A415), the version once. */
    @Test
    fun theHomeListsEveryGroupWithWhatEachRowHoldsNow() {
        val opened = mutableListOf<String>()
        val settings = Settings(JsonObject(mapOf(SettingKeys.MODE to JsonPrimitive("dark"), SettingKeys.CAPTURE to JsonPrimitive("inbox"))))
        val notebooks = listOf(
            NotebookEntry("n1", "Personal", primary = true, status = "Synced at 4:12 PM", dot = app.penmoss.ui.common.DotState.SYNCED),
            NotebookEntry("n2", "Quanta", primary = false, status = "Synced at 4:09 PM", dot = app.penmoss.ui.common.DotState.OFFLINE),
        )
        compose.setContent {
            PenmossTheme {
                SettingsHome(
                    settingsGroups(settings, "Nord", notebooks = notebooks, storage = "79 MB", github = "htxryan", version = "0.9.3"),
                    onOpen = { opened += it },
                    onBack = {},
                )
            }
        }
        val list = compose.onNodeWithTag("settingsSections")
        compose.onNodeWithText("Look and Feel").assertIsDisplayed()
        // The rows are their names alone (PEN-311 item 7); only a notebook says how it syncs.
        compose.onNodeWithText("Nord · Dark").assertDoesNotExist()
        compose.onNodeWithText("Every Shortcut on Home").assertDoesNotExist()
        for (id in listOf("appearance", "home", "note", "symbols", "shortcuts", "notebook-n1", "git", "agent-activity", "github")) {
            list.performScrollToNode(hasTestTag("section-$id"))
            compose.onNodeWithTag("section-$id").performClick()
        }
        list.performScrollToNode(hasText("Writing"))
        list.performScrollToNode(hasText("Primary · Synced at 4:12 PM"))
        // The version is said nowhere on the list now.
        assertEquals(0, compose.onAllNodesWithText("0.9.3", substring = true).fetchSemanticsNodes().size)
        for (gone in listOf("about", "sync", "display")) compose.onNodeWithTag("section-$gone").assertDoesNotExist()
        assertEquals(
            listOf(
                SettingsRoutes.APPEARANCE, SettingsRoutes.DISPLAY, SettingsRoutes.NOTE, SettingsRoutes.SYMBOLS, app.penmoss.ui.keys.CommandRoutes.SHORTCUTS,
                "settings/git/n1", app.penmoss.ui.keys.CommandRoutes.GIT_NOTEBOOKS, SettingsRoutes.AGENT_ACTIVITY, SettingsRoutes.GITHUB,
            ),
            opened,
        )
    }

    @Test
    fun theGroupsAreTheFiveOfTheDesignInOrder() {
        val groups = settingsGroups(Settings(), "Penmoss")
        assertEquals(listOf("Look and Feel", "Writing", "Notebooks", "Agents", "This Phone"), groups.map { it.title })
        assertEquals(listOf("appearance", "home", "note", "symbols"), groups[0].sections.map { it.id })
        assertEquals(listOf("daily", "templates", "capture", "shortcuts", "ai-descriptions"), groups[1].sections.map { it.id })
        assertEquals(listOf("git", "plugins"), groups[2].sections.map { it.id })
        assertEquals(listOf("agent-activity"), groups[3].sections.map { it.id })
        assertEquals(listOf("storage", "github", "whatsnew"), groups[4].sections.map { it.id })
    }

    /** PEN-146: Search Settings finds a setting by its label, its help or another word, and opens its screen. */
    @Test
    fun searchSettingsFindsASettingAndOpensItsScreen() {
        val opened = mutableListOf<String>()
        compose.setContent { PenmossTheme { SettingsHome(settingsGroups(Settings(), "Penmoss"), onOpen = { opened += it }, onBack = {}) } }
        compose.onNodeWithTag("settingsSearch").performTextInput("dark")
        compose.onNodeWithTag("found-mode").assertIsDisplayed().performClick()
        assertEquals(listOf(SettingsRoutes.APPEARANCE), opened)
        compose.onNodeWithTag("section-appearance").assertDoesNotExist()
        compose.onNodeWithTag("settingsSearch").performTextReplacement("zzzz")
        compose.onNodeWithTag("settingsSearchNone").assertIsDisplayed()
        compose.onNodeWithTag("settingsSearch").performTextReplacement("")
        compose.onNodeWithTag("section-appearance").assertIsDisplayed()
    }

    @Test
    fun searchFindsABuiltInPluginsSettingsOnlyWhileItIsOn() {
        // PEN-389: Symbols and On Launch belong to Line Symbols and Homepage, as on the Mac.
        val off = settingsIndexFor({ false })
        assertTrue(searchSettings(off, "symbols").none { it.route == SettingsRoutes.SYMBOLS })
        assertTrue(searchSettings(off, "on launch").none { it.id == "on-launch" })
        assertTrue(searchSettings(off, "zone").any { it.id == "time-zone" })
        val on = settingsIndexFor({ true })
        assertTrue(searchSettings(on, "symbols").any { it.route == SettingsRoutes.SYMBOLS })
        assertTrue(searchSettings(on, "on launch").any { it.id == "on-launch" })
    }

    @Test
    fun theSearchMatchesEveryWordAndPutsLabelsFirst() {
        assertEquals("time-zone", searchSettings(SETTINGS_INDEX, "zone").first().id)
        assertTrue(searchSettings(SETTINGS_INDEX, "personal access token").any { it.id == "github-token" })
        assertTrue(searchSettings(SETTINGS_INDEX, "token").first().label.contains("Token"))
        assertEquals(emptyList<SettingEntry>(), searchSettings(SETTINGS_INDEX, "   "))
        assertTrue(searchSettings(SETTINGS_INDEX, "hotkey").any { it.route == app.penmoss.ui.keys.CommandRoutes.SHORTCUTS })
        // Note Width is on Note, as on the Mac (A1634).
        assertEquals(SettingsRoutes.NOTE, searchSettings(SETTINGS_INDEX, "full width").first().route)
        // Every id is unique, and every route is one of Settings' own.
        assertEquals(SETTINGS_INDEX.size, SETTINGS_INDEX.map { it.id }.toSet().size)
        assertTrue(SETTINGS_INDEX.all { it.route.startsWith("settings") })
    }

    /** T39 pass 3 (A902): one icon per screen row, each its own. */
    @Test
    fun eachSectionHasItsOwnIconAsOnTheWeb() {
        val sections = settingsGroups(Settings(), "Penmoss").flatMap { it.sections }
        val icon = sections.associate { it.id to it.icon }
        assertEquals(app.penmoss.ui.settings.SettingsIcons.Terminal, icon["git"])
        assertEquals(sections.size, sections.map { it.icon }.toSet().size)
    }

    @Test
    fun theModeButtonsChooseWithNoHelpLine() {
        var mode by mutableStateOf("system")
        compose.setContent {
            PenmossTheme {
                AppearanceScreen(mode, systemDark = true, themes = cards, chosen = "penmoss", enabled = true, onMode = { mode = it }, onTheme = {}, onBack = {})
            }
        }
        compose.onNodeWithTag("mode-system").assertIsSelected()
        compose.onNodeWithTag("mode-light").performClick()
        assertEquals("light", mode)
        compose.onNodeWithTag("mode-light").assertIsSelected()
        compose.onNodeWithTag("mode-system").assertIsNotSelected()
        compose.onNodeWithText("whatever the phone’s setting", substring = true).assertDoesNotExist()
    }

    /** A1626: the laptop marks Appearance's Theme group, kept on this phone. */
    @Test
    fun theThemeCarriesTheLaptopMarkAndSaysItIsKeptOnThisPhone() {
        compose.setContent {
            PenmossTheme {
                AppearanceScreen("system", systemDark = false, themes = cards, chosen = "penmoss", enabled = true, onMode = {}, onTheme = {}, onBack = {})
            }
        }
        // Unmerged, as BetweenNotebooksScreenTest finds the laptop: the mark is inside its row's semantics.
        compose.onAllNodesWithTag("deviceOnly", useUnmergedTree = true).onFirst().assertContentDescriptionEquals(app.penmoss.ui.settings.DEVICE_ONLY_GROUP_TIP)
    }

    /** A1582, A1619: on the Preview tab, the interface's text at its real size, labelled, and the note's font and size. */
    @Test
    fun appearanceShowsTheFontsAtTheirRealSizeAndFollowsAChange() {
        var fonts by mutableStateOf(FontsUi("theme", "theme", 16, {}, {}, {}))
        compose.setContent {
            PenmossTheme {
                AppearanceScreen(
                    "system", systemDark = false, themes = cards, chosen = "penmoss", enabled = true, onMode = {}, onTheme = {}, onBack = {}, fonts = fonts,
                )
            }
        }
        // On the Preview tab, under the preview (A1619).
        compose.onNodeWithTag("fontsAtSize").assertDoesNotExist()
        compose.onNodeWithTag("appearancePreviewTab").performClick()
        compose.onNodeWithTag("fontsAtSize").assertIsDisplayed()
        compose.onNodeWithText("Setting · Theme Default · 16 sp").assertExists()
        compose.onNodeWithText("Page Title · Theme Default · 24 sp").assertExists()
        compose.onNodeWithTag("fontsAtSize-note").assertDoesNotExist()
        fonts = FontsUi("serif", "mono", 20, {}, {}, {})
        compose.onNodeWithText("Setting · Serif · 16 sp").assertExists()
    }

    /** A1564: the preview is the app itself (Home's own shortcut row and the note page), inert. */
    @Test
    fun thePreviewIsItsOwnTabTheAppItselfAndTakesNoTouchOrFocus() {
        var touched = false
        compose.setContent {
            PenmossTheme {
                AppearanceScreen(
                    "system", systemDark = false, themes = cards, chosen = "penmoss", enabled = true, onMode = {}, onTheme = {}, onBack = {},
                    notePreview = { modifier -> Box(modifier.clickable { touched = true }.testTag("previewNote")) },
                    homeShortcuts = HomeShortcuts(graph = false),
                )
            }
        }
        // A1619 (option 3): Settings first, with only the controls; the preview is on its own tab.
        compose.onNodeWithTag("appearanceSettingsTab").assertIsSelected()
        compose.onNodeWithTag("appearancePreviewApp").assertDoesNotExist()
        compose.onNodeWithTag("themeGrid").assertExists()
        compose.onNodeWithTag("appearancePreviewTab").performClick()
        compose.onNodeWithTag("appearancePreviewApp").assertIsDisplayed()
        compose.onNodeWithTag("themeGrid").assertDoesNotExist()
        // The preview alone, no caption (PEN-311 item 7).
        compose.onNodeWithTag("appearancePreviewCaption").assertDoesNotExist()
        // Its buttons and its note are drawn but out of reach: TalkBack and a test find none.
        compose.onNodeWithTag("homeShortcuts").assertDoesNotExist()
        compose.onNodeWithTag("homeSearch").assertDoesNotExist()
        compose.onNodeWithTag("previewNote").assertDoesNotExist()
        compose.onNodeWithTag("appearancePreviewApp").performTouchInput { click(center) }
        compose.waitForIdle()
        assertFalse(touched)
        compose.onNodeWithTag("appearanceSettingsTab").performClick()
        compose.onNodeWithTag("themeGrid").assertExists()
    }

    @Test
    // A phone's height: the tabs hold still and the Settings tab scrolls under them (A1619).
    @org.robolectric.annotation.Config(qualifiers = "w411dp-h900dp")
    fun theThemeGridShowsEveryBuiltInAndChoosesOne() {
        var chosen by mutableStateOf("penmoss")
        compose.setContent {
            PenmossTheme {
                AppearanceScreen("system", systemDark = false, themes = cards, chosen = chosen, enabled = true, onMode = {}, onTheme = { chosen = it }, onBack = {})
            }
        }
        for (id in listOf("penmoss", "paper", "slate", "nord", "solarized", "gruvbox", "rose-pine", "high-contrast")) {
            compose.onNodeWithTag("theme-$id").performScrollTo().assertIsDisplayed()
        }
        compose.onNodeWithTag("theme-penmoss").performScrollTo().assertIsSelected()
        compose.onNodeWithTag("theme-nord").performScrollTo().performClick()
        assertEquals("nord", chosen)
        compose.onNodeWithTag("theme-nord").assertIsSelected()
        compose.onNodeWithTag("theme-penmoss").assertIsNotSelected()
        compose.onNodeWithTag("appearanceTabs").assertExists()
        // Note Width moved to Settings → Note, as on the Mac (A1634).
        compose.onNodeWithTag("width-full").assertDoesNotExist()
    }

    /** A1634: Settings → Note holds Note Width, the theme's or the whole screen (ST11), kept on this phone. */
    @Test
    @org.robolectric.annotation.Config(qualifiers = "w411dp-h900dp")
    fun noteChoosesTheNoteWidthOnItsSettingsTab() {
        var full by mutableStateOf(false)
        compose.setContent {
            PenmossTheme { NoteSettingsScreen(fullWidth = full, editorWidth = 52, enabled = true, onFullWidth = { full = it }, onBack = {}) }
        }
        compose.onNodeWithTag("noteSettingsTab").assertIsSelected()
        compose.onNodeWithText("Layout").assertIsDisplayed()
        // Layout, Launch (PEN-372) and Under the Title (PEN-161), all kept on this phone.
        compose.onAllNodesWithTag("deviceOnly", useUnmergedTree = true).assertCountEquals(3)
        compose.onNodeWithText("The theme’s is 52 rem.", substring = true).assertDoesNotExist()
        compose.onNodeWithTag("width-theme").assertIsSelected()
        compose.onNodeWithTag("width-full").performClick()
        assertTrue(full)
        compose.onNodeWithTag("width-full").assertIsSelected()
        compose.onNodeWithTag("width-theme").performClick()
        assertFalse(full)
    }

    /** PEN-372: Settings → Note → Launch, On Launch's four choices and the Homepage with Clear. */
    @Test
    @org.robolectric.annotation.Config(qualifiers = "w411dp-h900dp")
    fun noteChoosesWhatALaunchOpensAndClearsTheHomepage() {
        var choice by mutableStateOf(app.penmoss.git.OnLaunch.RESTORE)
        var homepage by mutableStateOf<HomepageTitle?>(HomepageTitle("Plan", true))
        compose.setContent {
            PenmossTheme {
                NoteSettingsScreen(
                    fullWidth = false, editorWidth = 52, enabled = true, onFullWidth = {}, onBack = {},
                    onLaunch = choice, onOnLaunch = { choice = it },
                    homepage = homepage, onClearHomepage = { homepage = null },
                )
            }
        }
        compose.onNodeWithText("Launch").performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("onLaunch-restore").performScrollTo().assertIsSelected()
        compose.onNodeWithTag("onLaunch-homepage").performScrollTo().performClick()
        assertEquals(app.penmoss.git.OnLaunch.HOMEPAGE, choice)
        compose.onNodeWithTag("onLaunch-homepage").assertIsSelected()
        compose.onNodeWithTag("onLaunch-restore").assertIsNotSelected()
        compose.onNodeWithTag("homepageTitle").performScrollTo().assertTextEquals("Plan")
        compose.onNodeWithTag("homepageClear").assertIsEnabled().performClick()
        assertNull(homepage)
        compose.onNodeWithTag("homepageTitle").assertTextEquals("None. Set as Homepage in a note’s ⋮ menu chooses one.")
        compose.onNodeWithTag("homepageClear").assertIsNotEnabled()
        homepage = HomepageTitle("Plan", false)
        compose.onNodeWithTag("homepageTitle").assertTextEquals(homepageLine(HomepageTitle("Plan", false)))
        assertTrue(homepageLine(HomepageTitle("", false)).endsWith("Last Session opens instead."))
        assertEquals("Untitled", homepageLine(HomepageTitle("", true)))
    }

    /** A1633, A1634: Note's Preview tab is the note itself, inert, with a line naming its font and size. */
    @Test
    fun notesPreviewIsTheNoteItselfAndTakesNoTouch() {
        var touched = false
        compose.setContent {
            PenmossTheme {
                NoteSettingsScreen(
                    fullWidth = true, editorWidth = 52, enabled = true, onFullWidth = {}, onBack = {},
                    noteFont = "Serif", noteSize = 18,
                    notePreview = { modifier -> Box(modifier.clickable { touched = true }.testTag("previewNote")) },
                )
            }
        }
        compose.onNodeWithTag("notePreviewApp").assertDoesNotExist()
        compose.onNodeWithTag("notePreviewTab").performClick()
        compose.onNodeWithTag("notePreviewTab").assertIsSelected()
        compose.onNodeWithTag("width-full").assertDoesNotExist()
        compose.onNodeWithTag("notePreviewCaption").assertDoesNotExist()
        compose.onNodeWithTag("notePreviewFont").assertDoesNotExist()
        compose.onNodeWithTag("previewNote").assertDoesNotExist()
        compose.onNodeWithTag("notePreviewApp").assertIsDisplayed().performTouchInput { click(center) }
        compose.waitForIdle()
        assertFalse(touched)
        compose.onNodeWithTag("noteSettingsTab").performClick()
        compose.onNodeWithTag("width-full").assertIsSelected()
    }

    @Test
    fun noteWaitsForTheSettingsAndSaysWhy() {
        compose.setContent {
            PenmossTheme { NoteSettingsScreen(fullWidth = false, editorWidth = 52, enabled = false, onFullWidth = {}, onBack = {}) }
        }
        compose.onNodeWithText(SETTINGS_WAIT).assertIsDisplayed()
        compose.onNodeWithTag("width-full").assertIsNotEnabled()
        assertEquals("The Theme’s Width", noteSummary(false))
        assertEquals("Full Width", noteSummary(true))
    }

    @Test
    fun beforeTheServerSendsSettingsNothingCanBeChangedAndTheScreenSaysWhy() {
        compose.setContent {
            PenmossTheme {
                AppearanceScreen("system", systemDark = false, themes = cards, chosen = "penmoss", enabled = false, onMode = {}, onTheme = {}, onBack = {})
            }
        }
        compose.onNodeWithText(SETTINGS_WAIT).assertIsDisplayed()
        compose.onNodeWithTag("mode-dark").assertIsNotEnabled()
        compose.onNodeWithTag("theme-nord").performScrollTo().assertIsNotEnabled()
    }

    /** PEN-146 option B: the template saves itself once typing rests, says Saved, and Use the Default removes it. */
    @Test
    fun aTemplateSavesAsYouTypeAndUseTheDefaultRemovesIt() {
        val saved = mutableListOf<Pair<String, String?>>()
        var daily by mutableStateOf(TemplateField(SettingKeys.DAILY_TEMPLATE, "Daily Template", "## Plan\n\n## Notes\n", custom = false))
        compose.setContent {
            PenmossTheme {
                DailyNotesScreen(
                    timeZone = "America/Chicago",
                    today = java.time.LocalDate.of(2026, 11, 15),
                    templates = listOf(daily, TemplateField(SettingKeys.WEEKLY_TEMPLATE, "Weekly Template", "## Goals\n", custom = false)),
                    enabled = true,
                    onTimeZone = {},
                    onSave = { key, value ->
                        saved += key to value
                        if (key == SettingKeys.DAILY_TEMPLATE) daily = daily.copy(saved = value ?: "## Plan\n\n## Notes\n", custom = value != null)
                    },
                    onBack = {},
                    phoneZone = "Europe/London",
                )
            }
        }
        compose.onNodeWithText("America/Chicago · today is Sunday 15 November").assertIsDisplayed()
        compose.onNodeWithTag("dailyUsePhoneZone").assertIsDisplayed()
        // Nothing custom: Use the Default does nothing yet.
        compose.onNodeWithTag("reset-template.daily").performScrollTo().assertIsNotEnabled()
        compose.mainClock.autoAdvance = false
        compose.onNodeWithTag("template-template.daily").performTextReplacement("# {{longDate}}\n## Plan\n")
        // Not until typing rests.
        compose.mainClock.advanceTimeBy(TEMPLATE_SAVE_MS / 2)
        assertTrue(saved.isEmpty())
        compose.mainClock.advanceTimeBy(TEMPLATE_SAVE_MS)
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        assertEquals(listOf(SettingKeys.DAILY_TEMPLATE to "# {{longDate}}\n## Plan\n"), saved)
        compose.onNodeWithTag("templateStatus", useUnmergedTree = true).assertTextEquals("✓ Saved")
        // Preview: today's note, as the template makes it, drawn (A1612), in place of the field.
        compose.onNodeWithTag("templatePreviewTab").performScrollTo().performClick()
        compose.onNodeWithTag("template-template.daily").assertDoesNotExist()
        compose.onNodeWithText("Sunday 15 November 2026").assertIsDisplayed()
        compose.onNodeWithText("Plan").assertIsDisplayed()
        compose.onNodeWithText("# Sunday 15 November 2026", substring = true).assertDoesNotExist()
        compose.onNodeWithTag("templateWriteTab").performScrollTo().performClick()
        compose.onNodeWithTag("reset-template.daily").performScrollTo().assertIsEnabled().performClick()
        assertEquals(SettingKeys.DAILY_TEMPLATE to null, saved.last())
        compose.onNodeWithText("Back to the Default").assertIsDisplayed()
        // The weekly template is the other tab, over the same editor.
        compose.onNodeWithTag("tab-template.weekly").performClick()
        compose.onNodeWithTag("template-template.weekly").assertExists()
        compose.onNodeWithTag("template-template.daily").assertDoesNotExist()
    }

    @Test
    fun aPlaceholderGoesInAtTheCursor() {
        val saved = mutableListOf<Pair<String, String?>>()
        compose.setContent {
            PenmossTheme {
                DailyNotesScreen(
                    timeZone = "UTC",
                    today = java.time.LocalDate.of(2026, 10, 21),
                    templates = listOf(TemplateField(SettingKeys.DAILY_TEMPLATE, "Daily Template", "", custom = false)),
                    enabled = true,
                    onTimeZone = {},
                    onSave = { key, value -> saved += key to value },
                    onBack = {},
                )
            }
        }
        compose.onNodeWithTag("placeholder-template.daily").performScrollTo().performClick()
        compose.onNodeWithTag("insert-{{weekday}}").performClick()
        compose.waitUntil(3_000) { saved.isNotEmpty() }
        assertEquals(SettingKeys.DAILY_TEMPLATE to "{{weekday}}", saved.last())
        compose.onNodeWithTag("templatePreviewTab").performScrollTo().performClick()
        compose.onNodeWithText("Wednesday").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w411dp-h914dp")
    fun theTemplateFillsThePagesSpareHeightAndThePageHoldsStill() {
        compose.setContent {
            PenmossTheme {
                DailyNotesScreen(
                    timeZone = "UTC",
                    today = java.time.LocalDate.of(2026, 10, 21),
                    templates = listOf(TemplateField(SettingKeys.DAILY_TEMPLATE, "Daily Template", "## Plan\n", custom = false)),
                    enabled = true,
                    onTimeZone = {},
                    onSave = { _, _ -> },
                    onBack = {},
                    notebook = "Personal",
                )
            }
        }
        val root = compose.onRoot().getUnclippedBoundsInRoot()
        val field = compose.onNodeWithTag("template-template.daily").getUnclippedBoundsInRoot()
        val help = compose.onNodeWithText("These belong to Personal", substring = true).assertIsDisplayed().getUnclippedBoundsInRoot()
        // The field takes what the rest leave: tall, and the help still on the page under it.
        assertTrue("field ${field.height}", field.height > 300.dp)
        assertTrue(help.bottom <= root.bottom)
        assertTrue(help.top > field.bottom)
        // Preview takes the same frame.
        compose.onNodeWithTag("templatePreviewTab").performScrollTo().performClick()
        val preview = compose.onNodeWithTag("templatePreview").getUnclippedBoundsInRoot()
        assertTrue("preview ${preview.height}", preview.height > 300.dp)
    }

    @Test
    fun aTemplateFillsAsCoresFillTemplateDoes() {
        val day = java.time.LocalDate.of(2026, 10, 21)
        assertEquals(
            "2026-10-21 Wednesday 21 October 2026 Wednesday 2026-W43 2026 10 {{other}}",
            fillTemplate("{{date}} {{longDate}} {{weekday}} {{week}} {{year}} {{month}} {{other}}", weekly = false, date = day),
        )
        // A week's from its Monday; its year is the ISO week's.
        assertEquals("2026-10-19 2026-W43", fillTemplate("{{date}} {{ week }}", weekly = true, date = day))
        assertEquals("2026-W53 2026", fillTemplate("{{week}} {{year}}", weekly = true, date = java.time.LocalDate.of(2027, 1, 1)))
    }

    @Test
    fun theTimeZoneSearchFindsZonesByAnyWordAndOffersThePhonesOwn() {
        val picked = mutableListOf<String>()
        compose.setContent {
            PenmossTheme {
                TimeZonePicker(current = "America/Chicago", phoneZone = "Europe/London", zones = regionTimeZones(), onPick = { picked += it }, onBack = {})
            }
        }
        compose.onNodeWithTag("zone-America/Chicago").assertIsSelected()
        compose.onNodeWithTag("usePhoneZone").performClick()
        assertEquals(listOf("Europe/London"), picked)
        compose.onNodeWithTag("zoneSearch").performTextInput("new york")
        compose.onNodeWithTag("zone-America/New_York").assertIsDisplayed().performClick()
        compose.onNodeWithTag("zone-America/Chicago").assertDoesNotExist()
        compose.onNodeWithTag("usePhoneZone").assertDoesNotExist()
        assertEquals(listOf("Europe/London", "America/New_York"), picked)
    }

    @Test
    fun theZoneListIsTheRegionZonesAndUtc() {
        val zones = regionTimeZones(setOf("America/Chicago", "Asia/Tokyo", "SystemV/AST4", "EST5EDT", "Etc/GMT+1", "UTC", "Europe/London"))
        assertEquals(listOf("America/Chicago", "Asia/Tokyo", "Europe/London", "UTC"), zones)
        assertEquals(listOf("Asia/Tokyo"), matchingZones(zones, " tok "))
        assertEquals(listOf("America/Chicago"), matchingZones(zones, "america chi"))
        assertTrue(regionTimeZones().containsAll(listOf("America/Chicago", "Australia/Lord_Howe", "UTC")))
    }

    @Test
    fun quickCaptureChoosesWhereCapturesGoAndNamesTheNotebook() {
        var destination by mutableStateOf("daily")
        var notebooks = 0
        compose.setContent {
            PenmossTheme { QuickCaptureScreen(destination, enabled = true, onChoose = { destination = it }, onBack = {}, notebook = "Personal", onNotebook = { notebooks++ }) }
        }
        compose.onNodeWithText("Saves To").assertIsDisplayed()
        compose.onNodeWithTag("capture-daily").assertIsSelected()
        compose.onNodeWithTag("capture-inbox").performClick()
        assertEquals("inbox", destination)
        compose.onNodeWithTag("capture-inbox").assertIsSelected()
        compose.onNodeWithText("Your primary notebook · change it on All Notebooks").assertIsDisplayed()
        compose.onNodeWithTag("captureNotebook").performClick()
        assertEquals(1, notebooks)
    }

    @Test
    fun quickCaptureLinksSetWhereTheBoxesStart() {
        var pageText by mutableStateOf(true)
        var screenshot by mutableStateOf(false)
        compose.setContent {
            PenmossTheme {
                QuickCaptureScreen(
                    "daily",
                    enabled = true,
                    onChoose = {},
                    onBack = {},
                    notebook = "Personal",
                    pageText = pageText,
                    screenshot = screenshot,
                    onPageText = { pageText = it },
                    onScreenshot = { screenshot = it },
                )
            }
        }
        compose.onNodeWithText("Links").performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("capturePageTextSetting").performScrollTo().assertIsOn().performClick()
        assertEquals(false, pageText)
        compose.onNodeWithTag("captureScreenshotSetting").performScrollTo().assertIsOff().performClick()
        assertEquals(true, screenshot)
        compose.onNodeWithTag("captureScreenshotSetting").assertIsOn()
    }

    @Test
    fun aTemplateOverTheLimitIsCountedAndNeverSaved() {
        val saved = mutableListOf<Pair<String, String?>>()
        compose.setContent {
            PenmossTheme {
                DailyNotesScreen(
                    timeZone = "America/Chicago",
                    today = java.time.LocalDate.of(2026, 10, 24),
                    templates = listOf(TemplateField(SettingKeys.DAILY_TEMPLATE, "Daily Template", "## Plan\n", custom = false)),
                    enabled = true,
                    onTimeZone = {},
                    onSave = { key, value -> saved += key to value },
                    onBack = {},
                )
            }
        }
        val field = compose.onNodeWithTag("template-${SettingKeys.DAILY_TEMPLATE}")
        compose.onNodeWithTag("count-${SettingKeys.DAILY_TEMPLATE}", useUnmergedTree = true).assertTextEquals("8 / 10,000")
        // One character over the limit (A410): said, and nothing is saved.
        field.performTextReplacement("x".repeat(SettingLimits.TEMPLATE_MAX_CHARS + 1))
        compose.onNodeWithTag("count-${SettingKeys.DAILY_TEMPLATE}", useUnmergedTree = true)
            .assertTextEquals("Too long: at most 10,000 characters (10,001 now)")
        compose.mainClock.advanceTimeBy(TEMPLATE_SAVE_MS * 2)
        assertTrue(saved.isEmpty())
        // At the limit it saves.
        field.performTextReplacement("x".repeat(SettingLimits.TEMPLATE_MAX_CHARS))
        compose.waitUntil(3_000) { saved.isNotEmpty() }
        assertEquals(listOf(SettingKeys.DAILY_TEMPLATE to "x".repeat(SettingLimits.TEMPLATE_MAX_CHARS)), saved)
    }

    @Test
    fun aRefusedChangeIsSaidOnTheHomeUntilDismissed() {
        var refusal by mutableStateOf<String?>(
            refusalText(NoteStore.SettingsRefusal(listOf(SettingKeys.DAILY_TEMPLATE), "The request body is too large")),
        )
        compose.setContent {
            PenmossTheme {
                SettingsHome(
                    settingsGroups(Settings(), "Penmoss"),
                    onOpen = {},
                    onBack = {},
                    refusal = refusal,
                    onDismissRefusal = { refusal = null },
                )
            }
        }
        compose.onNodeWithText("Penmoss didn’t take your change to Daily Template, so it was undone: The request body is too large.")
            .assertIsDisplayed()
        compose.onNodeWithTag("dismissRefused").performClick()
        compose.onNodeWithTag("settingsRefused").assertDoesNotExist()
    }

    @Test
    fun rowsThatOpenAScreenAreButtonsNotUnselectedChoices() {
        compose.setContent {
            PenmossTheme {
                Column {
                    SettingsHome(settingsGroups(Settings(), "Penmoss"), onOpen = {}, onBack = {})
                }
            }
        }
        compose.onNodeWithTag("section-appearance")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Selected))
    }

    @Test
    fun useThisPhonesZoneIsAButtonOutsideTheListOfZones() {
        compose.setContent {
            PenmossTheme {
                TimeZonePicker(current = "America/Chicago", phoneZone = "Europe/London", zones = listOf("America/Chicago", "Europe/London"), onPick = {}, onBack = {})
            }
        }
        compose.onNodeWithTag("usePhoneZone")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Selected))
        // Only the zones are the radio group's choices.
        compose.onNodeWithTag("zones").onChildren().filter(SemanticsMatcher.keyIsDefined(SemanticsProperties.Selected)).assertCountEquals(2)
        compose.onNodeWithTag("zones").onChildren().filter(hasTestTag("usePhoneZone")).assertCountEquals(0)
    }
}
