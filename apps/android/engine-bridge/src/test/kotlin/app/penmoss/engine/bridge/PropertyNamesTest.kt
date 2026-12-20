package app.penmoss.engine.bridge

import app.penmoss.engine.Contracts
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** A property's name on the phone (PEN-208 T3): every case of property-names-v1.json, as core says. */
class PropertyNamesTest {
    @Test
    fun judgesEveryNameAsCoreDoes() {
        val contract = Json.parseToJsonElement(Contracts.read("property-names-v1.json")).jsonObject
        val cases = contract.getValue("cases").jsonArray
        check(cases.size > 10)
        for (case in cases) {
            val name = case.jsonObject.getValue("name").jsonPrimitive.content
            val problem = case.jsonObject.getValue("problem").jsonPrimitive.let { if (it.isString) it.content else null }
            assertEquals("name: $name", problem, PropertyNames.problem(name))
        }
    }

    @Test
    fun refusesANameTheNoteHas() {
        assertEquals("This note already has a property called “status”.", PropertyNames.problem("status", listOf("status")))
        assertEquals(null, PropertyNames.problem("status", listOf("rating")))
    }
}
