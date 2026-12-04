package app.penmoss.data

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Each note's property values on the phone (B5): kept in order from the `/sync/changes` row that
 * landed, never over the phone's own unsent edits, and gone with the note when it is purged.
 */
@RunWith(AndroidJUnit4::class)
class PropertyStoreTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore
    private var clock = 0L

    @Before
    fun open() {
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { 5_000 })
    }

    @After
    fun close() = db.close()

    private suspend fun note(id: String, properties: JsonObject, purged: Boolean = false) {
        clock++
        store.saveChanges(
            ChangesPage(clock, notes = listOf(ChangedNote(id, clock, id, "", clock, purged = purged, properties = properties))),
        )
    }

    private val reading = JsonObject(
        linkedMapOf(
            "status" to JsonPrimitive("Reading"),
            "rating" to JsonPrimitive(4),
            "genres" to JsonArray(listOf(JsonPrimitive("Sci-fi"), JsonPrimitive("Classic"))),
            "finished" to JsonNull,
        ),
    )

    @Test
    fun keepsEachValueInTheNotesOrderAndReplacesThemWithTheNextRow() = runTest {
        note("dune", reading)
        val held = store.index.propertiesOf("dune")
        assertEquals(reading, held)
        assertEquals(listOf("status", "rating", "genres", "finished"), held.keys.toList())

        note("dune", JsonObject(linkedMapOf("rating" to JsonPrimitive(5))))
        assertEquals(JsonObject(mapOf("rating" to JsonPrimitive(5))), store.index.propertiesOf("dune"))

        note("dune", JsonObject(emptyMap()))
        assertEquals(JsonObject(emptyMap()), store.index.propertiesOf("dune"))
    }

    @Test
    fun keepsWhatItHasWhileThePhoneHasEditsTheServerLacks() = runTest {
        note("dune", reading)
        db.updates().insert(UpdateEntity(noteId = "dune", state = UpdateEntity.PENDING, update = "EDIT", epoch = null))
        note("dune", JsonObject(emptyMap()))
        assertEquals(reading, store.index.propertiesOf("dune"))
    }

    @Test
    fun aNoteDeletedForGoodTakesItsValuesWithIt() = runTest {
        note("dune", reading)
        note("dune", JsonObject(emptyMap()), purged = true)
        assertEquals(emptyList<NotePropertyEntity>(), db.search().propertiesOf("dune"))
    }
}
