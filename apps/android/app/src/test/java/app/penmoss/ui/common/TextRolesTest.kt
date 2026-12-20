package app.penmoss.ui.common

import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The text roles (A1561) keep the web's order on Material's scale, in any interface font. Plain
 * JVM: no screen. (Source scans for literal `.sp` and raw `MaterialTheme.typography` live in
 * `task lint:conventions`.)
 */
class TextRolesTest {
    private val roles = TextRoles(penmossTypography(null))

    private fun size(style: androidx.compose.ui.text.TextStyle) = style.fontSize.value

    private fun weight(style: androidx.compose.ui.text.TextStyle) = (style.fontWeight ?: FontWeight.Normal).weight

    @Test
    fun `each role is no larger than the role it sits under`() {
        assertTrue(size(roles.pageTitle) > size(roles.sectionHead))
        assertTrue(size(roles.sectionHead) > size(roles.groupHead))
        // A group's title is at least its rows' size, and heavier: titleSmall was smaller.
        assertTrue(size(roles.groupHead) >= size(roles.rowLabel))
        assertTrue(weight(roles.groupHead) > weight(roles.rowLabel))
        assertTrue(size(roles.rowLabel) > size(roles.help))
        assertTrue(size(roles.help) <= size(roles.body))
        assertTrue(size(roles.help) >= size(roles.meta))
        assertTrue(size(roles.meta) >= size(roles.badge))
        // A list's heading is smaller than its rows, as the web's sidebar sections are.
        assertTrue(size(roles.listHead) < size(roles.rowLabel))
    }

    @Test
    fun `the roles are in the interface font`() {
        val serif = TextRoles(penmossTypography(FontFamily.Serif))
        val interfaceRoles = listOf(
            serif.pageTitle, serif.sectionHead, serif.groupHead, serif.listHead, serif.dialogTitle, serif.rowLabel, serif.body,
            serif.help, serif.meta, serif.badge, serif.item, serif.field, serif.glyph, serif.display,
        )
        for (style in interfaceRoles) assertEquals(FontFamily.Serif, style.fontFamily)
        // Code is the one role in the monospace font, whatever the interface's.
        assertEquals(FontFamily.Monospace, serif.code.fontFamily)
    }
}
