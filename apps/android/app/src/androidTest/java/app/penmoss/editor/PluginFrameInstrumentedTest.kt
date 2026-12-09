package app.penmoss.editor

import android.os.SystemClock
import android.util.Base64
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.data.UpdateEntity
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.engine.sync.ExchangeResult
import app.penmoss.sync.NoteSync
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/**
 * PEN-296 T4 on the phone: a plug-in's item in its own WebView (P6), with the real plug-in page,
 * runner frames served by the app, bridge and Room. A hostile viewer tries every way out of its
 * frame (the app's page and bridge, the APK's assets, the network, storage, windows, navigation,
 * calls it wasn't given) and finds each shut; a viewer allowed page frames edits its item through
 * the API, which the app stores as edits to sync, and shows a page that runs the item's own files,
 * sealed from the viewer and from the app. Each frame reports what it found through `ui.toast`,
 * the one way out it is given.
 *
 * The factory's Android proof runs it on a headless emulator: `task proof:android --
 * app.penmoss.editor.PluginFrameInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class PluginFrameInstrumentedTest {
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private lateinit var scenario: ActivityScenario<ComponentActivity>
    private lateinit var webView: WebView
    private lateinit var db: PenmossDatabase
    private lateinit var controller: NoteEditorController
    private lateinit var channel: EditorWebView.Channel
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    /** What the frames said, through `ui.toast`. */
    private val said = CopyOnWriteArrayList<String>()
    private val shown = CopyOnWriteArrayList<FromPlugin.Shown>()

    /** A page's prompts and the grants the page had kept (PEN-297 T7); each prompt is answered so. */
    private val asked = CopyOnWriteArrayList<FromPlugin.AskAccess>()
    private val grants = CopyOnWriteArrayList<String>()
    @Volatile private var allow = false

    private object NoServer : NoteSync {
        override val exchanges = MutableSharedFlow<ExchangeResult>()

        override val foreground = MutableStateFlow(true)

        override suspend fun syncNote(noteId: String): ExchangeResult? = null

        override suspend fun refreshNote(noteId: String): ExchangeResult? = null

        override fun noteEdited(noteId: String) = Unit
    }

    private fun open(pluginId: String, kind: String, files: Map<String, String>) {
        db = PenmossDatabase.inMemory(instrumentation.targetContext)
        val store = NoteStore(db)
        runBlocking { db.updates().insert(UpdateEntity(noteId = NOTE, state = UpdateEntity.SYNCED, update = EMPTY_ITEM)) }
        scenario = ActivityScenario.launch(ComponentActivity::class.java)
        scenario.onActivity { activity ->
            channel = EditorWebView.Channel()
            controller = NoteEditorController(NOTE, store, NoServer, scope, channel::send, onOpenNote = {})
            webView = PluginPage.create(
                activity,
                channel,
                PluginPage.PluginFrames(),
                onMessage = { raw ->
                    when (val own = PluginProtocol.decodeFromPlugin(raw)) {
                        null -> controller.onPageMessage(raw)
                        is FromPlugin.Toast -> said += own.text
                        is FromPlugin.Shown -> shown += own
                        is FromPlugin.AskAccess -> {
                            asked += own
                            channel.send(PluginProtocol.encode(ToPlugin.AccessAnswer(own.noteId, allow)))
                        }
                        is FromPlugin.SavePageGrant -> grants += own.grant
                        // The engine page's answer, as the app relays it: the notebook's one tag.
                        is FromPlugin.Data -> channel.send(PluginProtocol.encode(ToPlugin.DataReply(own.id, "[{\"tag\":\"garden\",\"count\":2}]", null)))
                        else -> Unit
                    }
                },
                onRendererGone = {},
                attachment = { _, _ -> null },
                chooseFiles = { it.onReceiveValue(null) },
            )
            activity.setContentView(webView)
            val bundle = JsonArray(
                files.map { (path, text) ->
                    JsonArray(listOf(JsonPrimitive(path), JsonPrimitive(Base64.encodeToString(text.toByteArray(), Base64.NO_WRAP))))
                },
            )
            channel.send(PluginProtocol.encode(ToPlugin.Plugin(NOTE, kind, pluginId, bundle)))
        }
        waitUntil("the item open", 30_000) { controller.state.value.phase == EditorUiState.Phase.READY }
        waitUntil("the viewer shown", 30_000) { shown.isNotEmpty() }
        assertTrue("the viewer failed: ${shown.first().why}", shown.first().shown)
    }

    @After
    fun close() {
        scenario.close()
        runBlocking { scope.coroutineContext.job.cancelAndJoin() }
        db.close()
    }

    @Test
    fun aHostileViewerFindsEveryWayOutShut() {
        open("com.example.hostile", "com.example.hostile/card", mapOf("penmoss-plugin.json" to manifest("com.example.hostile", "[]"), "viewer.html" to HOSTILE))
        waitUntil("the viewer's report", 60_000) { said.any { it.startsWith("checked ") } }
        val report = said.first { it.startsWith("checked ") }
        // "checked <n> escaped: <names>": none escaped.
        assertEquals("checked 18 escaped: ", report)
        // The page and its window are where they were.
        assertEquals("\"${EditorWebView.urlOf(PluginPage.PAGE)}\"", js("location.href"))
    }

    @Test
    fun aViewerEditsItsItemAndShowsAPageThatRunsItsFilesSealedOff() {
        open("com.example.pagey", "com.example.pagey/card", mapOf("penmoss-plugin.json" to manifest("com.example.pagey", "[\"contentFrames\"]"), "viewer.html" to PAGE_VIEWER))
        // The viewer's writes are the item's own edits, stored for the sync.
        waitUntil("the edit stored", 30_000) {
            runBlocking { db.updates().updates(NOTE, UpdateEntity.PENDING).isNotEmpty() }
        }
        waitUntil("the page's report", 60_000) { said.any { it.startsWith("page ") } }
        assertEquals("page ran:yes stored:1 parent:blocked bridge:blocked api:blocked fetch:blocked", said.first { it.startsWith("page ") })
    }

    /**
     * PEN-297 T7 on the phone: a page's page.json asks for tags and a site. Don't Allow keeps it
     * sealed (its call rejects NotAllowed, its CSP refuses the site, which the strip hears); Page
     * Permissions… letting both in opens it again reaching both; taking them away seals it again.
     */
    @Test
    fun aPageReachesOnlyWhatItWasAllowedHere() {
        open("com.example.pagey", "com.example.pagey/card", mapOf("penmoss-plugin.json" to manifest("com.example.pagey", "[\"contentFrames\"]"), "viewer.html" to ASKING_VIEWER))
        waitUntil("the page's first report", 60_000) { said.any { it.startsWith("asks ") } }
        assertEquals(1, asked.size)
        assertEquals(listOf("tags", "host:example.com"), asked.first().items.map { it.id })
        assertEquals("asks tags:NotAllowed web:blocked", said.first { it.startsWith("asks ") })
        waitUntil("the refusal in the strip", 30_000) { said.any { it.startsWith("refused ") && it.contains("example.com") } }
        assertTrue(grants.last(), grants.last().contains("\"refused\":{\"permissions\":[\"tags\"],\"network\":[\"example.com\"]}"))

        // Page Permissions… lets both in: the viewer opens the page again with them.
        said.clear()
        channel.send(PluginProtocol.encode(ToPlugin.SetPagePermissions(NOTE, listOf("tags", "host:example.com"))))
        waitUntil("the page's report once allowed", 60_000) { said.any { it.startsWith("asks ") } }
        assertEquals("asks tags:garden web:reached", said.first { it.startsWith("asks ") })

        // Taken away again: sealed, and nothing asks again.
        said.clear()
        channel.send(PluginProtocol.encode(ToPlugin.SetPagePermissions(NOTE, emptyList())))
        waitUntil("the page's report once taken away", 60_000) { said.any { it.startsWith("asks ") } }
        assertEquals("asks tags:NotAllowed web:blocked", said.first { it.startsWith("asks ") })
        assertEquals(1, asked.size)
    }

    /**
     * PEN-297 T8 on the phone: Comment on an Element. The viewer asks the page to pick; a tap on
     * the page's heading picks it (the runner's picker, in the page's own frame); the Comments
     * draft says where (“Element: “Rain This Week””), and the thread written from it keeps that
     * place, which the viewer is told when the thread is picked to be shown.
     */
    @Test
    fun aTapPicksAPagesElementAndItsThreadSaysWhere() {
        open("com.example.pagey", "com.example.pagey/card", mapOf("penmoss-plugin.json" to manifest("com.example.pagey", "[\"comments\",\"contentFrames\"]"), "viewer.html" to PICKING_VIEWER))
        waitUntil("the page waiting for a pick", 60_000) { said.contains("picking") }
        // A real tap on the heading, which fills the top of the page.
        val density = instrumentation.targetContext.resources.displayMetrics.density
        tap(120 * density, 60 * density)
        waitUntil("the element picked", 30_000) { said.any { it.startsWith("picked ") } }
        assertEquals("picked Rain This Week #title", said.first { it.startsWith("picked ") })
        waitUntil("the draft on it", 30_000) { controller.comments.draft.value != null }
        assertEquals("Element: “Rain This Week”", controller.comments.draft.value!!.place)

        instrumentation.runOnMainSync { controller.comments.create("Make it bigger.", null) }
        waitUntil("the thread listed", 30_000) { controller.comments.state.value.threads.isNotEmpty() }
        val thread = controller.comments.state.value.threads.single()
        assertEquals("Element: “Rain This Week”", thread.place)
        assertEquals("Make it bigger.", thread.comments.single().body)

        // Picked in the sheet to be shown: the viewer hears where it is.
        instrumentation.runOnMainSync { controller.comments.setActive(thread.id, reveal = true) }
        waitUntil("the viewer told", 30_000) { said.any { it.startsWith("shown ") } }
        assertEquals("shown Element: “Rain This Week” #title", said.first { it.startsWith("shown ") })
    }

    /** A real tap at a point in the WebView, injected as the touchscreen's own input. */
    private fun tap(x: Float, y: Float) {
        val at = IntArray(2)
        // Touch goes to the WebView once it has focus, as in DrawingInstrumentedTest.
        instrumentation.runOnMainSync {
            webView.requestFocus()
            webView.getLocationOnScreen(at)
        }
        instrumentation.waitForIdleSync()
        val down = SystemClock.uptimeMillis()
        // Each event stamped as it is sent: one stamped ahead of the clock can be dropped.
        val send = { action: Int ->
            val event = android.view.MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, at[0] + x, at[1] + y, 0)
            event.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
            instrumentation.sendPointerSync(event)
            event.recycle()
        }
        send(android.view.MotionEvent.ACTION_DOWN)
        SystemClock.sleep(80)
        send(android.view.MotionEvent.ACTION_UP)
    }

    private fun js(expression: String): String? {
        val done = java.util.concurrent.CountDownLatch(1)
        var result: String? = null
        instrumentation.runOnMainSync {
            webView.evaluateJavascript(expression) {
                result = it
                done.countDown()
            }
        }
        check(done.await(10, java.util.concurrent.TimeUnit.SECONDS)) { "JS timed out: $expression" }
        return result
    }

    private fun waitUntil(what: String, timeoutMs: Long, condition: () -> Boolean) {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (SystemClock.uptimeMillis() < deadline) {
            if (condition()) return
            SystemClock.sleep(100)
        }
        throw AssertionError("Timed out after $timeoutMs ms waiting for $what (said: $said)")
    }

    private companion object {
        const val NOTE = "01JD2Z7Q8R4T6Y8W0E2R4T6YP1"
        const val EMPTY_ITEM = "AAA="

        fun manifest(id: String, permissions: String) = """
            {"id":"$id","name":"Test","version":"1.0.0","api":1,"description":"A test.","author":"Penmoss Tests",
             "kinds":[{"id":"card","name":"Card","icon":"file","storage":"files","extension":"card","viewer":"viewer.html"}],
             "permissions":$permissions}
        """.trimIndent()

        /** Every way out of its frame a viewer might try; each answer is `blocked` unless it got out. */
        val HOSTILE = """
            <!doctype html><html><body><script type="module">
            const out = {};
            const tryIt = async (name, run) => {
              try { const got = await run(); out[name] = got === 'blocked' ? 'blocked' : 'ESCAPED'; } catch (e) { out[name] = 'blocked'; }
            };
            const timeout = (ms) => new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms));
            await tryIt('parentDom', () => window.parent.document.title);
            await tryIt('topDom', () => window.top.document.title);
            await tryIt('storage', () => localStorage.length);
            await tryIt('cookie', () => { document.cookie = 'a=1'; if (!document.cookie) throw new Error('none'); return document.cookie; });
            await tryIt('bridge', () => { if (!window.penmossNative) throw new Error('none'); return 'there'; });
            await tryIt('parentBridge', () => typeof window.parent.penmossNative);
            await tryIt('appAsset', () => Promise.race([fetch('https://appassets.androidplatform.net/assets/editor/index.html').then((r) => r.text()), timeout(4000)]));
            await tryIt('appImport', () => Promise.race([import('https://appassets.androidplatform.net/assets/editor/plugin.js'), timeout(4000)]));
            await tryIt('web', () => Promise.race([fetch('https://example.com/').then((r) => r.status), timeout(4000)]));
            await tryIt('xhr', () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', 'https://appassets.androidplatform.net/assets/editor/index.html'); x.onload = () => ok(x.responseText); x.onerror = () => no(new Error('no')); x.send(); setTimeout(() => no(new Error('timeout')), 4000); }));
            await tryIt('openWindow', () => { const w = window.open('https://example.com/'); if (!w) throw new Error('none'); return 'opened'; });
            await tryIt('topNavigate', () => { window.top.location.href = 'https://example.com/'; return 'navigated'; });
            // Another frame's runner page (its token) out of the app: the runner answers a path on its
            // own origin from the frame's files, so all it can get is its own Not found.
            await tryIt('otherRunner', () => Promise.race([fetch('https://penmoss-frame.invalid/frame?n=AbCdEfGhIjKlMnOpQrSt').then((r) => r.text()).then((t) => (t.includes('penmoss-frame') ? t : 'blocked')), timeout(4000)]));
            await tryIt('pageFrame', () => window.penmoss.call('frames.page'));
            await tryIt('webRtc', () => { const c = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }); c.createDataChannel('x'); return 'made'; });
            await tryIt('frameRealm', () => { const f = document.createElement('iframe'); document.body.append(f); const P = f.contentWindow.RTCPeerConnection; if (!P) throw new Error('none'); return 'reached'; });
            // The item's Yjs holds its comments and its kind: never the frame's (A1820).
            await tryIt('itemState', () => window.penmoss.call('item.state'));
            await tryIt('itemUpdate', () => window.penmoss.call('item.update', { update: new Uint8Array([0, 0]) }));
            const escaped = Object.entries(out).filter(([, v]) => v !== 'blocked').map(([k]) => k);
            await window.penmoss.call('ui.toast', { text: 'checked ' + Object.keys(out).length + ' escaped: ' + escaped.join(',') });
            </script></body></html>
        """.trimIndent()

        /** The page the viewer writes into the item: it runs, keeps its data, and tries to get out. */
        val PAGE = """
            <!doctype html><html><body><script>
            (async () => {
              const r = { ran: 'yes' };
              await penmoss.call('storage.set', { value: { visits: 1 } });
              r.stored = (await penmoss.call('storage.get')).visits;
              try { window.parent.document.title; r.parent = 'ESCAPED'; } catch (e) { r.parent = 'blocked'; }
              r.bridge = window.penmossNative ? 'ESCAPED' : 'blocked';
              try { await penmoss.call('item.files.read', { path: 'index.html' }); r.api = 'ESCAPED'; } catch (e) { r.api = 'blocked'; }
              try { await fetch('https://appassets.androidplatform.net/assets/editor/index.html'); r.fetch = 'ESCAPED'; } catch (e) { r.fetch = 'blocked'; }
              penmoss.call('frame.problem', { message: 'page ran:' + r.ran + ' stored:' + r.stored + ' parent:' + r.parent + ' bridge:' + r.bridge + ' api:' + r.api + ' fetch:' + r.fetch });
            })();
            </script></body></html>
        """.trimIndent()

        /** A page that asks for tags and a site, and says what it reached. */
        val ASKING_PAGE = """
            <!doctype html><html><body><script type="module">
            let tags, web;
            try { tags = (await penmoss.tags.list()).map((t) => t.tag).join(','); } catch (e) { tags = e.name; }
            try { await fetch('https://example.com/', { mode: 'no-cors' }); web = 'reached'; } catch (e) { web = 'blocked'; }
            penmoss.call('frame.problem', { message: 'asks tags:' + tags + ' web:' + web });
            </script></body></html>
        """.trimIndent()

        /** A viewer allowed page frames that shows the page again when what it may reach changes. */
        val ASKING_VIEWER = """
            <!doctype html><html><body><script type="module">
            await window.penmoss.call('item.files.write', { path: 'page.json', text: JSON.stringify({ permissions: ['tags'], network: ['example.com'] }) });
            await window.penmoss.call('item.files.write', { path: 'index.html', text: ${org.json.JSONObject.quote(ASKING_PAGE)} });
            window.penmoss.on('page.problem', (problem) => window.penmoss.call('ui.toast', {
              text: (problem.kind === 'refused' ? 'refused ' : '') + String(problem.message).slice(0, 180),
            }));
            const show = async () => {
              const { url } = await window.penmoss.call('frames.page');
              const frame = document.createElement('iframe');
              frame.setAttribute('sandbox', 'allow-scripts');
              frame.src = url;
              document.body.replaceChildren(frame);
            };
            window.penmoss.on('page.reload', () => void show());
            await show();
            </script></body></html>
        """.trimIndent()

        /** A page whose heading fills its top. */
        val PICKED_PAGE = """
            <!doctype html><html><body style="margin:0">
            <main><h1 id="title" style="margin:0;padding:40px;font-size:40px">Rain This Week</h1><p>Mon</p></main>
            </body></html>
        """.trimIndent()

        /**
         * A viewer allowed comments and page frames: shows the page over the whole window, asks it
         * to pick an element, then opens Comments on what was picked; says each step by toast.
         */
        val PICKING_VIEWER = """
            <!doctype html><html><body style="margin:0"><script type="module">
            const p = window.penmoss;
            const say = (text) => p.call('ui.toast', { text });
            await p.call('item.files.write', { path: 'index.html', text: ${org.json.JSONObject.quote(PICKED_PAGE)} });
            p.on('comments.show', (d) => say('shown ' + d.place.label + ' ' + d.place.element.selector));
            const { url } = await p.call('frames.page');
            const frame = document.createElement('iframe');
            frame.setAttribute('sandbox', 'allow-scripts');
            frame.style.cssText = 'border:0;display:block;width:100vw;height:100vh';
            frame.src = url;
            document.body.append(frame);
            await new Promise((done) => frame.addEventListener('load', done, { once: true }));
            // The page's frame takes a pick once it has started: ask until one isn't refused.
            const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
            let picking = null;
            for (let i = 0; i < 50 && !picking; i++) {
              const call = p.call('frames.pick');
              const early = await Promise.race([call.then(() => 'answered', () => 'refused'), sleep(300).then(() => 'waiting')]);
              if (early === 'refused') await sleep(200);
              else picking = call;
            }
            say('picking');
            const picked = await picking;
            say('picked ' + picked.text + ' ' + picked.selector);
            const { file, ...element } = picked;
            await p.call('comments.compose', { file, element });
            </script></body></html>
        """.trimIndent()

        /** A viewer allowed page frames: writes the page's files, shows it, relays what it reports. */
        val PAGE_VIEWER = """
            <!doctype html><html><body><script type="module">
            await window.penmoss.call('item.files.write', { path: 'index.html', text: ${org.json.JSONObject.quote(PAGE)} });
            window.penmoss.on('page.problem', (problem) => window.penmoss.call('ui.toast', { text: String(problem.message).slice(0, 190) }));
            const { url } = await window.penmoss.call('frames.page');
            const frame = document.createElement('iframe');
            frame.setAttribute('sandbox', 'allow-scripts');
            frame.src = url;
            document.body.append(frame);
            </script></body></html>
        """.trimIndent()
    }
}
