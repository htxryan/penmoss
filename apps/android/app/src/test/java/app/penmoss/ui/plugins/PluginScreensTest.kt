package app.penmoss.ui.plugins

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performScrollToNode
import app.penmoss.engine.Contracts
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.TestGraphs
import app.penmoss.data.DeviceDatabase
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.FakeNotebookApi
import app.penmoss.engine.api.PluginInstalled
import app.penmoss.engine.api.PluginOriginSummary
import app.penmoss.engine.api.PluginPreview
import app.penmoss.engine.api.PluginsSummary
import app.penmoss.stopMainScope
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.NoteRowView
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.common.PluginKinds
import app.penmoss.ui.settings.SettingsHost
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Plugins on the phone (PEN-296): Settings → Plugins, a plugin's item and the kind icon in
 * lists, drawn from what the engine page answers (`apps/android/contract/plugins-v1.json`, written
 * by the page's own test): Pages, which comes with Penmoss; Timeline, a notebook plugin allowed
 * less than it now asks, so paused; and a folder whose manifest can't load.
 */
@RunWith(AndroidJUnit4::class)
class PluginScreensTest {
    @get:Rule
    val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val contractFile = Contracts.file("plugins-v1.json")

    /** The page's answer, decoded as strictly as can be: a key Kotlin doesn't know fails here. */
    private val contract = Json { ignoreUnknownKeys = false }.decodeFromString(PluginsSummary.serializer(), contractFile.readText())
    private val asked = CopyOnWriteArrayList<String>()
    private val renamed = CopyOnWriteArrayList<Pair<String, String>>()
    private val removed = CopyOnWriteArrayList<String>()
    private val page = "01JPAGE0000000000000000000"

    /** Install from GitHub (PEN-296 T9): a public repository's releases, the latest last. */
    private val releases = CopyOnWriteArrayList(listOf("v0.1.0"))
    private val installs = CopyOnWriteArrayList<String>()
    private val github = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val base = url("/").toString().trimEnd('/')
                fun json(body: String) = MockResponse.Builder().code(200).addHeader("Content-Type", "application/json").body(body).build()
                return when (request.url.encodedPath) {
                    "/repos/jo/timeline" -> json("""{"full_name":"jo/timeline","default_branch":"main"}""")
                    "/repos/jo/timeline/releases/latest" ->
                        json("""{"tag_name":"${releases.last()}","assets":[{"name":"penmoss-plugin.zip","size":3,"url":"$base/repos/jo/timeline/releases/assets/1"}]}""")
                    "/repos/jo/timeline/releases/assets/1" -> MockResponse.Builder().code(302).addHeader("Location", "$base/download").build()
                    "/download" -> MockResponse.Builder().code(200).body("zip").build()
                    else -> MockResponse.Builder().code(404).body("{}").build()
                }
            }
        }
        start()
    }
    private fun installedOrigin() = installs.lastOrNull()?.let { Json.parseToJsonElement(it).jsonObject["release"]?.jsonPrimitive?.content }

    private val api = object : FakeNotebookApi() {
        /** The contract's answer, with each plugin as this phone's states say (the web's rules). */
        override suspend fun plugins(states: String): PluginsSummary {
            asked += states
            val state = Json.parseToJsonElement(states).jsonObject
            fun on(id: String) = state[id]?.jsonObject?.get("on")?.jsonPrimitive?.boolean
            return contract.copy(
                plugins = contract.plugins.filter { it.folder == null || it.folder !in removed }.map { plugin ->
                    when {
                        // Every plugin is off until turned on, Penmoss's own too.
                        plugin.shipped -> plugin.copy(status = if (on(plugin.id) == true) "on" else "off")
                        else -> {
                            val allowed = state[plugin.id]?.jsonObject?.get("network")?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty()
                            plugin.copy(
                                origin = installedOrigin()?.let { PluginOriginSummary("jo/timeline", release = it, version = it) },
                                status = when {
                                    on(plugin.id) != true -> "off"
                                    allowed.containsAll(plugin.network) -> "on"
                                    else -> "paused"
                                },
                            )
                        }
                    }
                },
                broken = contract.broken.filter { it.folder !in removed },
            )
        }

        override suspend fun renameItem(id: String, title: String) {
            renamed += id to title
        }

        override suspend fun removePlugin(folder: String) {
            removed += folder
        }

        override suspend fun pluginPreview(archive: ByteArray, kind: String, origin: String, states: String): PluginPreview {
            val release = Json.parseToJsonElement(origin).jsonObject["release"]!!.jsonPrimitive.content
            val update = installs.isNotEmpty()
            return PluginPreview(
                id = "com.example.timeline",
                name = "Timeline",
                author = "Example",
                description = "Timelines of dated notes.",
                version = release,
                repo = "jo/timeline",
                adds = "Timeline items",
                asks = listOf("Read Your Bases", "Reach api.example.com") + if (update) listOf("Read Your Notes") else emptyList(),
                more = if (update) listOf("Read Your Notes") else emptyList(),
                bytes = archive.size.toLong(),
                update = update,
                staged = "staged-$release",
            )
        }

        override suspend fun installPlugin(archive: ByteArray, kind: String, origin: String, states: String, staged: String?): PluginInstalled {
            assertEquals("zip", String(archive))
            // The install names the preview the engine page kept, so the archive crosses once.
            assertEquals("staged-" + Json.parseToJsonElement(origin).jsonObject["release"]!!.jsonPrimitive.content, staged)
            installs += origin
            return PluginInstalled("com.example.timeline", "timeline")
        }
    }

    /** Its plugin pages, stood in for (no WebView runs here): each item's channel, as the page sees it. */
    private val pages = mutableListOf<app.penmoss.editor.EditorWebView.Channel>()
    private val fromPage = mutableListOf<(String) -> Unit>()
    private val device = DeviceGraph(
        context,
        database = DeviceDatabase.inMemory(context),
        box = TestGraphs.box,
        githubApi = github.url("/").toString(),
        pluginPages = app.penmoss.editor.PluginPages { made, channel, _, onMessage, _, _, _ ->
            pages += channel
            fromPage += onMessage
            android.view.View(made)
        },
    )
    private val graph = NotebookGraph(context, device, PenmossDatabase.inMemory(context), "local-test", "01JBN00000000000000000TEST", "Work", api)

    // A notebook this phone had before plugins began off: Pages and Excalidraw on, the rest off.
    init {
        runBlocking { graph.store.settings.keepPluginStates(PluginsBeganOff.keepOnceOn("{}")) }
    }

    @After
    fun close() {
        github.close()
        stopMainScope(graph.device.scope)
        graph.database.close()
        graph.device.database.close()
    }

    private fun states() = runBlocking { Json.parseToJsonElement(graph.store.settings.pluginStatesNow()).jsonObject }

    private fun await(tag: String) = compose.waitUntil(5_000) { compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }


    @Test
    fun theEnginePagesAnswerDecodesAndEachKindHasAnIcon() {
        val shipped = listOf("app.penmoss.pages", "app.penmoss.excalidraw", "app.penmoss.maps", "app.penmoss.dates", "app.penmoss.icons", "app.penmoss.tables", "app.penmoss.outliner", "app.penmoss.templater")
        // The app's own features that became plugins (PEN-389).
        val features = listOf("mermaid", "token-count", "line-symbols", "dad-jokes", "hover-previews", "workspaces", "homepage", "footnotes-tab", "note-keys").map { "app.penmoss.$it" }
        assertEquals(shipped + features + "com.example.timeline", contract.plugins.map { it.id })
        // Pages, Excalidraw and the features kept on from before plugins began off; the rest off until turned on.
        assertEquals(listOf("on", "on") + shipped.drop(2).map { "off" } + features.map { "on" } + "paused", contract.plugins.map { it.status })
        // Hover Previews and Saved Workspaces aren't the phone's; Dad Jokes and Homepage are the Primary Notebook's.
        assertEquals(listOf("app.penmoss.hover-previews", "app.penmoss.workspaces"), contract.plugins.filter { it.notOnAndroid }.map { it.id })
        assertEquals(
            listOf("app.penmoss.dad-jokes", "app.penmoss.hover-previews", "app.penmoss.workspaces", "app.penmoss.homepage"),
            contract.plugins.filter { it.appWide }.map { it.id },
        )
        assertEquals("mermaid", contract.plugins.first { it.id == "app.penmoss.mermaid" }.codeBlocks.single().language)
        assertEquals("Token Count", contract.plugins.first { it.id == "app.penmoss.token-count" }.noteFields.single().title)
        assertEquals(listOf("odd"), contract.broken.map { it.folder })
        assertEquals("New Page…", contract.plugins[0].kinds.single().newTitle)
        // Every kind's icon is one the phone draws, never the fallback by accident.
        for (kind in contract.plugins.flatMap { it.kinds }) assertTrue(kind.icon, kind.icon in app.penmoss.ui.common.KIND_ICON_SHAPES)
        assertEquals("Page…", newItemHere(contract.plugins[0].kinds.single()))
        assertEquals("an outline", aKind("Outline"))
        assertEquals("a page", aKind("Page"))
    }

    @Test
    fun aListShowsAnItemWithItsKindsIconAndAnUnknownKindByItsName() {
        compose.setContent {
            PenmossTheme {
                androidx.compose.foundation.layout.Column {
                    NoteRowView(NoteItem("p", "Launch Plan", "", "Today", kind = "app.penmoss.pages/page"), onOpen = {})
                    NoteRowView(NoteItem("m", "Ideas", "", "Today", kind = "com.gone.thing/mind-map"), onOpen = {})
                    NoteRowView(NoteItem("n", "Plain", "", "Today"), onOpen = {})
                }
            }
        }
        compose.onNodeWithContentDescription("Page").assertExists()
        compose.onNodeWithContentDescription("Mind Map").assertExists()
        assertEquals(2, compose.onAllNodesWithTag("kindIcon", useUnmergedTree = true).fetchSemanticsNodes().size)
        assertEquals("file", PluginKinds.look("com.gone.thing/mind-map").icon)
    }

    @Test
    fun aPagesChatShowsItsThreadAsAConversationWithItsSession() {
        val comments = app.penmoss.editor.NoteComments(page, {}, showing = { true }, notify = {})
        val ryan = app.penmoss.engine.bridge.CommentAuthor(agent = false, label = "Ryan")
        val claude = app.penmoss.engine.bridge.CommentAuthor(agent = true, label = "Claude Code · garden")
        val session = app.penmoss.engine.api.CommentTarget(writer = "w", session = "s", label = "Claude Code · garden")
        val thread = app.penmoss.engine.bridge.CommentThread(
            "T1", app.penmoss.engine.bridge.ThreadStatus.OPEN, quote = "", orphaned = false, range = false, created = 1, author = ryan,
            comments = listOf(
                app.penmoss.engine.bridge.CommentEntry("c1", ryan, "Make the header green", 1),
                app.penmoss.engine.bridge.CommentEntry("c2", claude, "Done: the header is green now.", 2),
            ),
            target = session, note = true,
        )
        comments.onMessage(app.penmoss.engine.bridge.CommentFromEditor.Threads(page, 1, null, listOf(thread)))
        compose.setContent { PenmossTheme { PageChatSheet(graph, page, comments, onDismiss = {}) } }
        await("pageChatSheet")
        compose.onNodeWithText("Chat").assertExists()
        assertEquals(2, compose.onAllNodesWithTag("pageChatMessage", useUnmergedTree = true).fetchSemanticsNodes().size)
        compose.onNodeWithText("Make the header green").assertExists()
        compose.onNodeWithText("Done: the header is green now.").assertExists()
        compose.onNodeWithTag("pageChatSendTo").assertExists()
        compose.onNodeWithTag("pageChatNew").assertExists()
        compose.onNodeWithTag("pageChatBody").assertExists()
    }

    private fun showSettings() {
        compose.setContent {
            PenmossTheme {
                PluginsSettingsRoute(SettingsHost(device, rememberNavController(), context, notebook = graph), onBack = {})
            }
        }
        await("pluginRow-app.penmoss.pages")
    }

    @Test
    fun settingsListsTheNotebooksPluginsWithWhatEachAddsAndAsks() {
        showSettings()
        compose.onNodeWithText("In This Notebook").assertExists()
        compose.onNodeWithTag("pluginRow-app.penmoss.pages").assertIsOn()
        // Pages and Excalidraw come with Penmoss, and say only what they are (PEN-340).
        assertEquals(0, compose.onAllNodesWithText("Comes with Penmoss", substring = true).fetchSemanticsNodes().size)
        compose.onNodeWithText("Small web apps in your notebook, made with your agents.").assertExists()
        compose.waitUntil(5_000) { runCatching { compose.onNodeWithTag("pluginRow-app.penmoss.excalidraw").assertIsOn() }.isSuccess }
        // Pages comes with Penmoss: it can be turned off, never removed.
        compose.onAllNodesWithTag("pluginRemove-app.penmoss.pages").fetchSemanticsNodes().let { assertTrue(it.isEmpty()) }
        compose.onNodeWithTag("pluginRow-com.example.timeline").assertIsOff()
        compose.onNodeWithText("From Example, 0.1.0.", substring = true).assertExists()
        compose.onNodeWithTag("pluginBroken-odd").performScrollTo()
        compose.onNodeWithText("Can’t load: its penmoss-plugin.json needs fixing.").assertExists()
    }

    @Test
    fun aPluginsOwnSettingShowsUnderItAndFollowsTheNotebook() {
        runBlocking {
            graph.store.settings.keepPluginStates(PluginsBeganOff.keepOnceOn("""{"app.penmoss.dates":{"on":true,"permissions":[],"network":[]}}"""))
            // The notebook's settings as its last sync gave them: none set yet.
            graph.store.settings.useDeviceSettings(kotlinx.serialization.json.JsonObject(emptyMap()))
        }
        showSettings()
        // Natural Language Dates' Insert Dates As (API 2), its default first.
        val row = "pluginSetting-app.penmoss.dates-format"
        await(row)
        compose.onNodeWithTag(row).performScrollTo()
        compose.onNodeWithText("Insert Dates As").assertExists()
        compose.onNodeWithText("Link to Journal").assertExists()
        compose.onNodeWithTag(row).performClick()
        await("$row-iso")
        compose.onNodeWithTag("$row-iso").performClick()
        // The menu closes and the row says what was picked.
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("$row-iso", useUnmergedTree = true).fetchSemanticsNodes().isEmpty() }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("ISO Date").fetchSemanticsNodes().isNotEmpty() }
        // The notebook's own setting, sent with its next sync: every Mac and phone reads the same.
        compose.waitUntil(5_000) { graph.settings.value.settings.values["plugin.app.penmoss.dates"] != null }
        assertEquals(JsonPrimitive("""{"format":"iso"}"""), graph.settings.value.settings.values["plugin.app.penmoss.dates"])
        // Back to the default keeps nothing.
        compose.onNodeWithTag(row).performClick()
        await("$row-link")
        compose.onNodeWithTag("$row-link").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("$row-link", useUnmergedTree = true).fetchSemanticsNodes().isEmpty() }
        // The row says so once the notebook's settings have it (a write, then the flow).
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Link to Journal").fetchSemanticsNodes().isNotEmpty() }
        compose.waitUntil(5_000) { graph.settings.value.settings.values["plugin.app.penmoss.dates"].let { it == null || it is kotlinx.serialization.json.JsonNull } }
    }

    @Test
    fun turningPagesOffIsKeptOnThisPhoneAndTurnOnAsksFirst() {
        showSettings()
        compose.onNodeWithTag("pluginRow-app.penmoss.pages").performClick()
        compose.waitUntil(5_000) { states()["app.penmoss.pages"]?.jsonObject?.get("on")?.jsonPrimitive?.boolean == false }
        compose.waitUntil(5_000) { runCatching { compose.onNodeWithTag("pluginRow-app.penmoss.pages").assertIsOff() }.isSuccess }

        // Turning it on again asks, with what it may reach, before it runs here.
        compose.onNodeWithTag("pluginRow-app.penmoss.pages").performClick()
        await("pluginTurnOn")
        compose.onNodeWithText("Turn On Pages?").assertExists()
        assertEquals(contract.plugins[0].askRows.size, compose.onAllNodesWithTag("pluginAsk").fetchSemanticsNodes().size)
        // Ryan's option C (PEN-331): each row says where it shows; who made it is under them.
        assertEquals(contract.plugins[0].addRows.size, compose.onAllNodesWithTag("pluginAdd").fetchSemanticsNodes().size)
        compose.onNodeWithText("New → Page… in a folder’s menu").assertExists()
        compose.onNodeWithText("On its own pages").assertExists()
        compose.onNodeWithTag("pluginBy").assertTextEquals("Penmoss · ${contract.plugins[0].version}")
        compose.onNodeWithTag("pluginTurnOnConfirm").performClick()
        compose.waitUntil(5_000) { states()["app.penmoss.pages"]?.jsonObject?.get("on")?.jsonPrimitive?.boolean == true }
        val granted = states().getValue("app.penmoss.pages").jsonObject
        assertEquals(listOf("comments", "contentFrames"), granted.getValue("permissions").jsonArray.map { it.jsonPrimitive.content })
        compose.waitUntil(5_000) { runCatching { compose.onNodeWithTag("pluginRow-app.penmoss.pages").assertIsOn() }.isSuccess }
    }

    @Test
    fun aPausedPluginSaysWhyAndTurningItOnAllowsWhatItAsksNow() {
        runBlocking {
            graph.store.settings.keepPluginStates("""{"com.example.timeline":{"on":true,"permissions":["bases"],"network":[]}}""")
        }
        showSettings()
        await("pluginPaused")
        compose.onNodeWithTag("pluginRow-com.example.timeline").assertIsOff()
        // Below Penmoss's own plugins, so off the screen until scrolled to.
        compose.onNodeWithTag("pluginRow-com.example.timeline").performScrollTo().performClick()
        await("pluginTurnOn")
        compose.onNodeWithText("Turn On Timeline?").assertExists()
        compose.onNodeWithTag("pluginTurnOnConfirm").performClick()
        compose.waitUntil(5_000) {
            states()["com.example.timeline"]?.jsonObject?.get("network")?.jsonArray?.map { it.jsonPrimitive.content } == listOf("api.example.com")
        }
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("pluginPaused", useUnmergedTree = true).fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithTag("pluginRow-com.example.timeline").assertIsOn()
    }

    @Test
    fun removeAsksFirstThenTakesTheFolderOutOfTheNotebook() {
        showSettings()
        compose.onNodeWithTag("pluginRemove-com.example.timeline").performScrollTo().performClick()
        await("pluginRemove")
        compose.onNodeWithText("Remove Timeline?").assertExists()
        compose.onNodeWithText("Its folder, .penmoss/plugins/timeline, leaves the notebook on every device.", substring = true).assertExists()
        compose.onNodeWithText("Cancel").performClick()
        assertTrue(removed.isEmpty())

        compose.onNodeWithTag("pluginRemove-com.example.timeline").performScrollTo().performClick()
        await("pluginRemoveConfirm")
        compose.onNodeWithTag("pluginRemoveConfirm").performClick()
        compose.waitUntil(15_000) { removed.toList() == listOf("timeline") }
        compose.waitUntil(15_000) { compose.onAllNodesWithTag("pluginRow-com.example.timeline").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithText("Removed Timeline").assertIsDisplayed()
    }

    private fun showItem(title: String = "Launch Plan") {
        runBlocking {
            graph.store.saveChanges(ChangesPage(1, notes = listOf(ChangedNote(page, 1, title, "", 10, seq = 1, kind = "app.penmoss.pages/page"))))
        }
        compose.setContent {
            PenmossTheme { PluginItemRoute(graph, page, "app.penmoss.pages/page", onBack = {}) }
        }
        compose.waitUntil(5_000) { runCatching { compose.onNodeWithTag("pluginItemTitle").assertTextEquals(Items.noteTitle(title)) }.isSuccess }
    }

    @Test
    fun anItemShowsItsTitleAndItsKindsActions() {
        showItem()
        await("pluginItemViewer")
        compose.onNodeWithContentDescription("Page Actions").performClick()
        await("pluginItemActionsSheet")
        for (action in listOf("Rename Page", "Pin to Quick Access", "Copy Agent Reference", "Move to Folder…", "View Metadata", "Version History", "Move to Trash")) {
            compose.onNodeWithText(action).assertExists()
        }
        compose.onNodeWithTag("pluginItemRename").performClick()
        await("pluginRenameField")
        compose.onNodeWithText("Rename Page").assertExists()
        compose.onNodeWithTag("pluginRenameField").performTextReplacement("  Launch Plan 2027 ")
        compose.onNodeWithTag("pluginRenameSave").performClick()
        compose.waitUntil(5_000) { renamed.isNotEmpty() }
        assertEquals(listOf(page to "Launch Plan 2027"), renamed.toList())
    }

    @Test
    fun anItemWhosePluginIsOffSaysSoAndOffersTurnOn() {
        runBlocking { graph.store.settings.keepPluginStates("""{"app.penmoss.pages":{"on":false,"permissions":[],"network":[]}}""") }
        showItem()
        await("pluginItemOff")
        compose.onNodeWithTag("pluginItemOff").assertTextEquals("Launch Plan is a page, from Pages.")
        compose.onNodeWithText("Pages is turned off here.").assertExists()
        compose.onNodeWithTag("pluginItemTurnOn").assertTextEquals("Turn On Pages…").performClick()
        await("pluginTurnOn")
        compose.onNodeWithTag("pluginTurnOnConfirm").performClick()
        await("pluginItemViewer")
        assertFalse(compose.onAllNodesWithTag("pluginItemOff").fetchSemanticsNodes().isNotEmpty())
    }

    @Test
    fun theViewersPageListsItsPanelsAndCommentsInTheActions() {
        showItem()
        await("pluginItemViewer")
        compose.waitUntil(5_000) { fromPage.isNotEmpty() }
        // The page says the viewer shows, and the kind's panels.
        compose.runOnUiThread {
            fromPage.last()(
                app.penmoss.engine.bridge.PluginProtocol.encode(
                    app.penmoss.engine.bridge.FromPlugin.Shown(page, true, null, listOf(app.penmoss.engine.bridge.PluginPanel("outline", "Outline"))),
                ),
            )
        }
        compose.onNodeWithContentDescription("Page Actions").performClick()
        await("pluginItemActionsSheet")
        compose.onNodeWithTag("pluginItemComments").assertTextEquals("Comments")
        compose.onNodeWithTag("pluginItemPanel-outline").assertIsNotSelected().performClick()
        compose.onNodeWithContentDescription("Page Actions").performClick()
        await("pluginItemActionsSheet")
        compose.onNodeWithTag("pluginItemPanel-outline").assertIsSelected()
        // Comments opens the Comments sheet on the item.
        compose.onNodeWithTag("pluginItemComments").performClick()
        await("commentsSheet")
    }

    @Test
    fun anItemsMetadataIsTheNotesWithNothingToCount() {
        showItem()
        await("pluginItemViewer")
        compose.waitUntil(5_000) { fromPage.isNotEmpty() }
        compose.runOnUiThread {
            val info = app.penmoss.engine.bridge.FromEditor.NoteInfo(
                page, "2026-12-14T00:00:00Z", "app.penmoss.pages/page", null, emptyList(), emptyList(), emptyList(), description = "What launches.", descriptionBy = "hand",
            )
            fromPage.last()(app.penmoss.engine.bridge.BridgeProtocol.encode(app.penmoss.engine.bridge.FromEditor.Tags(page, listOf("launch"))))
            fromPage.last()(app.penmoss.engine.bridge.BridgeProtocol.encode(info))
        }
        compose.onNodeWithContentDescription("Page Actions").performClick()
        await("pluginItemActionsSheet")
        compose.onNodeWithTag("pluginItemInfo").performScrollTo().assertTextEquals("View Metadata").performClick()
        await("infoList")
        compose.waitUntil(5_000) { runCatching { compose.onNodeWithText("#launch").assertExists() }.isSuccess }
        val list = compose.onNodeWithTag("infoList")
        list.performScrollToNode(hasTestTag("infoDescription"))
        compose.onNodeWithText("What launches.").assertExists()
        for (row in listOf("Folder", "Created", "Edited", "ID")) list.performScrollToNode(hasTestTag("infoRow-$row"))
        compose.onNodeWithTag("infoRow-Words").assertDoesNotExist()
    }

    @Test
    fun aViewerThatCouldntOpenSaysWhy() {
        showItem()
        compose.waitUntil(5_000) { fromPage.isNotEmpty() }
        compose.runOnUiThread {
            fromPage.last()(
                app.penmoss.engine.bridge.PluginProtocol.encode(
                    app.penmoss.engine.bridge.FromPlugin.Shown(page, false, "It doesn’t show this kind of item.", emptyList()),
                ),
            )
        }
        await("pluginItemProblem")
        compose.onNodeWithTag("pluginItemProblem").assertTextEquals("Pages couldn’t open: It doesn’t show this kind of item.")
    }

    @Test
    fun aFramesLinkOpensOnlyOnceYouSayOpen() {
        showItem()
        compose.waitUntil(5_000) { fromPage.isNotEmpty() }
        val send = { url: String ->
            compose.runOnUiThread {
                fromPage.last()(app.penmoss.engine.bridge.PluginProtocol.encode(app.penmoss.engine.bridge.FromPlugin.OpenLink(page, url)))
            }
        }
        val app = org.robolectric.Shadows.shadowOf(org.robolectric.RuntimeEnvironment.getApplication())
        send("https://example.com/a?d=secret")
        // Another link while it asks is dropped.
        send("https://example.com/b")
        await("pluginLinkBody")
        compose.onNodeWithTag("pluginLinkBody").assertTextEquals("Pages wants to open this link in your browser:\nhttps://example.com/a?d=secret")
        compose.onNodeWithTag("pluginLinkCancel").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("pluginLinkBody").fetchSemanticsNodes().isEmpty() }
        assertEquals(null, app.nextStartedActivity)
        send("https://example.com/c")
        await("pluginLinkBody")
        compose.onNodeWithTag("pluginLinkOpen").performClick()
        assertEquals("https://example.com/c", app.nextStartedActivity?.data?.toString())
    }

    /** New Page… (A1874): a name, Describe It and Send To…, as the Mac's; a kind agents can't build asks only a name. */
    @Test
    fun newPageAsksWhatItShouldBeAndWhoBuildsIt() {
        val session = app.penmoss.engine.api.AgentSession(
            key = "a".repeat(24),
            writer = "w1",
            label = "Claude Code · notes",
            active = true,
            offered = true,
        )
        val api = object : app.penmoss.engine.api.FakeNotebookApi() {
            override suspend fun agentSessions() = app.penmoss.engine.api.AgentSessionList(sessions = listOf(session))
        }
        val page = app.penmoss.engine.api.PluginKindSummary(
            kind = PAGES_KIND, id = "page", name = "Page", icon = "page", extension = "page", describable = true,
        )
        val made = mutableListOf<NewItemChoice>()
        var kind by androidx.compose.runtime.mutableStateOf(page)
        compose.setContent {
            PenmossTheme { NewItemDialog(kind, "Plans", api, onDismiss = {}, onCreate = { made += it }) }
        }
        compose.onNodeWithText("New Page").assertExists()
        compose.onNodeWithTag("newItemName").performTextReplacement("Weather")
        compose.onNodeWithTag("newItemDescribe").performTextReplacement("  A five-day forecast for Austin.  ")
        compose.onNodeWithTag("newItemSendTo").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("sendTo-${session.key}").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("sendTo-${session.key}").performClick()
        compose.onNodeWithText("Send to Claude Code · notes").assertExists()
        compose.onNodeWithTag("newItemWhere").assertTextEquals(
            "In Plans. Leave it empty for a blank page, or describe it and send it to an agent to build.",
        )
        compose.onNodeWithTag("newItemCreate").performClick()
        assertEquals(
            listOf(NewItemChoice("Weather", "A five-day forecast for Austin.", app.penmoss.engine.api.CommentTarget("w1", "a".repeat(24), "Claude Code · notes"))),
            made,
        )
        kind = page.copy(kind = "com.example.cards/card", name = "Card", describable = false)
        compose.onNodeWithTag("newItemDescribe").assertDoesNotExist()
        compose.onNodeWithTag("newItemSendTo").assertDoesNotExist()
    }

    /** A page's prompt and Page Permissions… (PEN-297 T7), as the Mac's: equal answers, each ask on or off. */
    @Test
    fun aPageAsksFirstAndPagePermissionsChangesTheAnswer() {
        val items = listOf(
            app.penmoss.engine.bridge.PageAccessEntry("bases", "Read Your Bases", host = false, on = true),
            app.penmoss.engine.bridge.PageAccessEntry("host:api.open-meteo.com", "Reach api.open-meteo.com", host = true, on = false),
        )
        val answers = mutableListOf<Boolean>()
        val saved = mutableListOf<List<String>>()
        var showing by androidx.compose.runtime.mutableStateOf("ask")
        compose.setContent {
            PenmossTheme {
                if (showing == "ask") PageAccessDialog("Austin", items) { answers += it }
                else PagePermissionsDialog(items, onSave = { saved += it }, onDismiss = {})
            }
        }
        compose.onNodeWithText("Allow Austin To…").assertExists()
        assertEquals(listOf("• Read Your Bases", "• Reach api.open-meteo.com"), compose.onAllNodesWithTag("pageAccessAsk").fetchSemanticsNodes().map { it.config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString() })
        compose.onNodeWithTag("pageAccessDeny").performClick()
        compose.onNodeWithTag("pageAccessAllow").performClick()
        assertEquals(listOf(false, true), answers)

        showing = "permissions"
        compose.onNodeWithText("Page Permissions").assertExists()
        compose.onNodeWithTag("pagePermission:bases").assertIsOn()
        compose.onNodeWithTag("pagePermission:host:api.open-meteo.com").assertIsOff()
        compose.onNodeWithTag("pagePermission:bases").performClick()
        compose.onNodeWithTag("pagePermission:host:api.open-meteo.com").performClick()
        compose.onNodeWithTag("pagePermissionsSave").performClick()
        assertEquals(listOf(listOf("host:api.open-meteo.com")), saved)
    }

    @Test
    fun installFromGitHubSaysWhatItAddsThenCheckForUpdatesFindsTheNextRelease() {
        showSettings()
        compose.onNodeWithTag("pluginInstallFromGitHub").performScrollTo().performClick()
        // Not signed in here: no list, so the address of a public repository.
        await("pluginInstallNone")
        compose.onNodeWithTag("pluginInstallSearch").performTextReplacement("https://github.com/jo/timeline")
        await("pluginInstallRepo-jo/timeline")
        compose.onNodeWithTag("pluginInstallRepo-jo/timeline").performClick()
        await("pluginInstall")
        compose.onNodeWithText("Install Timeline?").assertExists()
        compose.onNodeWithTag("pluginInstallFrom", useUnmergedTree = true).assertTextEquals("Example · v0.1.0 · github.com/jo/timeline · 1 KB")
        assertEquals(2, compose.onAllNodesWithTag("pluginAsk", useUnmergedTree = true).fetchSemanticsNodes().size)
        compose.onNodeWithTag("pluginInstallConfirm").performClick()
        compose.waitUntil(5_000) { installs.size == 1 }
        assertEquals("""{"repo":"jo/timeline","release":"v0.1.0","branch":null,"commit":null}""", installs.single())
        compose.waitUntil(5_000) { compose.onAllNodesWithText("From Example, v0.1.0, github.com/jo/timeline.", substring = true).fetchSemanticsNodes().isNotEmpty() }
        // Once it's in, Turn On asks at once (PEN-339).
        await("pluginTurnOn")
        compose.onNodeWithText("Turn On Timeline?").assertExists()
        compose.onNodeWithText("Cancel").performClick()

        // A newer release, which asks for more.
        releases += "v0.2.0"
        compose.onNodeWithTag("pluginCheckForUpdates").performScrollTo().performClick()
        await("pluginUpdateReady")
        compose.onNodeWithTag("pluginUpdateReady", useUnmergedTree = true).assertTextEquals("v0.2.0 is ready.")
        compose.onNodeWithTag("pluginUpdate-com.example.timeline").performScrollTo().performClick()
        await("pluginInstallAsksMore")
        compose.onNodeWithText("Update Timeline?").assertExists()
        compose.onNodeWithTag("pluginInstallConfirm").performClick()
        compose.waitUntil(5_000) { installs.size == 2 }
        assertEquals("v0.2.0", installedOrigin())
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("pluginUpdateReady", useUnmergedTree = true).fetchSemanticsNodes().isEmpty() }
    }
}
