package app.penmoss.ui.graph

import app.penmoss.engine.api.GraphExtrasReply
import app.penmoss.engine.bridge.GraphAttachment
import app.penmoss.engine.bridge.GraphColour
import app.penmoss.engine.bridge.GraphNote
import app.penmoss.engine.bridge.ToGraph
import org.junit.Assert.assertEquals
import app.penmoss.git.SettingsCopy
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The graph's filters and colour groups on the phone (PEN-379). */
class GraphFiltersTest {
    @Test
    fun keepsWhatTheWebKeepsAndToleratesTheRest() {
        val filters = GraphFilters("tag:garden", unresolved = true, colourGroups = listOf(GraphColourGroup("path:Work", 2)))
        assertEquals(filters, GraphFilters.of(filters.toJson()))
        assertEquals(GraphFilters(), GraphFilters.of("not json"))
        // The web's own settings, with fields the phone has no control for: those are left.
        val web = """{"query":"x","folder":null,"tag":"t","orphans":false,"colourGroups":[{"query":"a","colour":9},{"colour":"red"}]}"""
        assertEquals(GraphFilters("x", colourGroups = listOf(GraphColourGroup("a", 1))), GraphFilters.of(web))
    }

    @Test
    fun theNotebookKeepsThemForEveryDevice() {
        // Ryan's "sync per notebook" (PEN-379): `graph.view`, the notebook's own, never copied.
        assertTrue(SettingsCopy.isOwn("graph.view"))
        assertTrue(SettingsCopy.notCopied("graph.view"))
        val filters = GraphFilters("path:Garden", attachments = true, colourGroups = listOf(GraphColourGroup("tag:veg", 0)))
        val stored = filters.toSetting(null)!!.jsonPrimitive.content
        assertEquals(filters, GraphFilters.of(JsonObject(mapOf("graph.view" to JsonPrimitive(stored)))))
        assertEquals(GraphFilters(), GraphFilters.of(JsonObject(emptyMap())))
        // The default keeps nothing.
        assertNull(GraphFilters().toSetting(null))
        // The web's fields this phone has no control for stay as they were.
        val web = """{"query":"x","folder":"f1","tag":"t","orphans":false,"tagNodes":true,"colourGroups":[]}"""
        val merged = GraphFilters("y").toSetting(web)!!.jsonPrimitive.content
        for (part in listOf("\"folder\":\"f1\"", "\"tag\":\"t\"", "\"orphans\":false", "\"tagNodes\":true", "\"query\":\"y\"")) {
            assertTrue(part, part in merged)
        }
        // Cleared here, the web's folder still keeps the view.
        assertFalse(GraphFilters().toSetting(web) == null)
    }

    @Test
    fun keepsTheDisplayAndForcesSlidersWithinTheirRanges() {
        // Ryan's "add the sliders" (S2): kept with the filters, each held to its range.
        val tuned = GraphFilters().tuned("repelForce", 2.5).tuned("nodeSize", 9.0).tuned("nowhere", 2.0)
        assertEquals(2.5, tuned.tuning["repelForce"]!!, 0.0)
        assertEquals(2.0, tuned.tuning["nodeSize"]!!, 0.0)
        assertFalse("nowhere" in tuned.tuning)
        // Held to its step, as the web's range input: 0.1 for Repel Force.
        assertEquals(1.3, GraphFilters().tuned("repelForce", 1.2999999).tuning["repelForce"]!!, 0.0)
        assertEquals(0.3, GraphFilters().tuned("repelForce", 0.27).tuning["repelForce"]!!, 0.0)
        assertEquals(tuned, GraphFilters.of(tuned.toJson()))
        assertEquals(tuned.tuning, GraphFilters.view(tuned, null).tuning)
        // Moved, it is kept; back at 1, nothing is.
        assertFalse(tuned.toSetting(null) == null)
        assertNull(tuned.copy(tuning = GraphFilters.DEFAULT_TUNING).toSetting(null))
        // The web's, with a value out of range and one unreadable.
        val web = """{"tuning":{"linkThickness":0.5,"centreForce":40,"textFade":"lots"}}"""
        val read = GraphFilters.of(web).tuning
        assertEquals(0.5, read["linkThickness"]!!, 0.0)
        assertEquals(3.0, read["centreForce"]!!, 0.0)
        assertEquals(1.0, read["textFade"]!!, 0.0)
    }

    @Test
    fun newGroupsTakeTheFirstFreeColourAndMove() {
        val two = GraphFilters().withNewGroup().withNewGroup()
        assertEquals(listOf(0, 1), two.colourGroups.map { it.colour })
        val swapped = two.changed(0) { it.copy(query = "first") }.moved(0, 1)
        assertEquals(listOf("", "first"), swapped.colourGroups.map { it.query })
        assertEquals(swapped, swapped.moved(1, 1))
        assertEquals(listOf(1), swapped.removed(1).colourGroups.map { it.colour })
        var full = GraphFilters()
        repeat(20) { full = full.withNewGroup() }
        assertEquals(16, full.colourGroups.size)
    }

    @Test
    fun sendsEachSearchesNotesInOrder() {
        val filters = GraphFilters("a", colourGroups = listOf(GraphColourGroup("b", 3), GraphColourGroup(" ", 4)))
        assertEquals(listOf("a", "b", " "), filters.queries)
        val view = GraphFilters.view(filters, listOf(listOf("n1", "n2"), listOf("n2"), listOf("n9")))
        assertEquals(listOf("n1", "n2"), view.ids)
        // An empty search finds nothing, as on the web.
        assertEquals(listOf(GraphColour(3, listOf("n2")), GraphColour(4, emptyList())), view.colourGroups)
        // No Filter: every note; not answered yet: none.
        assertNull(GraphFilters.view(GraphFilters(), null).ids)
        assertEquals(emptyList<String>(), GraphFilters.view(GraphFilters("a"), null).ids)
    }

    @Test
    fun addsUnresolvedLinksAndAttachmentsOnlyWhenShown() {
        val graph = ToGraph.Graph(listOf(GraphNote("n1", "A", null, emptyList()), GraphNote("n2", "B", null, emptyList())), emptyList())
        val extras = GraphExtrasReply(
            listOf(
                GraphExtrasReply.Note(
                    "n1",
                    listOf("Nowhere"),
                    listOf(GraphExtrasReply.Attachment("attachments/a.png", "A"), GraphExtrasReply.Attachment("../x", "bad")),
                ),
            ),
        )
        assertEquals(graph, GraphFilters.withExtras(graph, GraphFilters(), extras))
        val both = GraphFilters.withExtras(graph, GraphFilters(unresolved = true, attachments = true), extras)
        assertEquals(listOf("Nowhere"), both.notes[0].unresolved)
        assertEquals(listOf(GraphAttachment("attachments/a.png", "A")), both.notes[0].attachments)
        assertEquals(graph.notes[1], both.notes[1])
        val onlyLinks = GraphFilters.withExtras(graph, GraphFilters(unresolved = true), extras)
        assertEquals(emptyList<GraphAttachment>(), onlyLinks.notes[0].attachments)
    }
}
