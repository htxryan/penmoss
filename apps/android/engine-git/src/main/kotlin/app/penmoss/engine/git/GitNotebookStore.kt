package app.penmoss.engine.git

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList

/** One note the phone's owner confirmed deleting for good, and when (epoch ms). */
@Serializable
data class PurgeConfirmation(val id: String, val at: Long)

/** What `git-notebooks.json` keeps of each notebook on this phone (A856): never a secret. */
@Serializable
data class GitNotebookEntry(
    /** This phone's own id for the clone (its folder); not the notebook's. */
    val localId: String,
    /** The notebook's id (`.penmoss/notebook.json`): its engine store and Room database. */
    val notebookId: String,
    val name: String,
    /**
     * The salt of the notebook's derived ids (A820): `notebook.json`'s own (`""` for the notebook
     * imported from the personal workspace, A1021), else its id. Null until read from the clone,
     * for a notebook added before this was kept ([GitNotebooks.salt]).
     */
    val salt: String? = null,
    /** This phone makes the notebook: the target held none when it was added. */
    val create: Boolean = false,
    val remote: String,
    val branch: String = "main",
    /** '' or a directory such as `docs/notes` (no slashes at the ends). */
    val dir: String = "",
    /** A1013: push 12 s after edits settle and pull every minute while the app is visible. */
    val pushDelayS: Int = GitCadence.PUSH_DELAY_S,
    val pullEveryMin: Int = GitCadence.PULL_EVERY_MIN,
    /** Background syncs only on an unmetered network (G8). */
    val wifiOnly: Boolean = false,
    /** The user name sent with a token (github.com needs none). */
    val tokenUser: String? = null,
    val added: Long = 0,
    // A registry from before D51 may hold `confirmed`, a sealed confirmation that the repository
    // is private: it is read past (ignoreUnknownKeys) and gone from the next write (A1090).
    /** Notes the owner confirmed deleting for good whose purge has not landed yet (A855). */
    val purges: List<PurgeConfirmation> = emptyList(),
    /**
     * Copies withheld from the push the owner confirmed keeping and syncing (A886), each bound to
     * its copy and spent once its push lands: only these may a commit add although their original
     * is deleted for good at head.
     */
    val keeps: List<PurgeConfirmation> = emptyList(),
    /** Every commit from this phone is signed with its key (#172, A921), or none is made. */
    val signCommits: Boolean = false,
    /** This notebook's own commit name and email (#170 F6), over Commits from this phone's. */
    val authorName: String? = null,
    val authorEmail: String? = null,
    /**
     * The GitHub account its token belongs to (PEN-399): with no own identity, commits go as its
     * no-reply address, over Commits from this phone's.
     */
    val githubId: Long? = null,
    val githubLogin: String? = null,
    val githubName: String? = null,
) {
    val github: GitHubAccount? get() = GitHubAccount.of(githubId, githubLogin, githubName)
}

@Serializable
internal data class Registry(
    /** A registry with none is from before version 2. */
    val version: Int = 1,
    val notebooks: List<GitNotebookEntry> = emptyList(),
)

/**
 * The sync cadence (A1013): git notebooks push 12 s after edits settle and pull every minute while
 * the app is visible, as on the Mac. Notebooks still on the old defaults (60 s and 2 min, A825)
 * move to the new ones once, when the registry is first read in version 2; a notebook set to
 * anything else keeps its values.
 */
object GitCadence {
    const val PUSH_DELAY_S = 12
    const val PULL_EVERY_MIN = 1

    /** The defaults before A1013. */
    const val OLD_PUSH_DELAY_S = 60
    const val OLD_PULL_EVERY_MIN = 2

    /** Version 2: the cadence migrated (A1013). */
    const val REGISTRY_VERSION = 2

    /** An entry of a registry before version 2, with the old defaults moved to the new. */
    fun migrated(entry: GitNotebookEntry): GitNotebookEntry =
        if (entry.pushDelayS == OLD_PUSH_DELAY_S && entry.pullEveryMin == OLD_PULL_EVERY_MIN) {
            entry.copy(pushDelayS = PUSH_DELAY_S, pullEveryMin = PULL_EVERY_MIN)
        } else {
            entry
        }
}

