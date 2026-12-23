package app.penmoss.ui.common

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.onEach

/** What a screen's flows last gave, for as long as the screen is on the back stack. */
internal class KeptValues : ViewModel() {
    private val values = HashMap<List<Any?>, Any?>()

    fun get(key: List<Any?>): Any? = values[key]

    fun put(key: List<Any?>, value: Any?) {
        values[key] = value
    }
}

/**
 * [flow]'s latest value, null until its first. A screen under another leaves the composition, so a
 * plain `collectAsState` starts from its initial value again on the way back: the list was empty for
 * a moment, said so ("No notes yet"), and lost its place, since a list with no rows has nowhere to
 * scroll to. Here the last value is kept beside the screen's back stack entry, under [name] and
 * [keys], so the first frame on the way back is the screen as it was left; the flow then brings it
 * up to date. A null value is a screen still reading: show neither rows nor an empty message.
 */
@Composable
internal fun <T : Any> collectKept(name: String, vararg keys: Any?, flow: () -> Flow<T>): State<T?> {
    val kept = viewModel { KeptValues() }
    val key = listOf(name, *keys)
    val upstream = remember(kept, key) { flow().onEach { kept.put(key, it) } }
    @Suppress("UNCHECKED_CAST")
    return upstream.collectAsStateWithLifecycle(kept.get(key) as T?)
}
