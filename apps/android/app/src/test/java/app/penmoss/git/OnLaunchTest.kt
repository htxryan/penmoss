package app.penmoss.git

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.data.NoteEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import kotlinx.coroutines.runBlocking

/** On Launch and the Homepage (PEN-372): what a cold start opens, and what this phone keeps. */
@RunWith(AndroidJUnit4::class)
class OnLaunchTest {
    private val present = listOf("journal", "work")
    private val notes = mapOf(
        "work" to "home" to NoteEntity("home", title = "Plan"),
        "work" to "trashed" to NoteEntity("trashed", title = "Old", deleted = true),
        "journal" to "blank" to NoteEntity("blank"),
        "journal" to "written" to NoteEntity("written", title = "Thoughts", excerpt = "Some words"),
    )

    private fun step(choice: OnLaunch, homepage: Homepage? = null, last: LastPlace? = null, journal: String? = "journal") = runBlocking {
        launchStep(choice, present, journal, homepage, last) { localId, id -> notes[localId to id] }
    }

    @Test
    fun lastSessionIsTheDefaultAndTodayIsTheJournalNotebooks() {
        assertEquals(OnLaunch.RESTORE, OnLaunch.of(null))
        assertEquals(OnLaunch.RESTORE, OnLaunch.of("somewhere"))
        assertEquals(listOf("Last Session", "Today’s Note", "Homepage", "New Note"), OnLaunch.entries.map { it.label })
        assertEquals(LaunchStep.Restore, step(OnLaunch.RESTORE))
        assertEquals(LaunchStep.Today("journal"), step(OnLaunch.TODAY))
        // A Journal notebook no longer on the phone: the first that is.
        assertEquals(LaunchStep.Today("journal"), step(OnLaunch.TODAY, journal = "gone"))
        assertEquals(LaunchStep.New("journal"), step(OnLaunch.NEW))
    }

    @Test
    fun theHomepageOpensWhileItIsThereElseLastSession() {
        assertEquals(LaunchStep.Note("work", "home"), step(OnLaunch.HOMEPAGE, Homepage("work", "home")))
        assertEquals(LaunchStep.Restore, step(OnLaunch.HOMEPAGE))
        // In Trash, gone, or in a notebook no longer on the phone.
        assertEquals(LaunchStep.Restore, step(OnLaunch.HOMEPAGE, Homepage("work", "trashed")))
        assertEquals(LaunchStep.Restore, step(OnLaunch.HOMEPAGE, Homepage("work", "nowhere")))
        assertEquals(LaunchStep.Restore, step(OnLaunch.HOMEPAGE, Homepage("removed", "home")))
    }

    @Test
    fun newNoteOpensTheBlankNoteLeftLastTimeInsteadOfAnother() {
        assertEquals(LaunchStep.Restore, step(OnLaunch.NEW, last = LastPlace("journal", LastPlace.Kind.NOTE, "blank")))
        assertEquals(LaunchStep.New("journal"), step(OnLaunch.NEW, last = LastPlace("journal", LastPlace.Kind.NOTE, "written")))
        assertEquals(LaunchStep.New("journal"), step(OnLaunch.NEW, last = LastPlace("journal", LastPlace.Kind.NOTES)))
    }

    @Test
    fun theChoiceAndTheHomepageAreKeptOnThisPhone() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assertEquals(OnLaunch.RESTORE, LaunchPrefs.choice(context))
        assertNull(LaunchPrefs.homepage(context))
        assertEquals("This is your Homepage now. Settings → Note → On Launch can open it at launch.", setAsHomepage(context, "work", "home"))
        assertEquals(Homepage("work", "home"), LaunchPrefs.homepage(context))
        LaunchPrefs.setChoice(context, OnLaunch.HOMEPAGE)
        assertEquals(OnLaunch.HOMEPAGE, LaunchPrefs.choice(context))
        assertEquals("This is your Homepage now: Penmoss opens it at launch.", setAsHomepage(context, "journal", "written"))
        assertEquals(Homepage("journal", "written"), LaunchPrefs.homepage(context))
        LaunchPrefs.setHomepage(context, null)
        assertNull(LaunchPrefs.homepage(context))
    }
}