/** What Settings shows of a notebook: never its token. */
data class GitNotebookView(
    val localId: String,
    val notebookId: String,
    val name: String,
    val create: Boolean,
    val remote: String,
    /** `github.com/owner/repo`, or a path on this phone. */
    val repository: String,
    val host: String,
    val branch: String,
    val dir: String,
    val pushDelayS: Int,
    val pullEveryMin: Int,
    val wifiOnly: Boolean,
    val hasToken: Boolean,
    /** Sign commits (#172, A921). */
    val signCommits: Boolean = false,
    /** This notebook's own commit identity (#170 F6), or null for Commits from this phone's. */
    val author: GitIdentity? = null,
    /** Who it commits as without its own (PEN-399): its GitHub account's no-reply address, once known. */
    val github: GitIdentity? = null,
)

/** A refusal from the phone's own checks (or git's), shown as it is: a code and plain words. */
class GitRefusal(
    val code: String,
    message: String,
    val hostMessage: String? = null,
    cause: Throwable? = null,
) : Exception(message, cause)

/** Seals with the Keystore's key (`KeystoreSecretBox`); null when it cannot (nothing is kept then). */
interface SecretSeal {
    fun seal(plain: String): String?

    fun unseal(sealed: String): String?
}

sealed interface AddResult {
    data class Added(val notebook: GitNotebookView, val created: Boolean) : AddResult

    data object NeedsName : AddResult
}

/**
 * Atomic on-disk registry (`git-notebooks.json`) and Keystore-sealed secrets (`git-secrets.json`)
 * for git notebooks on this phone (A856, PEN-292).
 */
