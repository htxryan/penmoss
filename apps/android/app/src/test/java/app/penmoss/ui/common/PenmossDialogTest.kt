package app.penmoss.ui.common

import app.penmoss.analytics.ControlScan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Every dialog with a title and answers is a [PenmossDialog] (PEN-230): no raw `AlertDialog` or
 * `BasicAlertDialog` outside the one that draws it, so each dialog's words, answers and
 * tracking stay alike.
 */
class PenmossDialogTest {
    private val sources = File("src/main/java")
    private val raw = Regex("(?<![\\w.])(?:[a-z][a-z0-9_]*\\.)*(AlertDialog|BasicAlertDialog)\\s*\\(")
    private val home = File(sources, "app/penmoss/ui/common/PenmossDialog.kt")

    @Test
    fun noRawAlertDialogOutsidePenmossDialog() {
        assertTrue("PenmossDialog.kt has moved", home.isFile)
        val found = sources.walkTopDown().filter { it.isFile && it.extension == "kt" && it != home }.sortedBy { it.path }.flatMap { file ->
            val text = file.readText()
            val source = ControlScan.Source(text)
            raw.findAll(text).filter { source.code(it.range.first) && !source.declared(it.range.first) }
                .map { "${file.relativeTo(sources).path}:${source.line(it.range.first)}: ${it.groupValues[1]}" }
        }.toList()
        assertEquals("Use PenmossDialog (ui/common/PenmossDialog.kt) instead:\n" + found.joinToString("\n"), emptyList<String>(), found)
    }
}
