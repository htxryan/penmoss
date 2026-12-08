package app.penmoss.ui

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * What the app's one activity shows (PEN-293, A1806): the notebooks opened in it, the last on top,
 * and All Notebooks over them while it is open. Opening a notebook brings it to the top (once, never
 * twice) and puts All Notebooks away; Back from a notebook's first screen goes to the one opened
 * before it. Each notebook keeps its own inbox of links and launcher shortcuts for its screens.
 */
class NotebookStack(initial: List<Shown> = emptyList()) {
    /** One screen of the stack: a notebook's screens, or All Notebooks (the first run with none). */
    sealed interface Shown {
        val key: String

        data class Notebook(val localId: String) : Shown {
            override val key: String get() = "notebook:$localId"
        }

        data object Home : Shown {
            override val key: String get() = "home"
        }
    }

    private val entries = MutableStateFlow(initial.distinct())
    private val inboxes = mutableMapOf<String, DeepLinkInbox>()

    /** The stack, bottom first; empty until the app has decided where to open. */
    val shown: StateFlow<List<Shown>> = entries.asStateFlow()

    val top: Shown? get() = entries.value.lastOrNull()

    /** The notebook in front, or null while All Notebooks (or nothing) shows. */
    val front: String? get() = (top as? Shown.Notebook)?.localId

    /** Whether Back has an earlier screen to go to here, before leaving the app. */
    val canGoBack: Boolean get() = entries.value.size > 1

    /** The links and launcher shortcuts waiting for [localId]'s screens. */
    fun inbox(localId: String): DeepLinkInbox = inboxes.getOrPut(localId) { DeepLinkInbox() }

    /** Brings [localId]'s screens to the front, All Notebooks put away. */
    fun open(localId: String) {
        val notebook = Shown.Notebook(localId)
        entries.value = entries.value.filter { it != notebook && it != Shown.Home } + notebook
    }

    /** All Notebooks, over whatever is open. */
    fun openHome() {
        entries.value = entries.value.filter { it != Shown.Home } + Shown.Home
    }

    /** Back from the top screen's first page: true when there was a screen under it to show. */
    fun back(): Boolean {
        val now = entries.value
        if (now.size <= 1) return false
        entries.value = now.dropLast(1)
        return true
    }

    /**
     * Keeps only notebooks still on this phone ([present]): a removed one's screens go, and with
     * none left All Notebooks shows. Returns the screens that went, so their state can be dropped.
     */
    fun keepOnly(present: Set<String>): List<Shown> {
        val now = entries.value
        if (now.isEmpty()) return emptyList()
        val gone = now.filter { it is Shown.Notebook && it.localId !in present }
        if (gone.isEmpty()) return emptyList()
        gone.forEach { inboxes.remove((it as Shown.Notebook).localId) }
        entries.value = (now - gone.toSet()).ifEmpty { listOf(Shown.Home) }
        return gone
    }

    /** The stack as saved with the activity's state. */
    fun save(): ArrayList<String> = ArrayList(entries.value.map { it.key })

    companion object {
        /** A stack saved by [save]. */
        fun restore(saved: List<String>?): NotebookStack = NotebookStack(
            saved.orEmpty().mapNotNull { key ->
                when {
                    key == Shown.Home.key -> Shown.Home
                    key.startsWith("notebook:") -> Shown.Notebook(key.removePrefix("notebook:"))
                    else -> null
                }
            },
        )
    }
}
