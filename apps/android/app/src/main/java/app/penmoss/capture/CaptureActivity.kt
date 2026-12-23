package app.penmoss.capture

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import app.penmoss.NotebookGraph
import app.penmoss.analytics.WindowEvents
import app.penmoss.editor.PickedPictures
import app.penmoss.engine.api.CaptureRequest
import app.penmoss.engine.notes.DeepLink
import app.penmoss.engine.notes.DeepLinks
import app.penmoss.graph
import app.penmoss.ui.MainActivity
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.common.followShownVariant
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Quick capture on Android (T34, A339–A341): the share sheet's target for
 * text, links and pictures, and what the Quick Settings tile and the
 * home-screen widget open. A sheet over whatever was on screen; Save stores
 * the capture on the phone (offline too) and closes, and sync sends it.
 *
 * The save belongs to the draft, not to this instance (A348): the draft's id
 * survives rotation, the save runs on the app's scope under that id, and
 * whichever sheet shows the draft when it is done closes. A sheet made again
 * mid-save shows it saving, and cannot save it a second time.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CaptureActivity : ComponentActivity() {
    private var ui by mutableStateOf(CaptureUi())
    private var draft = CaptureDraft()
    private lateinit var draftId: String

    /** The graph of a git notebook the sheet offers (A888, G8; A1040). */
    private fun graphOf(key: String?): NotebookGraph? =
        key?.let { graph.gitIfAny?.let { hub -> runCatching { hub.graph(key) }.getOrNull() } }

    /** What the person chose on this sheet (kept through rotation), or null. */
    private var pickedNotebook: String? = null
    private var picks = CapturePicks()

    /** Where it can go: each git notebook on the phone, by name (A1040). */
    private fun notebookOptions(): List<CaptureNotebook> {
        val git = runCatching { graph.git.notebooks.entries() }.getOrNull().orEmpty()
        return git.map { CaptureNotebook(it.localId, it.name) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        draftId = savedInstanceState?.getString(DRAFT) ?: UUID.randomUUID().toString()
        // A `penmoss://` link other than `penmoss://capture` itself (T40 P7, PL5): ignored.
        if (intent?.action == Intent.ACTION_VIEW && DeepLinks.parse(intent.data?.toString()) != DeepLink.Capture) {
            finish()
            return
        }
        draft = ShareIntents.draftOf(intent, packageName) { authority ->
            packageManager.resolveContentProvider(authority, 0)?.packageName
        } ?: CaptureDraft()
        ui = ui.copy(text = savedInstanceState?.getString(TEXT) ?: draft.text, pictures = draft.pictures.size)
        savedInstanceState?.let { picks = picksIn(it) }
        lifecycleScope.launch {
            // Read first: `ui` is copied once it is known, never a copy from before the read.
            val destination = graph.store.captureDestination()
            // Web clips' boxes start from Settings → Quick Capture → Links (PEN-213).
            val settings = graph.store.settingsNow().settings
            ui = ui.startedFrom(picks, destination, settings.capturePageText, settings.captureScreenshot)
        }
        // Which notebook (A888): named on the sheet, changeable; with several git notebooks and
        // no Journal notebook picked, the person chooses. Followed as notebooks come and go.
        pickedNotebook = savedInstanceState?.getString(NOTEBOOK)
        ui = ui.copy(notebook = pickedNotebook)
        lifecycleScope.launch {
            graph.git.list.collect {
                val options = notebookOptions()
                val kept = pickedNotebook?.takeIf { key -> options.any { it.key == key } }
                ui = ui.copy(
                    notebooks = options,
                    notebook = kept ?: CaptureNotebook.start(graph.git.journalPicked(), options),
                    hasNotebook = options.isNotEmpty(),
                )
            }
        }
        lifecycleScope.launch {
            // The save state of the notebook chosen: a sheet made again mid-save shows it saving.
            snapshotFlow { ui.notebook }.flatMapLatest { key -> graphOf(key)?.captures?.saveState(draftId) ?: flowOf(null) }.collect { state ->
                when (state) {
                    Captures.SaveState.Saving -> ui = ui.copy(busy = true, message = null)
                    is Captures.SaveState.Done -> if (state.saved != null) {
                        finish()
                    } else {
                        ui = ui.copy(busy = false, message = "Nothing could be saved. Check the text or pictures and try again.")
                    }
                    null -> Unit
                }
            }
        }
        setContent {
            val appearance by graph.appearance.collectAsStateWithLifecycle()
            val dark = appearance.isDark(isSystemInDarkTheme())
            // The bars over the sheet follow the variant shown, as the app's do (A414).
            LaunchedEffect(dark) { followShownVariant(dark) }
            PenmossTheme(appearance, dark) {
                CaptureScreen(
                    ui = ui,
                    onText = ::edit,
                    onDestination = { pick(picks.copy(destination = it)) },
                    onNotebook = {
                        pickedNotebook = it
                        ui = ui.copy(notebook = it, message = null)
                    },
                    onSave = ::save,
                    onPageText = { pick(picks.copy(pageText = it)) },
                    onScreenshot = { pick(picks.copy(screenshot = it)) },
                    onCancel = ::cancel,
                    onKeepEditing = { ui = ui.copy(discarding = false) },
                    onDiscard = ::finish,
                    onOpenApp = {
                        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        finish()
                    },
                )
            }
        }
        // Its size, once laid out (PEN-174); a rotation makes the sheet again, and its new size records once.
        WindowEvents.attach(this, "capture")
    }

    /** The person chose something: shown, and kept should Settings be read only after. */
    private fun pick(chosen: CapturePicks) {
        picks = chosen
        ui = ui.startedFrom(chosen, ui.destination, ui.pageText, ui.screenshot)
    }

    private fun picksIn(saved: Bundle) = CapturePicks(
        destination = saved.getString(DESTINATION),
        pageText = if (saved.containsKey(PAGE_TEXT)) saved.getBoolean(PAGE_TEXT) else null,
        screenshot = if (saved.containsKey(SCREENSHOT)) saved.getBoolean(SCREENSHOT) else null,
    )

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(DRAFT, draftId)
        outState.putString(TEXT, ui.text)
        outState.putString(DESTINATION, picks.destination)
        outState.putString(NOTEBOOK, ui.notebook)
        picks.pageText?.let { outState.putBoolean(PAGE_TEXT, it) }
        picks.screenshot?.let { outState.putBoolean(SCREENSHOT, it) }
    }

    /**
     * Cancel, Back or a tap outside (A528): text typed or changed here is thrown away only once
     * confirmed. What another app shared, untouched, can be shared again, so it goes at once.
     */
    private fun cancel() {
        if (!ui.busy && ui.text.isNotBlank() && ui.text != draft.text) ui = ui.copy(discarding = true) else finish()
    }

    /** The text as typed or pasted, cut at what a capture may hold (A347). */
    private fun edit(text: String) {
        val kept = Utf8.cut(text, ShareIntents.MAX_TEXT)
        ui = ui.copy(text = kept, message = if (kept.length < text.length) TOO_LONG else null)
    }

    private fun save() {
        if (ui.busy) return
        val text = ui.text
        val destination = ui.destination
        // A web clip (PEN-213): its page is saved when the capture is sent, offline included.
        val clip = ui.link?.takeIf { ui.clipping }?.let { Captures.Clip(it, ui.pageText, ui.screenshot) }
        val uris = draft.pictures
        val name = ui.notebooks.firstOrNull { it.key == ui.notebook }?.name
        val graph = graphOf(ui.notebook) ?: return
        val named = ui.notebooks.size > 1
        val resolver = applicationContext.contentResolver
        val app = applicationContext
        // The app's scope: the capture is stored even if this sheet is gone by then, and a
        // failure is reported (A1467).
        graph.device.launchReporting(Dispatchers.Main.immediate) {
            // Each picture read only when the one before is stored (A348).
            val sources = uris.map { uri -> suspend { withContext(Dispatchers.IO) { PickedPictures.read(resolver, uri) } } }
            val saved = graph.captures.saveDraft(draftId, text, sources, destination, clip) ?: return@launchReporting
            val into = if (named && name != null) " in $name" else ""
            val where = when {
                clip != null -> "Saving the page as a new note in Inbox$into"
                saved.destination == CaptureRequest.INBOX -> "Saved as a new note in Inbox$into"
                else -> "Saved to today’s note$into"
            }
            val unread = saved.refusedPictures
            val pictures = if (unread > 0) " ${if (unread == 1) "A picture" else "$unread pictures"} could not be read." else ""
            val cut = if (saved.cut) " It was too long, so its end was cut." else ""
            // The one Toast left (A1535): the sheet closes once this is saved, and Penmoss may not be
            // open at all (a share from Chrome, the tile, the widget), so no screen of ours is
            // there to hold a snackbar. A Toast shows over whatever app is in front.
            Toast.makeText(app, "$where.$pictures$cut", Toast.LENGTH_SHORT).show()
        }
    }

    private companion object {
        const val DRAFT = "draft"
        const val TEXT = "text"
        const val DESTINATION = "destination"
        const val NOTEBOOK = "notebook"
        const val PAGE_TEXT = "pageText"
        const val SCREENSHOT = "screenshot"
        const val TOO_LONG = "That is more than a capture can hold, so the end is cut."
    }
}
