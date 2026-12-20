package app.penmoss.ui.bases

import app.penmoss.engine.api.PluginLayoutSummary
import app.penmoss.engine.api.PluginSummary
import org.junit.Assert.assertEquals
import org.junit.Test

/** Which plugin draws a base layout on the phone (PEN-376): one that's on wins a type. */
class PluginLayoutsTest {
    private fun plugin(id: String, status: String, vararg types: String) = PluginSummary(
        id = id,
        name = id,
        version = "1",
        author = "",
        description = "",
        shipped = false,
        status = status,
        adds = "",
        layouts = types.map { PluginLayoutSummary(it, it.replaceFirstChar(Char::uppercase)) },
    )

    @Test
    fun anOnPluginWinsATypeOverAnOffOne() {
        val layouts = pluginLayouts(listOf(plugin("a", "off", "map", "timeline"), plugin("b", "on", "map")))
        assertEquals("b", layouts.getValue("map").plugin.id)
        assertEquals(true, layouts.getValue("map").on)
        assertEquals("a", layouts.getValue("timeline").plugin.id)
        assertEquals(false, layouts.getValue("timeline").on)
    }
}
