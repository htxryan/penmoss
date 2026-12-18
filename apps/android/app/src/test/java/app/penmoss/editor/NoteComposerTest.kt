package app.penmoss.editor

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.FakeApi
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.TemplateContent
import app.penmoss.engine.api.TemplateEntry
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.ComposerFromEditor
import app.penmoss.engine.bridge.ComposerToEditor
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.LeaveBehind
import app.penmoss.engine.bridge.OutgoingLink
import app.penmoss.engine.bridge.OutgoingMention
import app.penmoss.engine.bridge.PageNote
import app.penmoss.engine.bridge.TemplateQuestion
import app.penmoss.engine.bridge.ToEditor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Templates and Note Composer on the phone (PEN-363, PEN-373): what the page asks becomes what
 * the note screen shows, and each answer goes back to the page as the bridge's message.
 */
@RunWith(AndroidJUnit4::class)
class NoteComposerTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + thread)
    private val sent = CopyOnWriteArrayList<ToEditor>()
    private val said = CopyOnWriteArrayList<String>()
    private val sync = NoteEditorControllerTest.FakeSync()

    private val api = object : FakeApi() {
        override suspend fun templateContent(templateId: String): TemplateContent =
            if (templateId == "t1") {
                TemplateContent("t1", "Meeting {{date}}", "## Notes\n", listOf("meeting"), JsonObject(mapOf("status" to JsonPrimitive("draft"))))
            } else {
                error("No such template")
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

    private fun composer() = NoteComposer("n1", store, sync, { api }, scope, { sent += BridgeProtocol.decodeToEditor(it)!! }, { said += it })

    private fun page(composer: NoteComposer, message: FromEditor) = composer.onPageMessage(BridgeProtocol.encode(message))

    private fun waitFor(condition: () -> Boolean) = runBlocking {
        withTimeout(5_000) { while (!condition()) delay(10) }
    }

    @Test
    fun aTemplateIsReadFromTheEngineAfterItsEditsAreSentThenPutInByThePage() {
        val composer = composer()
        composer.insertTemplate("t1", fresh = true)
        waitFor { sent.isNotEmpty() }
        assertEquals(listOf("t1"), sync.synced)
        val insert = sent.single() as ComposerToEditor.InsertTemplate
        assertEquals("Meeting {{date}}", insert.title)
        assertEquals(listOf("meeting"), insert.tags)
        assertEquals(true, insert.fresh)
        // One that can't be read is said, and nothing goes to the page.
        composer.insertTemplate("gone", fresh = false)
        waitFor { said.isNotEmpty() }
        assertEquals(NoteComposer.TEMPLATE_UNREADABLE, said.single())
        assertEquals(1, sent.size)
    }

    @Test
    fun aPluginsQuestionsAreAnsweredOrCancelledOnce() {
        val composer = composer()
        page(composer, ComposerFromEditor.TemplateQuestions("n1", 4, "Templater", listOf(TemplateQuestion("Who", "Who", ""))))
        assertEquals(4, composer.questions.value?.request)
        composer.answer(mapOf("Who" to "Ana"))
        assertNull(composer.questions.value)
        assertEquals(ComposerToEditor.TemplateAnswers("n1", 4, mapOf("Who" to "Ana")), sent.single())
        // Answered already: a second answer sends nothing.
        composer.answer(null)
        assertEquals(1, sent.size)
        // A page made again drops the question it asked.
        page(composer, ComposerFromEditor.TemplateQuestions("n1", 5, "Templater", listOf(TemplateQuestion("Who", "Who", ""))))
        composer.onPageMessage(BridgeProtocol.encode(FromEditor.Ready))
        assertNull(composer.questions.value)
    }

    @Test
    fun extractAsksThePageThenSendsTheDialogsChoiceAndStoresTheNewNote() {
        val composer = composer()
        composer.askExtract()
        assertEquals(ComposerToEditor.Extract("n1"), sent.single())
        // Nothing to take: said, no dialog.
        page(composer, ComposerFromEditor.ExtractAsk("n1", null, null))
        assertEquals(NoteComposer.NOTHING_TO_EXTRACT, said.single())
        assertNull(composer.extract.value)
        page(composer, ComposerFromEditor.ExtractAsk("n1", 7, "Holiday ideas"))
        assertEquals(ExtractAsk(7, "Holiday ideas"), composer.extract.value)
        composer.extractTo("  Holiday\nideas ", "f1", LeaveBehind.EMBED)
        assertNull(composer.extract.value)
        assertEquals(ComposerToEditor.ExtractTo("n1", 7, "Holiday ideas", "f1", LeaveBehind.EMBED), sent.last())
        page(composer, ComposerFromEditor.Extracted("n1", PageNote("n2", "Holiday ideas", "AAA="), "f1"))
        waitFor { sync.edited.contains("n2") }
        val stored = runBlocking { store.editor.note("n2") }
        assertEquals("Holiday ideas", stored?.title)
        assertEquals("f1", stored?.fileIn)
    }

    @Test
    fun outgoingLinksAreAskedForAndKeptAndTheirLinkAndCreateGoToThePage() {
        val composer = composer()
        composer.askOutgoing()
        page(
            composer,
            ComposerFromEditor.Outgoing("n1", listOf(OutgoingLink("n2", "Holiday ideas"), OutgoingLink(null, "Packing list")), listOf(OutgoingMention("n3", "Meeting", 2))),
        )
        assertEquals(2, composer.outgoing.value?.links?.size)
        assertEquals(OutgoingMention("n3", "Meeting", 2), composer.outgoing.value?.mentions?.single())
        composer.linkMention("n3")
        composer.createLinked("Packing list")
        assertEquals(
            listOf(ComposerToEditor.Outgoing("n1"), ComposerToEditor.LinkMention("n1", "n3"), ComposerToEditor.CreateLinked("n1", "Packing list")),
            sent.toList(),
        )
        // Another note's messages are not this one's.
        page(composer, ComposerFromEditor.Outgoing("n9", emptyList(), emptyList()))
        assertEquals(2, composer.outgoing.value?.links?.size)
    }

    @Test
    fun aFolderTemplateIsAskedWithTheCandidatesAndTheChoiceIsPutIn() {
        val composer = composer()
        composer.folderTemplate("Work/Meetings", emptyList())
        assertEquals(0, sent.size)
        composer.folderTemplate("Work/Meetings", listOf(TemplateEntry("t1", "Meeting", "Templates", JsonObject(mapOf("Template Folder" to JsonPrimitive("Work"))))))
        val asked = sent.single() as ComposerToEditor.FolderTemplate
        assertEquals("Work/Meetings", asked.folder)
        assertEquals(1, asked.templates.size)
        page(composer, ComposerFromEditor.TemplateWanted("n1", "t1"))
        waitFor { sent.size == 2 }
        assertEquals(true, (sent.last() as ComposerToEditor.InsertTemplate).fresh)
    }

    @Test
    fun thePickTemplateOfThePlusSheetOpensThePicker() = runBlocking {
        val composer = composer()
        val picked = async { withTimeout(5_000) { composer.picking.first() } }
        delay(50)
        page(composer, ComposerFromEditor.PickTemplate("n1"))
        picked.await()
    }
}
