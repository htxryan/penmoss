package app.penmoss.editor

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.FakeApi
import app.penmoss.data.NoteEntity
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.ToEditor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * The bases a note shows on the phone (PEN-375): the page asks, the engine page answers and the
 * answer goes back as it is, a failure as an `invalid` embed; a change to the notes says so.
 */
@RunWith(AndroidJUnit4::class)
class LinkedBasesTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + thread)
    private val sent = CopyOnWriteArrayList<ToEditor>()
    private val asked = CopyOnWriteArrayList<List<String?>>()

    private val api = object : FakeApi() {
        override suspend fun baseEmbed(
            target: String?,
            yaml: String?,
            view: String?,
            thisId: String,
            layouts: Map<String, List<JsonObject>>,
        ): JsonObject {
            asked += listOf(target, yaml, view, thisId)
            if (target == "Broken.base") error("The notebook isn’t open.")
            return JsonObject(mapOf("kind" to JsonPrimitive("missing"), "target" to JsonPrimitive(target ?: "")))
        }
    }

    @Before
    fun open() {
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db)
    }

    @After
    fun close() {
        runBlocking { scope.coroutineContext.job.cancelAndJoin() }
        thread.close()
        db.close()
    }

    private fun linked() = LinkedBases(store, { api }, scope, "n1", { sent += BridgeProtocol.decodeToEditor(it)!! })

    private fun ask(bases: LinkedBases, request: Long, target: String?, yaml: String? = null, view: String? = null) =
        bases.onPageMessage(BridgeProtocol.encode(FromEditor.BaseEmbed("n1", request, target, yaml, view)))

    private fun waitFor(count: Int) = runBlocking {
        withTimeout(5_000) { while (sent.size < count) delay(10) }
    }

    @Test
    fun answersEachEmbedWithTheEnginesAnswerAndAFailureAsInvalid() {
        val bases = linked()
        ask(bases, 1, "Books.base", view = "Table")
        waitFor(1)
        ask(bases, 2, "Broken.base")
        waitFor(2)
        assertEquals(listOf("Books.base", null, "Table", "n1"), asked.first())
        val first = sent.filterIsInstance<ToEditor.BaseEmbed>().first { it.request == 1L }
        assertEquals("missing", first.embed["kind"]!!.jsonPrimitive.content)
        val failed = sent.filterIsInstance<ToEditor.BaseEmbed>().first { it.request == 2L }
        assertEquals("invalid", failed.embed["kind"]!!.jsonPrimitive.content)
        assertEquals("The notebook isn’t open.", failed.embed["problems"]!!.jsonArray.single().jsonPrimitive.content)
    }

    @Test
    fun saysWhenTheNotesChangeOnlyOnceItShowsABaseAndNothingAfterItStops() {
        val bases = linked()
        ask(bases, 1, null, yaml = "views:\n  - type: table\n")
        waitFor(1)
        // The watch skips the notes as they were when it started; a change made before its first
        // read is that read, so the test changes the notes until the page is told (a busy machine).
        runBlocking {
            var next = 2
            withTimeout(15_000) {
                while (sent.none { it is ToEditor.BasesChanged }) {
                    db.notes().insertIgnore(NoteEntity("n${next++}"))
                    delay(500)
                }
            }
        }
        bases.stop()
        val before = sent.size
        runBlocking { db.notes().insertIgnore(NoteEntity("after")) }
        runBlocking { delay(800) }
        assertEquals(before, sent.size)
    }
}
