package app.penmoss.ui.tags

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.AiNowAnswer
import app.penmoss.engine.api.TagsToDescribe
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** T10 of PEN-219: Tags' work lives in a ViewModel, and leaving the screen cancels it. */
@RunWith(AndroidJUnit4::class)
class TagsModelTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore

    @Before
    fun setUp() {
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { 5_000 })
    }

    @After
    fun tearDown() = db.close()

    private val renamer = object : TagRenamer {
        override suspend fun rename(from: String, to: String, noteIds: List<String>): List<String> = emptyList()
        override fun syncNow() = Unit
        override fun syncAfterRename() = Unit
    }

    /** A generation that answers only when cancelled, and says so. */
    private class Hanging : TagDescriber {
        override val ready = true
        val started = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Unit>()
        override suspend fun setDescription(tag: String, description: String): String? = description
        override suspend fun generate(tag: String): AiNowAnswer {
            started.complete(Unit)
            try {
                awaitCancellation()
            } catch (error: CancellationException) {
                cancelled.complete(Unit)
                throw error
            }
        }
        override suspend fun toDescribe() = TagsToDescribe(missing = 0, all = 0)
        override suspend fun generateAll(replace: Boolean) = 0
        override fun synced() = Unit
    }

    @Test
    fun aGenerationInFlightIsCancelledWhenTheScreenLeaves(): Unit = runBlocking {
        val describer = Hanging()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val model = TagsModel(store, renamer, describer, scope)
        model.generate("garden")
        withTimeout(5_000) { describer.started.await() }
        assertEquals(setOf("garden"), model.generating.value)
        // What the ViewModel's scope does when the screen's back stack entry goes.
        scope.cancel()
        withTimeout(5_000) { describer.cancelled.await() }
        // The model's finally runs just after the generation sees its cancellation.
        withTimeout(5_000) { model.generating.first { it.isEmpty() } }
    }

    @Test
    fun aSavedDescriptionIsSaidWithUndo() = runBlocking {
        val describer = Hanging()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val model = TagsModel(store, renamer, describer, scope)
        model.saveDescription("garden", "Beds and seeds.")
        val said = withTimeout(5_000) { model.said.first() }
        assertEquals("Saved the description of #garden.", said.text)
        assertTrue(said.undo != null)
        scope.cancel()
    }
}
