package app.penmoss.git

import android.content.SharedPreferences
import androidx.core.content.edit
import app.penmoss.analytics.SettingEvents
import app.penmoss.engine.git.CommitKeyStore
import app.penmoss.engine.git.CommitKeyType
import app.penmoss.engine.git.GitIdentity
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.engine.git.GitNotebooks
import app.penmoss.engine.git.GitRefusal
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Commit identity and commit-signing keys on this phone (A825, #170 F6, #172 A921): device-wide
 * author preferences, per-notebook author/signing overrides, and Keystore signing key management.
 */
internal class GitCommitIdentity(
    private val prefs: SharedPreferences,
    private val label: String,
    private val notebooks: GitNotebooks,
    private val signingKeys: CommitKeyStore?,
    private val refreshOffMain: suspend () -> Unit,
) {
    /** Who commits from this phone (A825): Settings → Git notebooks, or the device's name. */
    fun identity(): GitIdentity {
        val name = prefs.getString(NAME, null)?.trim().orEmpty()
        val email = prefs.getString(EMAIL, null)?.trim().orEmpty()
        return if (name.isNotEmpty() && email.isNotEmpty()) GitIdentity(name, email) else GitIdentity.fallback(label)
    }

    fun identitySet(): Pair<String, String> =
        prefs.getString(NAME, "").orEmpty() to prefs.getString(EMAIL, "").orEmpty()

    fun setIdentity(name: String, email: String) {
        val cleanName = name.trim().take(200)
        val cleanEmail = email.trim().take(200)
        require(cleanEmail.isEmpty() || EMAIL_SHAPE.matches(cleanEmail)) { "That is not an email address git takes." }
        require(cleanName.none { it.isISOControl() || it == '<' || it == '>' }) { "A name can't hold < or >." }
        prefs.edit {
            putString(NAME, cleanName)
            putString(EMAIL, cleanEmail)
        }
    }

    /** Sign commits, per notebook (#172, A921): on makes this phone's key first if it has none. */
    suspend fun setSignCommits(localId: String, on: Boolean) {
        notebooks.setSignCommits(localId, on)
        // Once the write succeeded (PEN-175): a key that could not be made records nothing.
        SettingEvents.recordValue("git.signCommits", on)
        refreshOffMain()
    }

    /** This notebook's own commit name and email (#170 F6); null for both is this phone's. */
    suspend fun setAuthor(localId: String, name: String?, email: String?): GitNotebookView {
        val view = notebooks.setAuthor(localId, name, email)
        refreshOffMain()
        return view
    }

    /** This phone's signing key as last read, so a screen shows it at once; null until [signingKey] has read it. */
    @Volatile
    var signingKeyKnown: String? = null
        private set

    /** This phone's signing key line, read from the Keystore off the main thread (PEN-292). */
    suspend fun signingKey(): String? = withContext(Dispatchers.IO) {
        notebooks.signingKeyLine(label).also { signingKeyKnown = it }
    }

    /**
     * Makes a new signing key of [type], replacing this phone's: commits are signed with it from
     * now on. A kind the Keystore cannot make is refused, and the key before it stays.
     */
    suspend fun newSigningKey(type: CommitKeyType = CommitKeyType.P256) {
        val keys = signingKeys ?: throw GitRefusal("signing", "Sync stopped: signing. This phone cannot keep a signing key.")
        withContext(Dispatchers.IO) { keys.create(type) }
        refreshOffMain()
    }

    companion object {
        private const val NAME = "identity.name"
        private const val EMAIL = "identity.email"
        private val EMAIL_SHAPE = Regex("^[^\\s<>@]+@[^\\s<>@]+$")
    }
}
