package app.penmoss.git

import android.content.Context
import app.penmoss.data.NoteEntity

/**
 * On Launch and the Homepage (PEN-372), as the Mac's and the web's (`on-launch.ts`): what a cold
 * start from the launcher opens on this phone. Last Session, the default, is where the app was
 * left (A1624); Today's Note is the Journal notebook's (A827); the Homepage is a note, base or
 * page chosen from its ⋮ menu; New Note is a new note in the Journal notebook. A link or a
 * shortcut still wins. Kept on this phone only, never synced: the phone and the Mac can start
 * differently.
 */
enum class OnLaunch(val value: String, val label: String) {
    RESTORE("restore", "Last Session"),
    TODAY("today", "Today’s Note"),
    HOMEPAGE("homepage", "Homepage"),
    NEW("new", "New Note");

    companion object {
        /** The choice [value] names; Last Session for anything else. */
        fun of(value: String?): OnLaunch = entries.firstOrNull { it.value == value } ?: RESTORE
    }
}

/** The Homepage: a note (a base, a page) in a notebook on this phone. */
data class Homepage(val localId: String, val noteId: String)

/** What a cold start opens. */
sealed interface LaunchStep {
    /** Where the app was left (A1624), else the primary notebook's notes list (A1608). */
    data object Restore : LaunchStep

    /** Today's note in [localId], the Journal notebook. */
    data class Today(val localId: String) : LaunchStep

    /** A new note in [localId], the Journal notebook. */
    data class New(val localId: String) : LaunchStep

    /** The Homepage. */
    data class Note(val localId: String, val noteId: String) : LaunchStep
}

/** Whether [note] is there to open: not in Trash, not deleted for good. */
fun listedNote(note: NoteEntity?): Boolean = note != null && !note.deleted && !note.gone

/** Whether [note] has no title and no text: a new note left as it was made. */
fun blankNote(note: NoteEntity?): Boolean = listedNote(note) && note!!.title.isBlank() && note.excerpt.isBlank()

/**
 * The step a cold start takes for [choice], with the notebooks on the phone ([present], the
 * Journal notebook [journal] first when it is one of them). A Homepage no notebook here holds, or
 * in Trash, is Last Session; New Note opens the place last left again while it is a blank note,
 * so launches don't leave a trail of empty notes.
 */
suspend fun launchStep(
    choice: OnLaunch,
    present: List<String>,
    journal: String?,
    homepage: Homepage?,
    last: LastPlace?,
    note: suspend (localId: String, noteId: String) -> NoteEntity?,
): LaunchStep {
    val primary = journal?.takeIf { it in present } ?: present.firstOrNull() ?: return LaunchStep.Restore
    return when (choice) {
        OnLaunch.RESTORE -> LaunchStep.Restore
        OnLaunch.TODAY -> LaunchStep.Today(primary)
        OnLaunch.HOMEPAGE -> homepage
            ?.takeIf { it.localId in present && listedNote(note(it.localId, it.noteId)) }
            ?.let { LaunchStep.Note(it.localId, it.noteId) }
            ?: LaunchStep.Restore
        OnLaunch.NEW -> {
            val left = last?.takeIf { it.kind == LastPlace.Kind.NOTE && it.localId in present && it.id != null }
            if (left != null && blankNote(note(left.localId, left.id!!))) LaunchStep.Restore else LaunchStep.New(primary)
        }
    }
}

/** On Launch's choice and the Homepage, on this phone ([OnLaunch]). */
object LaunchPrefs {
    private const val FILE = "penmoss-on-launch"
    private const val CHOICE = "choice"
    private const val HOME_NOTEBOOK = "homepageNotebook"
    private const val HOME_NOTE = "homepageNote"

    private fun prefs(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun choice(context: Context): OnLaunch = OnLaunch.of(prefs(context).getString(CHOICE, null))

    fun setChoice(context: Context, choice: OnLaunch) {
        prefs(context).edit().putString(CHOICE, choice.value).apply()
    }

    fun homepage(context: Context): Homepage? {
        val prefs = prefs(context)
        val notebook = prefs.getString(HOME_NOTEBOOK, null) ?: return null
        val note = prefs.getString(HOME_NOTE, null) ?: return null
        return Homepage(notebook, note)
    }

    fun setHomepage(context: Context, homepage: Homepage?) {
        prefs(context).edit().apply {
            if (homepage == null) remove(HOME_NOTEBOOK).remove(HOME_NOTE)
            else putString(HOME_NOTEBOOK, homepage.localId).putString(HOME_NOTE, homepage.noteId)
        }.apply()
    }
}

/** Set as Homepage (PEN-372), a note's, a base's or a page's ⋮: what it says, as the Mac's toast. */
fun setAsHomepage(context: Context, localId: String, noteId: String): String {
    LaunchPrefs.setHomepage(context, Homepage(localId, noteId))
    return if (LaunchPrefs.choice(context) == OnLaunch.HOMEPAGE) "This is your Homepage now: Penmoss opens it at launch."
    else "This is your Homepage now. Settings → Note → On Launch can open it at launch."
}
