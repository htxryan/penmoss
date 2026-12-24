package app.penmoss.ui.common

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect

/** The words in a field that saves when it is left ([rememberTypedText]). */
@Stable
class TypedText internal constructor(
    private val words: MutableState<String>,
    private val typing: MutableState<Boolean>,
    private val saved: () -> String,
    private val onSave: (String) -> Unit,
    private val reads: (String) -> Boolean,
) {
    val text: String get() = words.value

    fun type(text: String) {
        words.value = text
        typing.value = true
    }

    /** Done, the field left, its sheet closed or the app left: saves what was typed, once. */
    fun save() {
        if (!typing.value) return
        typing.value = false
        val typed = words.value
        if (typed.trim() == saved()) return
        onSave(typed)
        if (!reads(typed)) words.value = saved()
    }

    internal fun follow(saved: String) {
        if (!typing.value) words.value = saved
    }
}

/**
 * What is typed in the field of [key] over its [saved] value, for a field that saves when it is
 * left (A2034). A value that arrives while someone types (a sync, AI Descriptions) never replaces
 * their words, as on the Mac, and closing the sheet or leaving the app saves
 * them as leaving the field does. Words that [reads] says can't be the field's value go back to
 * the saved one once [onSave] has refused them (A2042).
 */
@Composable
fun rememberTypedText(key: Any?, saved: String, reads: (String) -> Boolean = { true }, onSave: (String) -> Unit): TypedText {
    val words = remember(key) { mutableStateOf(saved) }
    val typing = remember(key) { mutableStateOf(false) }
    val held by rememberUpdatedState(saved)
    val keep by rememberUpdatedState(onSave)
    val typed = remember(words, typing) { TypedText(words, typing, { held }, { keep(it) }, reads) }
    LaunchedEffect(typed, saved) { typed.follow(saved) }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { typed.save() }
    DisposableEffect(typed) { onDispose { typed.save() } }
    return typed
}

private val NUMBER = Regex("""[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?""")

/** The number [text] says, as core reads one: never Kotlin's “5f” or “NaN”, and null for “5e” or “4,5”. */
internal fun typedNumber(text: String): Double? = text.trim().takeIf(NUMBER::matches)?.toDouble()?.takeIf { it.isFinite() }
