package app.penmoss.engine.settings

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The settings this phone keeps alone (A1626), core's list generated as `LocalSettingsCore.kt`:
 * the look and layout and the note's bars stay here; shortcuts, symbols, pins and the notebook's
 * own settings sync (A1741). Settings' device-only marks come from them (A1685).
 */
class LocalSettingsTest {
    @Test
    fun keepsTheLookAndLayoutAloneAndSyncsTheRest() {
        val local = listOf("theme.id", "theme.mode", "font.note", "sidebar.graph", "sidebar.hiddenSections", "quickAccess.showNotebook", "quickAccess.inDrawer", "note.fullWidth", "noteBar.delete")
        val synced = listOf("theme.custom.custom-ink", "quickAccess.notes", "keys.app.search", "symbols.list", "capture.destination", "timeZone")
        for (key in local) assertEquals(key, true, LocalSettings.isLocal(key))
        for (key in synced) assertEquals(key, false, LocalSettings.isLocal(key))
    }
}
