package app.penmoss.engine.git

import app.penmoss.engine.api.AgentSession
import app.penmoss.engine.api.AgentSessionList
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.BatchEntry
import app.penmoss.engine.api.BatchFiled
import app.penmoss.engine.api.FiledNote
import app.penmoss.engine.api.FolderPatch
import app.penmoss.engine.api.InFolder
import app.penmoss.engine.api.RestoredNote
import app.penmoss.engine.api.SettingsChange
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * What a git notebook's API sends the engine page and reads back (A1753): each `NotebookApi` method
 * is one `notebook` call naming its operation, with its arguments as JSON; a refusal is an
 * [ApiException] with the page's status and code; a page that can't answer is an [IOException].
 * The page here is scripted; `GitCrossEngineTest` runs the real one.
 */
class GitNotebookApiTest {
    @get:Rule
    val temp = TemporaryFolder()

    init {
        GitTestRepos.ready()
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @After
    fun stop() = scope.cancel()

    /** One call the page took: its operation, its arguments and any bytes. */
    private class Taken(val op: String, val args: JsonObject, val bytes: ByteArray?)

    /** The page's side: answers each `notebook` call with the next scripted answer, in order. */
    private class ScriptedPage : FramePort {
        private lateinit var app: (ByteArray) -> Unit
        val taken = LinkedBlockingQueue<Taken>()
        private val answers = LinkedBlockingQueue<Pair<JsonObject, ByteArray?>>()

        fun answer(value: String) = answers.add(JsonObject(mapOf("ok" to JsonPrimitive(true), "value" to Json.parseToJsonElement(value))) to null)

        fun bytes(bytes: ByteArray) = answers.add(JsonObject(mapOf("ok" to JsonPrimitive(true), "value" to JsonNull)) to bytes)

        fun refuse(refusal: String) = answers.add(Json.parseToJsonElement(refusal).jsonObject to null)

        fun take(): Taken = taken.poll(10, TimeUnit.SECONDS)!!

        override fun send(frame: ByteArray) {
            val call = GitFrame.decode(frame)
            val header = call.header
            if (header["k"]!!.jsonPrimitive.content != "call") return
            val a = header["a"]!!.jsonObject
            taken += Taken(a["op"]!!.jsonPrimitive.content, a["args"]!!.jsonObject, call.bytes(a["bytes"]))
            val (value, bytes) = answers.poll(10, TimeUnit.SECONDS)!!
            val builder = FrameBuilder()
            val v = if (bytes == null) value else JsonObject(value + ("bytes" to builder.blob(bytes)))
            val reply = builder.encode(JsonObject(mapOf("k" to JsonPrimitive("ok"), "id" to header["id"]!!, "v" to v)))
            thread(isDaemon = true) { app(reply) }
        }

        override fun listen(listener: (ByteArray) -> Unit) {
            app = listener
        }
    }

    private val seal = object : SecretSeal {
        override fun seal(plain: String) = plain

        override fun unseal(sealed: String) = sealed
    }

    private val guard = object : GitGuard {
        override suspend fun commitPurges(localId: String, root: String, head: String?, changes: Map<String, ByteArray?>) =
            CommitPurges(emptyList(), emptyList(), emptyList(), emptyList(), emptyList())

        override suspend fun purgedAt(localId: String, root: String, head: String?) = emptySet<String>()

        override suspend fun titles(localId: String, root: String, head: String?, ids: List<String>) = ids.associateWith { "Plan" }
    }

    private fun api(page: ScriptedPage): GitNotebookApi {
        val notebooks = GitNotebooks(temp.newFolder(), seal, OwnerConfirm { OwnerAnswer.Confirmed }, guard, identity = { GitIdentity("Ryan", "ryan@example.invalid") })
        val asks = OwnerAsks()
        val engine = GitEngine("01JBL0000000000000000000L1", page, notebooks, scope, asks)
        return GitNotebookApi(asks) { engine }
    }

    @Test
    fun noFolderOrMoveCallNamesANotebook() = runBlocking {
        val page = ScriptedPage()
        val api = api(page)
        page.answer("""{"id":"p","name":"Projects"}""")
        api.createFolder("p", "Projects", null)
        val made = page.take()
        assertEquals("createFolder", made.op)
        assertEquals(JsonNull, made.args["parentId"])
        assertFalse("notebook" in made.args)

        page.answer("""{"id":"f","name":"Plans","parentId":"w"}""")
        api.patchFolder("f", FolderPatch(parentId = "w", changeParent = true))
        val patched = page.take()
        assertEquals("f", patched.args["id"]!!.jsonPrimitive.content)
        assertEquals("w", patched.args["parentId"]!!.jsonPrimitive.content)
        assertFalse("fromNotebook" in patched.args)

        page.answer("""{"id":"n","folderId":"w"}""")
        api.moveNote("n", "w", InFolder(null))
        val moved = page.take()
        assertEquals("moveNote", moved.op)
        assertEquals(JsonNull, moved.args["fromFolderId"])
        assertFalse("fromNotebook" in moved.args)
    }

    @Test
    fun aMoveAnswersTheFolderTheNotebookFiledTheNoteIn() = runBlocking {
        val page = ScriptedPage()
        val api = api(page)
        page.answer("""{"id":"n","folderId":"plans"}""")
        assertEquals(FiledNote("plans"), api.moveNote("n", "gone"))
        page.answer("""{"id":"n","folderId":null}""")
        assertEquals(FiledNote(null), api.moveNote("n", null))
    }

    @Test
    fun aRestoreSendsNoFolderAndAFolderRestoreSaysWhereItCameBack() = runBlocking {
        val page = ScriptedPage()
        val api = api(page)
        page.answer("""{"folderId":"p","restored":true,"seq":6}""")
        assertEquals(RestoredNote("p", true, 6), api.restoreNote("n"))
        assertEquals(JsonObject(mapOf("id" to JsonPrimitive("n"))), page.take().args)
        page.answer("""{"id":"f","restored":true,"parentGone":true,"parentId":null}""")
        assertNull(api.restoreFolder("f").parentId)
    }

    /** A766 fix c: a note's first upload names the folder to file it in. */
    @Test
    fun aFirstUploadNamesItsFolder() = runBlocking {
        val page = ScriptedPage()
        val api = api(page)
        page.answer("""{"notes":[{"id":"m","epoch":"e1","update":"","stateVector":"SV1","applied":1,"filed":{"folderId":null}}]}""")
        val reply = api.batch(
            listOf(
                BatchEntry("m", update = listOf("AAA="), folderId = JsonNull),
                BatchEntry("n", update = listOf("AAA="), folderId = JsonPrimitive("plans")),
                BatchEntry("o", update = listOf("AAA=")),
            ),
        )
        assertEquals(BatchFiled(null), reply.notes.single().filed)
        val notes = page.take().args["notes"]!!.jsonArray.map { it.jsonObject }
        assertEquals(JsonNull, notes[0]["folderId"])
        assertEquals("plans", notes[1]["folderId"]!!.jsonPrimitive.content)
        assertFalse("folderId" in notes[2])
    }

    @Test
    fun listsTheSessionsTheNotebookHolds() = runBlocking {
        val page = ScriptedPage()
        val api = api(page)
        page.answer(
            """{"now":100,"synced":true,"sessions":[{"key":"0123456789abcdef01234567","writer":"01JD2Z7Q8R4T6Y8W0E2R4T6YW1","label":"Claude Code · garden","name":"mac:/src/garden","host":"mac","startedAt":1,"lastSeen":90,"active":true,"offered":true}]}""",
        )
        val listed = api.agentSessions()
        assertEquals("agentSessions", page.take().op)
        assertTrue(listed.synced)
        assertEquals(AgentSession("0123456789abcdef01234567", "01JD2Z7Q8R4T6Y8W0E2R4T6YW1", "Claude Code · garden", "mac:/src/garden", "mac", 1, 90, active = true, offered = true), listed.sessions.single())
        page.answer("""{"now":1,"synced":false,"sessions":[]}""")
        assertEquals(AgentSessionList(now = 1), api.agentSessions())
    }

    @Test
    fun aRefusalIsTheNotebooksApiExceptionWithItsKeysAndSettings() = runBlocking {
        val page = ScriptedPage()
        val api = api(page)
        page.refuse("""{"ok":false,"code":"note_not_found","message":"No such note"}""")
        val gone = runCatching { api.trashNote("n", 3) }.exceptionOrNull() as ApiException
        assertTrue(gone.noSuchNote)
        page.refuse("""{"ok":false,"code":"setting_changed","message":"Changed meanwhile","keys":["theme"],"settings":{"theme":"dark"}}""")
        val refused = runCatching { api.putSettings(SettingsChange(JsonObject(emptyMap()), JsonObject(emptyMap()))) }.exceptionOrNull() as ApiException
        assertEquals("setting_changed", refused.code)
        assertEquals(listOf("theme"), refused.keys)
        assertEquals("dark", refused.settings!!["theme"]!!.jsonPrimitive.content)
        page.refuse("""{"ok":false,"code":"starting","message":"The notebook is opening"}""")
        assertEquals("starting", (runCatching { api.agentSessions() }.exceptionOrNull() as ApiException).code)
    }

    @Test
    fun anAttachmentGoesAndComesBackAsBytes() = runBlocking {
        val page = ScriptedPage()
        val api = api(page)
        val file = temp.newFile("a.png").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        page.answer("""{"sha256":"x","path":"attachments/x.png"}""")
        api.putAttachment("a".repeat(64), file, "n", "png")
        val put = page.take()
        assertEquals("putAttachment", put.op)
        assertEquals("png", put.args["ext"]!!.jsonPrimitive.content)
        assertArrayEquals(byteArrayOf(1, 2, 3), put.bytes)
        page.answer("""{"size":3}""")
        assertEquals(3L, api.attachmentSize("a".repeat(64)))
        page.answer("""{"size":null}""")
        assertNull(api.attachmentSize("a".repeat(64)))
        page.bytes(byteArrayOf(4, 5))
        assertArrayEquals(byteArrayOf(4, 5), api.attachment("a".repeat(64)))
    }

    @Test
    fun aPluginArchiveCrossesOnceAsBytesAndInstallNamesItsPreview() = runBlocking {
        val page = ScriptedPage()
        val api = api(page)
        val zip = byteArrayOf(80, 75, 3, 4)
        val origin = """{"repo":"jo/timeline","release":"v1","branch":null,"commit":null}"""
        page.answer("""{"id":"com.example.timeline","name":"Timeline","author":"","description":"","version":"v1","repo":"jo/timeline","adds":"","staged":"s-1"}""")
        val preview = api.pluginPreview(zip, "zip", origin, "{}")
        assertEquals("s-1", preview.staged)
        val previewed = page.take()
        assertEquals("pluginPreview", previewed.op)
        assertArrayEquals(zip, previewed.bytes)
        assertNull(previewed.args["archive"])
        // Install names the kept preview, with no archive.
        page.answer("""{"id":"com.example.timeline","folder":"timeline"}""")
        assertEquals("timeline", api.installPlugin(zip, "zip", origin, "{}", preview.staged).folder)
        val installed = page.take()
        assertEquals("s-1", installed.args["staged"]!!.jsonPrimitive.content)
        assertNull(installed.bytes)
        // A page that lost the preview (it reloaded) gets the archive again.
        page.refuse("""{"ok":false,"code":"plugin_preview_gone","message":"This preview is no longer here"}""")
        page.answer("""{"id":"com.example.timeline","folder":"timeline"}""")
        assertEquals("timeline", api.installPlugin(zip, "zip", origin, "{}", "s-1").folder)
        assertEquals("s-1", page.take().args["staged"]!!.jsonPrimitive.content)
        val again = page.take()
        assertArrayEquals(zip, again.bytes)
        assertEquals("zip", again.args["kind"]!!.jsonPrimitive.content)
        // Any other refusal is the notebook's.
        page.refuse("""{"ok":false,"code":"plugin_clash","message":"Another repository's"}""")
        assertEquals("plugin_clash", (runCatching { api.installPlugin(zip, "zip", origin, "{}", "s-2") }.exceptionOrNull() as ApiException).code)
    }

    @Test
    fun aPageThatCantAnswerIsAnIOException() = runBlocking {
        val api = GitNotebookApi(OwnerAsks()) { throw GitRefusal("not_open", "No page") }
        val error = runCatching { api.tags() }.exceptionOrNull()
        assertTrue(error.toString(), error is IOException)
    }

    /** Two-way drift guard (A1984): GitNotebookApi uses every NotebookOps constant and zero raw op strings. */
    @Test
    fun gitNotebookApiUsesEveryGeneratedOpConstantWithoutRawStrings() {
        val root = java.io.File("src/main/kotlin/app/penmoss/engine/git/GitNotebookApi.kt")
        val source = root.readText()
        val rawStrings = Regex("""\b(?:read|call)\("[^"]+"""").findAll(source).map { it.value }.toList()
        assertEquals("GitNotebookApi must use NotebookOps.* instead of raw op strings", emptyList<String>(), rawStrings)
        val referenced = Regex("""NotebookOps\.([A-Z0-9_]+)""").findAll(source).map { it.groupValues[1] }.toSet()
        val fields = app.penmoss.engine.api.NotebookOps::class.java.declaredFields
            .filter { it.type == String::class.java }
            .map { it.name }
            .toSet()
        assertEquals("Every generated NotebookOps constant must be called by GitNotebookApi", fields, referenced)
        assertEquals(fields.size, app.penmoss.engine.api.NotebookOps.ALL.size)
    }
}
