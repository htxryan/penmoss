package app.penmoss.ui.tags

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.penmoss.data.NoteStore
import app.penmoss.engine.api.AiNowAnswer
import app.penmoss.engine.api.TagChange
import app.penmoss.engine.api.TagsToDescribe
import app.penmoss.engine.notes.TagNode
import app.penmoss.engine.notes.TagTree
import app.penmoss.ui.common.SnackbarTone
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What a change said, for the snackbar: with [undo], the Mac's Undo, which says what it did. */
internal class TagSaid(val text: String, val tone: SnackbarTone, val undo: (suspend () -> String?)? = null)

/**
 * Tags' work (T10 of PEN-219): the tree and descriptions from Room, and writing, generating,
 * undoing and Generate All, in a ViewModel, so a rotation keeps a generation going and leaving
 * the screen cancels it ([scope] in tests, else the ViewModel's own). What each change says
 * comes out of [said], for the screen's snackbar.
 */
internal class TagsModel(
    private val store: NoteStore,
    private val renamer: TagRenamer,
    private val describer: TagDescriber?,
    scope: CoroutineScope? = null,
) : ViewModel() {
    private val work = scope ?: viewModelScope

    /** One Room read for both the tree and the dialogs' known tags, coalesced while a first fill writes; null until it answers. */
    private val readTags: StateFlow<List<List<String>>?> =
        store.index.observeNoteTags().conflate().distinctUntilChanged().stateIn(work, SharingStarted.WhileSubscribed(5_000), null)

    /** Every note's tags. */
    val noteTags: StateFlow<List<List<String>>> =
        readTags.map { it.orEmpty() }.stateIn(work, SharingStarted.WhileSubscribed(5_000), emptyList())

    /** The tree; null until it has been read, which is not "No tags yet". */
    val tree: StateFlow<List<TagNode>?> =
        readTags.filterNotNull().map { TagTree.build(it) }.flowOn(Dispatchers.Default)
            .stateIn(work, SharingStarted.WhileSubscribed(5_000), null)
    val descriptions: StateFlow<Map<String, String>> =
        store.settings.observeTagDescriptions().distinctUntilChanged().stateIn(work, SharingStarted.WhileSubscribed(5_000), emptyMap())

    /**
     * Every edit this phone has not sent, to any note (review S4): one that typed the old tag
     * offline is on a note no tag list here may name yet.
     */
    val unsent: StateFlow<Int> = store.index.observeUnsent().distinctUntilChanged().stateIn(work, SharingStarted.WhileSubscribed(5_000), 0)

    private val generatingNow = MutableStateFlow(setOf<String>())

    /** The tags whose description is being generated. */
    val generating: StateFlow<Set<String>> = generatingNow.asStateFlow()

    private val askingAllNow = MutableStateFlow<TagsToDescribe?>(null)

    /** What Generate All would cover, while its dialog asks. */
    val askingAll: StateFlow<TagsToDescribe?> = askingAllNow.asStateFlow()

    private val noProviderNow = MutableStateFlow(false)

    /** Choose an AI provider first: this phone has none. */
    val noProvider: StateFlow<Boolean> = noProviderNow.asStateFlow()

    private val saying = Channel<TagSaid>(Channel.UNLIMITED)

    /** What each change said, in order. */
    val said: Flow<TagSaid> = saying.receiveAsFlow()

    private fun say(text: String, tone: SnackbarTone, undo: (suspend () -> String?)? = null) {
        saying.trySend(TagSaid(text, tone, undo))
    }

    private fun description(tag: String) = descriptions.value[tag] ?: ""

    /** Writes [text] as [tag]'s description and shows it at once; false (and said) when it failed. */
    private suspend fun write(tag: String, text: String): Boolean {
        val d = describer ?: return false
        return try {
            store.settings.setTagDescriptionLocally(tag, d.setDescription(tag, text))
            d.synced()
            true
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            say("Couldn’t save the description of #$tag: ${error.message ?: "the notebook didn’t answer"}", SnackbarTone.Error)
            false
        }
    }

    /** Undo for a description changed from [before]: writes it back, and says so. */
    private fun undoTo(tag: String, before: String): suspend () -> String? =
        { if (write(tag, before)) "The description of #$tag is as it was." else null }

    /** Saves [text] as [tag]'s description (blank clears it), with Undo. */
    fun saveDescription(tag: String, text: String) {
        val before = description(tag)
        work.launch {
            if (write(tag, text)) {
                say(if (text.isBlank()) "Cleared the description of #$tag." else "Saved the description of #$tag.", SnackbarTone.Done, undoTo(tag, before))
            }
        }
    }

    /** Clears [tag]'s description, with Undo. */
    fun clearDescription(tag: String) {
        val before = description(tag)
        work.launch { if (write(tag, "")) say("Cleared the description of #$tag.", SnackbarTone.Done, undoTo(tag, before)) }
    }

    /** Generate AI Description for [tag], with Undo; without a provider, asks for one. */
    fun generate(tag: String) {
        val d = describer ?: return
        if (!d.ready) {
            noProviderNow.value = true
            return
        }
        val before = description(tag)
        generatingNow.update { it + tag }
        work.launch {
            val answer = try {
                d.generate(tag)
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                AiNowAnswer(ok = false, message = error.message ?: "The notebook didn’t answer.")
            } finally {
                generatingNow.update { it - tag }
            }
            val text = answer.text
            if (answer.ok && text != null) {
                store.settings.setTagDescriptionLocally(tag, text)
                d.synced()
                say("Wrote a description of #$tag.", SnackbarTone.Done, undoTo(tag, before))
            } else {
                say("Couldn’t generate a description of #$tag: ${answer.message ?: "the AI provider didn’t answer"}", SnackbarTone.Error)
            }
        }
    }

    /** Generate All: how many tags it covers, by core's set on the engine page, before its dialog asks. */
    fun askGenerateAll() {
        val d = describer ?: return
        if (!d.ready) {
            noProviderNow.value = true
            return
        }
        work.launch {
            askingAllNow.value = try {
                d.toDescribe()
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                say(GENERATE_ALL_FAILED, SnackbarTone.Error)
                null
            }
        }
    }

    /** Generate All, answered: the tags go to the background, and it says how many. */
    fun generateAll(replace: Boolean) {
        val d = describer ?: return
        askingAllNow.value = null
        work.launch {
            try {
                say(
                    when (val count = d.generateAll(replace)) {
                        0 -> "Nothing to describe: every tag has a description."
                        1 -> "Generating a description of 1 tag in the background."
                        else -> "Generating descriptions of $count tags in the background."
                    },
                    SnackbarTone.Info,
                )
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                say(GENERATE_ALL_FAILED, SnackbarTone.Error)
            }
        }
    }

    fun dismissGenerateAll() {
        askingAllNow.value = null
    }

    fun dismissNoProvider() {
        noProviderNow.value = false
    }

    /**
     * Asks the notebook to rename [from] in every note, naming those this phone holds; renames it
     * here at once on the notes it named (review S5), then syncs. Null once done (and said), or
     * why it failed.
     */
    suspend fun rename(from: String, to: String, merge: Boolean): String? =
        try {
            val renamed = renamer.rename(from, to, store.index.taggedIds(from))
            store.index.renameTagLocally(from, to, renamed)
            renamer.syncAfterRename()
            say(tagRenamedMessage(from, to, merge, renamed.size), SnackbarTone.Done)
            null
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            tagRenameError(error)
        }

    /** Merge Into… (PEN-216): [from] becomes [target] in every note. Null once done, or why it failed. */
    suspend fun merge(from: String, target: String): String? =
        change(TagChange(from, target)) { n -> TagChangeWords.merged(from, target, n) }

    /** Delete… (PEN-216): [tag] leaves every note. Null once done, or why it failed. */
    suspend fun delete(tag: String): String? = change(TagChange(tag, null)) { n -> TagChangeWords.deleted(tag, n) }

    /**
     * Makes [change] in every note through the notebook's page (PEN-216) and shows it here at
     * once: the notes' tags and the moved descriptions. Says [text] with the Mac's Undo, which
     * puts them back.
     */
    private suspend fun change(change: TagChange, text: (notes: Int) -> String): String? =
        try {
            val done = renamer.change(listOf(change))
            store.index.changeTagLocally(change.from, change.to, done.notes)
            for ((tag, description) in done.descriptions) store.settings.setTagDescriptionLocally(tag, description.ifBlank { null })
            renamer.syncAfterRename()
            say(text(done.notes.size), SnackbarTone.Done, done.undo?.let { id -> suspend { undoChange(id) } })
            null
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            TagChangeWords.failed(error)
        }

    private suspend fun undoChange(id: String): String =
        try {
            val back = renamer.undo(id)
            for ((tag, description) in back.descriptions) store.settings.setTagDescriptionLocally(tag, description.ifBlank { null })
            renamer.syncAfterRename()
            TagChangeWords.undone(back.notes.size)
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            "Could not undo: ${error.message ?: "the notebook didn’t answer"}"
        }

    fun syncNow() = renamer.syncNow()

    private companion object {
        /** What Generate All says when the engine page could not start it. */
        const val GENERATE_ALL_FAILED = "Couldn’t start generating. Try again once the notebook is open."
    }
}
