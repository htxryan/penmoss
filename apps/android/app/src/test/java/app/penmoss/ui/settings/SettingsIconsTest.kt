package app.penmoss.ui.settings

import app.penmoss.engine.settings.Settings
import org.junit.Assert.assertEquals
import org.junit.Test

/** Every page of core's registry (`SettingsCore`) has an icon the phone draws (A902). */
class SettingsIconsTest {
    @Test
    fun drawsEveryPagesIcon() {
        assertEquals(emptyList<String>(), SettingsCore.PAGES.filter { SettingsIcons.of(it.icon) == null }.map { it.id })
    }

    @Test
    fun listsTheGroupsWithTheirPagesInTheRegistrysOrder() {
        val groups = settingsGroups(Settings(), "Penmoss", privacy = "Off")
        assertEquals(listOf("Look and Feel", "Writing", "Notebooks", "Agents", "This Phone"), groups.map { it.title })
        assertEquals(SettingsCore.PAGES.map { it.id }, groups.flatMap { group -> group.sections.map { it.id } })
    }
}
