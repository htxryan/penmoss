package app.penmoss.ui.common

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Icons on notes, folders and tags (PEN-371): the notebook's `icon.<target>.<id>` settings, read
 * as the web reads them, shown on a list's rows only while a plugin that adds them is on.
 */
@RunWith(AndroidJUnit4::class)
class ItemIconsTest {
    @get:Rule
    val compose = createComposeRule()

    private val values = JsonObject(
        mapOf(
            "icon.note.n1" to JsonPrimitive("lucide:rocket"),
            "icon.folder.f1" to JsonPrimitive("📚"),
            "icon.note.bad" to JsonPrimitive("lucide:Not An Icon"),
        ),
    )

    @Test
    fun readsTheNotebooksIconsAsTheWebDoes() {
        val changed = mutableListOf<Pair<String, String?>>()
        val icons = ItemIcons(setOf("note", "folder", "tag"), values) { key, value -> changed += key to value }
        assertEquals("lucide:rocket", icons.of("note", "n1"))
        assertEquals("📚", icons.of("folder", "f1"))
        assertNull(icons.of("note", "bad"))
        assertNull(icons.of("tag", "garden"))
        icons.set("tag", "garden", "lucide:leaf")
        icons.set("note", "n1", null)
        assertEquals(listOf("icon.tag.garden" to "lucide:leaf", "icon.note.n1" to null), changed)
        assertTrue(ItemIcons.valid("👩‍💻"))
        assertFalse(ItemIcons.valid("two words"))
        assertFalse(ItemIcons.valid("x".repeat(65)))
        // A colour after a space, as core's iconValue writes it: a badge preset or #rrggbb.
        assertTrue(ItemIcons.valid("lucide:rocket red"))
        assertTrue(ItemIcons.valid("📚 #12ab9f"))
        assertFalse(ItemIcons.valid("lucide:rocket mauve"))
        assertEquals("lucide:rocket" to "red", ItemIcons.parts("lucide:rocket red"))
        assertEquals("lucide:rocket red", ItemIcons.valueOf("lucide:rocket", "Red"))
    }

    @Test
    fun hidesThemWhileNoPluginAddsThem() {
        val off = ItemIcons(emptySet(), values) { _, _ -> }
        assertNull(off.of("note", "n1"))
    }

    @Test
    fun aRowShowsItsIconInPlaceOfItsOwn() {
        val icons = ItemIcons(setOf("note", "folder"), values) { _, _ -> }
        compose.setContent {
            PenmossTheme {
                CompositionLocalProvider(LocalItemIcons provides icons) {
                    androidx.compose.foundation.layout.Column {
                        NoteRowView(NoteItem(id = "n1", title = "Launch", excerpt = "", date = ""), onOpen = {})
                        NoteRowView(NoteItem(id = "n2", title = "Plain", excerpt = "", date = ""), onOpen = {})
                        FolderRowView(FolderItem(id = "f1", name = "Reading"), onOpen = {})
                    }
                }
            }
        }
        assertEquals(2, compose.onAllNodesWithTag("item-icon", useUnmergedTree = true).fetchSemanticsNodes().size)
    }
}