internal class GitNotebookStore(
    private val dir: File,
    private val seal: SecretSeal,
    private val identity: () -> GitIdentity,
) {
    private val registryFile = File(dir, "git-notebooks.json")
    private val secretsFile = File(dir, "git-secrets.json")
    private val changes = Mutex()
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = false }
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    /**
     * The registry as last read or written (PEN-292): only this class writes the file, so after
     * the first read every [entries], [entry] and [list] answers from memory, never the disk, and
     * Compose may ask on the main thread. [warm] makes that first read off the main thread.
     */
    @Volatile
    private var registry: Registry? = null

    fun onChange(listener: () -> Unit) {
        listeners += listener
    }

    fun changed() = listeners.forEach { runCatching { it() } }

    fun cloneDir(localId: String): File = File(dir, "git/$localId")

    fun readRegistry(): Registry = registry ?: synchronized(this) { registry ?: loadRegistry().also { registry = it } }

    /** Reads the registry from disk once, so later reads on the main thread touch no file (PEN-292). */
    fun warm() {
        readRegistry()
    }

    private fun loadRegistry(): Registry = try {
        val parsed = json.decodeFromString(Registry.serializer(), registryFile.readText())
        // Before version 2, the old default cadence is the new one (A1013).
        val notebooks = if (parsed.version < GitCadence.REGISTRY_VERSION) parsed.notebooks.map(GitCadence::migrated) else parsed.notebooks
        valid(Registry(GitCadence.REGISTRY_VERSION, notebooks)).also { read ->
            // A registry written before version 2 is written again in version 2, its old default
            // cadences moved to the new ones (A1013), so a notebook set to 60 s and 2 min keeps them.
            if (parsed.version < GitCadence.REGISTRY_VERSION) runCatching { writeAtomic(registryFile, json.encodeToString(Registry.serializer(), read)) }
        }
    } catch (_: IOException) {
        Registry(GitCadence.REGISTRY_VERSION)
    } catch (_: SerializationException) {
        Registry(GitCadence.REGISTRY_VERSION)
    } catch (_: IllegalArgumentException) {
        Registry(GitCadence.REGISTRY_VERSION)
    }

    /** [registry] with only the entries whose ids are well formed, as every read gives it. */
    private fun valid(registry: Registry): Registry =
        Registry(
            GitCadence.REGISTRY_VERSION,
            registry.notebooks.filter {
                LOCAL_ID.matches(it.localId) &&
                    NOTEBOOK_ID.matches(it.notebookId) &&
                    it.purges.all { p -> GitNotebooks.NOTE_ID.matches(p.id) } &&
                    it.keeps.all { k -> GitNotebooks.NOTE_ID.matches(k.id) }
            },
        )

    private fun writeAtomic(file: File, text: String) {
        dir.mkdirs()
        val temporary = File(dir, "${file.name}.${System.nanoTime()}.tmp")
        temporary.writeText(text)
        if (!temporary.renameTo(file)) {
            temporary.delete()
            throw GitRefusal("storage", "Penmoss could not save the git notebooks on this phone.")
        }
    }

    /** Written whole and renamed over, off the main thread (PEN-292). */
    suspend fun change(edit: (Registry) -> Registry) = changes.withLock {
        withContext(Dispatchers.IO) { write(edit) }
    }

    private fun write(edit: (Registry) -> Registry) {
        val next = edit(readRegistry())
        writeAtomic(registryFile, json.encodeToString(Registry.serializer(), next))
        registry = valid(next)
        changed()
    }

    fun readSecrets(): Map<String, String> = try {
        (Json.parseToJsonElement(secretsFile.readText()) as JsonObject).mapNotNull { (key, value) -> value.text()?.let { key to it } }.toMap()
    } catch (_: IOException) {
        emptyMap()
    } catch (_: SerializationException) {
        emptyMap()
    } catch (_: IllegalArgumentException) {
        emptyMap()
    } catch (_: ClassCastException) {
        emptyMap()
    }

    fun secret(key: String): String? = readSecrets()[key]?.let { runCatching { seal.unseal(it) }.getOrNull() }

    suspend fun setSecret(key: String, plain: String?): Boolean = changes.withLock {
        withContext(Dispatchers.IO) { writeSecret(key, plain) }
    }

    private fun writeSecret(key: String, plain: String?): Boolean {
        val secrets = readSecrets().toMutableMap()
        if (plain == null) {
            secrets.remove(key)
        } else {
            secrets[key] = seal.seal(plain) ?: return false
        }
        writeAtomic(secretsFile, JsonObject(secrets.mapValues { JsonPrimitive(it.value) }).toString())
        return true
    }

    fun token(entry: GitNotebookEntry): String? = secret("token:${entry.localId}")

    fun hasToken(localId: String): Boolean = "token:$localId" in readSecrets()

    fun tokenIs(localId: String, candidate: String): Boolean = entry(localId)?.let { token(it) == candidate } == true

    fun entry(localId: String): GitNotebookEntry? =
        if (!LOCAL_ID.matches(localId)) null else readRegistry().notebooks.firstOrNull { it.localId == localId }

    fun entries(): List<GitNotebookEntry> = readRegistry().notebooks

    fun list(): List<GitNotebookView> {
        val secrets = readSecrets()
        return readRegistry().notebooks.map { view(it, "token:${it.localId}" in secrets) }
    }

    fun view(entry: GitNotebookEntry, hasToken: Boolean): GitNotebookView = GitNotebookView(
        localId = entry.localId,
        notebookId = entry.notebookId,
        name = entry.name,
        create = entry.create,
        remote = GitRemotes.redact(entry.remote),
        repository = GitRemotes.repositoryName(entry.remote),
        host = GitRemotes.hostOf(entry.remote) ?: "this phone",
        branch = entry.branch,
        dir = entry.dir,
        pushDelayS = entry.pushDelayS,
        pullEveryMin = entry.pullEveryMin,
        wifiOnly = entry.wifiOnly,
        signCommits = entry.signCommits,
        author = entry.authorEmail?.let { GitIdentity(entry.authorName ?: identity().name, it) },
        hasToken = hasToken,
        github = entry.github?.identity,
    )

    companion object {
        internal val LOCAL_ID = Regex("^[0-9A-HJKMNP-TV-Z]{26}$")
        internal val NOTEBOOK_ID = Regex("^[0-9A-Z]{26}$")
    }
}
