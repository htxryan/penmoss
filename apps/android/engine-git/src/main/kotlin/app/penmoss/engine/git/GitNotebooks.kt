package app.penmoss.engine.git

import app.penmoss.engine.attempt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.security.SecureRandom

private data class ValidatedAdd(
    val remote: String,
    val branch: String,
    val dirName: String,
    val name: String?,
    val token: String?,
)

private data class RemoteNotebook(
    val notebookId: String,
    val name: String,
    val salt: String,
    val create: Boolean,
)

/**
 * Git notebooks on this phone (T50 G7, A856, A876): the registry ([GitNotebookStore]), the owner
 * checks ([GitOwnerChecks]), and the JGit host ops ([GitHostOps]), as the Mac's main process keeps
 * them (`apps/desktop/src/git-notebooks.ts`), for the engine pages, which it trusts no more than
 * the Mac trusts its page:
 *
 * - nobody is asked whether the repository is private (D61);
 * - the clone refuses a config rewrite before any credential is handed over (`JGitTransport`);
 * - a commit may delete a note for good only when this phone's owner confirmed that note in the
 *   last 10 minutes, never takes back a landed purge, and never shrinks a log (the guard, A876);
 * - the token and the writer's secret are sealed with the Keystore; nothing secret is in plain text.
 */
class GitNotebooks(
    private val dir: File,
    seal: SecretSeal,
    owner: OwnerConfirm,
    guard: GitGuard,
    /** Who commits from this phone (Settings → Git notebooks; A825). */
    private val identity: () -> GitIdentity,
    private val now: () -> Long = System::currentTimeMillis,
    private val timeoutSeconds: Int = 30,
    private val maxStoreBytes: Long = 20L * 1024 * 1024,
    /** This phone's commit-signing key (#172, A921); null where none can be kept. */
    private val signingKeys: CommitKeyStore? = null,
    /**
     * The GitHub account a notebook's remote and token push as (`GET /user`, PEN-399): null for
     * another host or without a token. Absent, none is asked.
     */
    githubAccount: (suspend (remote: String, token: String?) -> GitHubAccount?)? = null,
) {
    private val store = GitNotebookStore(dir, seal, identity)
    private val hostOps = GitHostOps(store, identity, now, timeoutSeconds, maxStoreBytes, signingKeys, githubAccount)
    private val checks = GitOwnerChecks(store, owner, guard, now, hostOps::head)

    init {
        JGitSetup.install(File(dir, "jgit"))
    }

    /** Told when the list changes, so Settings reads it again. */
    fun onChange(listener: () -> Unit) = store.onChange(listener)

    fun cloneDir(localId: String): File = store.cloneDir(localId)

    /** Reads the registry from disk once, so later reads on the main thread touch no file (PEN-292). */
    fun warm() = store.warm()

    /** Whether the notebook's own token is [candidate]: a GitHub account's it was added with (PEN-311 item 6). */
    fun tokenIs(localId: String, candidate: String): Boolean = store.tokenIs(localId, candidate)

    fun entry(localId: String): GitNotebookEntry? = store.entry(localId)

    fun entries(): List<GitNotebookEntry> = store.entries()

    fun list(): List<GitNotebookView> = store.list()

    // --- add and remove (A856) ---

    private fun validateAddInput(
        remoteInput: String,
        branchInput: String?,
        dirInput: String?,
        nameInput: String?,
        tokenInput: String?,
    ): ValidatedAdd {
        val remote = remoteInput.trim()
        if (GitRemotes.isSsh(remote)) throw GitRefusal("ssh_unsupported", "Android syncs over HTTPS only: give the https:// address of the repository and a personal access token.")
        val parts = GitRemotes.parts(remote) ?: throw GitRefusal("invalid_remote", "That is not a git remote: give an https:// URL.")
        if (parts.credentials) throw GitRefusal("remote_credentials", "The remote has a user name or password in it. Give the remote without it, and the token in its own field.")
        if (parts.protocol == GitRemotes.Protocol.HTTP) throw GitRefusal("insecure_remote", "Use the https:// address: a token is never sent over plain http.")
        val branch = branchInput?.trim()?.ifEmpty { null } ?: "main"
        if (!GitRemotes.branchOk(branch)) throw GitRefusal("invalid_branch", "“$branch” is not a branch name git takes.")
        val dirName = GitRemotes.cleanDir(dirInput) ?: throw GitRefusal("invalid_dir", "The directory must be a path inside the repository, such as docs/notes.")
        val name = nameInput?.trim()?.take(MAX_NAME)?.ifEmpty { null }
        val token = tokenInput?.trim()?.ifEmpty { null }
        if (token != null && !SECRET.matches(token)) throw GitRefusal("invalid_token", "That does not look like a token.")
        return ValidatedAdd(remote, branch, dirName, name, token)
    }

    private suspend fun inspectRemote(transport: JGitTransport, root: String, name: String?): RemoteNotebook? {
        val head = withContext(Dispatchers.IO) { transport.fetch() }
        val info = head?.let { withContext(Dispatchers.IO) { transport.read(it, listOf("$root.penmoss/notebook.json")) }["$root.penmoss/notebook.json"] }
        if (info == null) {
            if (name == null) return null
            val id = newLocalId()
            return RemoteNotebook(id, name, salt = id, create = true)
        }
        return joined(info)
    }

    /** The notebook a `notebook.json` describes. */
    private fun joined(info: ByteArray): RemoteNotebook {
        val parsed = attempt { Json.parseToJsonElement(info.toString(Charsets.UTF_8)) as JsonObject }.getOrNull()
            ?: throw GitRefusal("git", "The target holds a notebook.json Penmoss cannot read.")
        val id = parsed["id"].text()
        if (id == null || !GitNotebookStore.NOTEBOOK_ID.matches(id)) {
            throw GitRefusal("git", "The target holds a notebook.json Penmoss cannot read.")
        }
        val notebookName = parsed["name"].text()?.take(MAX_NAME)?.ifEmpty { null } ?: "Notebook"
        // As `notebookSalt` reads it (A1021): its own salt, `""` too, else its id.
        return RemoteNotebook(id, notebookName, salt = parsed["salt"].text() ?: id, create = false)
    }

    /**
     * The salt of notebook [localId]'s derived ids (A820, A1021), so a daily or weekly note made
     * here is the one every device makes. Kept in the registry when the notebook is added; one
     * added before that reads it from its clone, offline too, and keeps it. Refused rather than
     * guessed when it cannot be read: a wrong salt would make a second note for the day.
     */
    suspend fun salt(localId: String): String {
        val entry = entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        entry.salt?.let { return it }
        val path = "${GitRemotes.rootOf(entry.dir)}.penmoss/notebook.json"
        val info = hostOps.head(entry)?.let { hostOps.headRead(localId, it, listOf(path))[path] }
        val salt = when {
            info != null -> joined(info).salt
            entry.create -> entry.notebookId
            else -> throw GitRefusal("git", "Penmoss could not read this notebook's notebook.json.")
        }
        store.change { registry -> registry.copy(notebooks = registry.notebooks.map { if (it.localId == localId) it.copy(salt = salt) else it }) }
        return salt
    }

    /**
     * Add: any repository, with nobody asked whether it is private (D51, D61). Joins the notebook
     * the target holds, or makes one when it holds none and a name is given.
     */
    suspend fun add(remoteInput: String, branchInput: String?, dirInput: String?, nameInput: String?, tokenInput: String? = null): AddResult {
        val input = validateAddInput(remoteInput, branchInput, dirInput, nameInput, tokenInput)
        val registry = store.readRegistry()
        if (registry.notebooks.any { it.remote == input.remote && it.branch == input.branch && it.dir == input.dirName }) {
            throw GitRefusal("notebook_exists", "This notebook is on this phone already.")
        }
        val localId = newLocalId()
        val root = GitRemotes.rootOf(input.dirName)
        val clone = cloneDir(localId)
        val transport = JGitTransport(
            File(clone, "repo.git"),
            input.remote,
            input.branch,
            root,
            author = identity,
            credentials = { input.token?.let { GitCredentials(it) } },
            timeoutSeconds = timeoutSeconds,
            maxStoreBytes = maxStoreBytes,
        )
        try {
            val remoteNotebook = inspectRemote(transport, root, input.name) ?: run {
                transport.close()
                clone.deleteRecursively()
                return AddResult.NeedsName
            }
            if (registry.notebooks.any { it.notebookId == remoteNotebook.notebookId }) {
                throw GitRefusal("notebook_exists", "The notebook “${remoteNotebook.name}” is on this phone already.")
            }
            val entry = GitNotebookEntry(
                localId = localId,
                notebookId = remoteNotebook.notebookId,
                name = remoteNotebook.name,
                salt = remoteNotebook.salt,
                create = remoteNotebook.create,
                remote = input.remote,
                branch = input.branch,
                dir = input.dirName,
                added = now(),
            )
            if (input.token != null && !store.setSecret("token:$localId", input.token)) {
                throw GitRefusal("no_keystore", "Penmoss could not keep the token: the Keystore is not available.")
            }
            store.change { current -> current.copy(notebooks = current.notebooks + entry) }
            // Its git opens again from the registry and the Keystore (transportFor), never with
            // the token typed here held on: a new token in Settings is the one used.
            transport.close()
            return AddResult.Added(store.view(entry, input.token != null), remoteNotebook.create)
        } catch (error: GitException) {
            transport.close()
            clone.deleteRecursively()
            throw GitRefusal(error.code.wire, error.message ?: error.code.wire, error.hostMessage, cause = error)
        } catch (error: GitRefusal) {
            // Not added: nothing of it stays on the phone.
            if (entry(localId) == null) {
                transport.close()
                clone.deleteRecursively()
            }
            throw error
        }
    }

    /**
     * Remove (A856): the owner check first, naming the repository (never the notebook's name, which
     * the repository sets) and saying how many changes are lost; then the clone and its secrets go.
     * [unpushed] null: the phone cannot tell, and the words say changes may be lost.
     */
    suspend fun remove(localId: String, unpushed: Int?, oldCopies: Int = 0): String {
        val entry = entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        checks.confirmRemove(entry, unpushed, oldCopies)
        store.change { registry -> registry.copy(notebooks = registry.notebooks.filterNot { it.localId == entry.localId }) }
        hostOps.removeTransport(entry.localId)
        withContext(Dispatchers.IO) { cloneDir(entry.localId).deleteRecursively() }
        store.setSecret("token:${entry.localId}", null)
        store.setSecret("writer:${entry.localId}", null)
        return entry.notebookId
    }

    /** Cadence, Wi-Fi only and the token's user name, per notebook on this phone (A825, G8). */
    suspend fun update(
        localId: String,
        pushDelayS: Int? = null,
        pullEveryMin: Int? = null,
        wifiOnly: Boolean? = null,
        tokenUser: String? = null,
        clearTokenUser: Boolean = false,
    ): GitNotebookView {
        val entry = entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (pushDelayS != null && pushDelayS !in 5..3600) throw GitRefusal("invalid_request", "Push after: 5 seconds to an hour.")
        if (pullEveryMin != null && pullEveryMin !in 1..1440) throw GitRefusal("invalid_request", "Pull every: 1 minute to a day.")
        if (tokenUser != null && !TOKEN_USER.matches(tokenUser)) throw GitRefusal("invalid_request", "A token user name is letters, digits, ., _ and -.")
        val next = entry.copy(
            pushDelayS = pushDelayS ?: entry.pushDelayS,
            pullEveryMin = pullEveryMin ?: entry.pullEveryMin,
            wifiOnly = wifiOnly ?: entry.wifiOnly,
            tokenUser = if (clearTokenUser) null else tokenUser ?: entry.tokenUser,
        )
        store.change { registry -> registry.copy(notebooks = registry.notebooks.map { if (it.localId == localId) next else it }) }
        if (tokenUser != null || clearTokenUser) hostOps.closeTransport(localId)
        return store.view(next, store.hasToken(localId))
    }

    /**
     * Sign commits, per notebook (#172, A921). Turned on, this phone's key is made first if it
     * has none; from then on each commit is signed with it, or the sync stops.
     */
    suspend fun setSignCommits(localId: String, on: Boolean): GitNotebookView {
        val entry = entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (on) {
            val keys = signingKeys ?: throw GitRefusal("signing", "Sync stopped: signing. This phone cannot keep a signing key.")
            withContext(Dispatchers.IO) { keys.key() ?: keys.create() }
        }
        val next = entry.copy(signCommits = on)
        store.change { registry -> registry.copy(notebooks = registry.notebooks.map { if (it.localId == localId) next else it }) }
        return store.view(next, store.hasToken(localId))
    }

    /**
     * This notebook's own commit name and email (#170 F6), over Commits from this phone's: a
     * GitHub no-reply address when the account keeps its email private (GH007). Null for both
     * goes back to the phone's.
     */
    suspend fun setAuthor(localId: String, name: String?, email: String?): GitNotebookView {
        val entry = entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        val cleanName = name?.trim()?.ifEmpty { null }
        val cleanEmail = email?.trim()?.ifEmpty { null }
        // Plain text only (#174 review): no NUL, control, bidi or other format character, as the
        // Mac and the CLI (`@penmoss/git-notebook/identity`).
        if (cleanName != null && (cleanName.length > 200 || invisible(cleanName) || cleanName.any { it == '<' || it == '>' })) {
            throw GitRefusal("invalid_request", "A commit name is one line of plain text, without < or >.")
        }
        if (cleanEmail != null && (cleanEmail.length > 254 || invisible(cleanEmail) || !COMMIT_EMAIL.matches(cleanEmail))) {
            throw GitRefusal("invalid_request", "A commit email is an email address, such as 1234+you@users.noreply.github.com.")
        }
        if (cleanName != null && cleanEmail == null) throw GitRefusal("invalid_request", "Give the email with the name.")
        val next = entry.copy(authorName = cleanName, authorEmail = cleanEmail)
        store.change { registry -> registry.copy(notebooks = registry.notebooks.map { if (it.localId == localId) next else it }) }
        return store.view(next, store.hasToken(localId))
    }

    /** The public half of this phone's signing key, for GitHub's signing keys; null when none was made. */
    fun signingKeyLine(comment: String): String? = signingKeys?.key()?.let { SshCommitSigner(it).publicKeyLine(comment) }

    /** Settings → Git notebooks → token (A857): written only, never read back; null forgets it. */
    suspend fun setToken(localId: String, token: String?) {
        val entry = entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        val clean = token?.trim()
        if (clean != null && !SECRET.matches(clean)) throw GitRefusal("invalid_token", "That does not look like a token.")
        if (!store.setSecret("token:${entry.localId}", clean)) {
            throw GitRefusal("no_keystore", "Penmoss could not keep the token: the Keystore is not available.")
        }
        hostOps.closeTransport(entry.localId)
        store.changed()
    }

    /** The writer's secret (A821), for the engine page: read, or kept once made. */
    fun writerSecret(localId: String): String? = entry(localId)?.let { store.secret("writer:${it.localId}") }

    suspend fun setWriterSecret(localId: String, value: String) {
        val entry = entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (!WRITER_SECRET.matches(value)) throw GitRefusal("invalid_request", "Not a writer secret.")
        // Without the Keystore the writer is new at every start (A821 keeps that safe).
        store.setSecret("writer:${entry.localId}", value)
    }

    // --- Delete for good and History's restore (A855, A877) ---

    suspend fun confirmPurge(localId: String, noteId: String, request: OwnerAsks.Ask? = null) =
        checks.confirmPurge(localId, noteId, request)

    suspend fun confirmPurgesAgain(localId: String, noteIds: List<String>) =
        checks.confirmPurgesAgain(localId, noteIds)

    suspend fun purgesToConfirm(localId: String, also: List<String> = emptyList()): List<PendingPurge> =
        checks.purgesToConfirm(localId, also)

    suspend fun confirmKeepCopy(localId: String, noteId: String, title: String) =
        checks.confirmKeepCopy(localId, noteId, title)

    suspend fun confirmDropCopy(localId: String, noteId: String, title: String) =
        checks.confirmDropCopy(localId, noteId, title)

    suspend fun confirmRestore(localId: String, noteId: String, revert: Boolean, request: OwnerAsks.Ask? = null) =
        checks.confirmRestore(localId, noteId, revert, request)

    // --- the engine page's git (A836, A876) ---

    fun cancel(localId: String) = hostOps.cancel(localId)

    suspend fun headList(localId: String, head: String): Map<String, String> = hostOps.headList(localId, head)

    suspend fun headRead(localId: String, head: String, paths: List<String>): Map<String, ByteArray> =
        hostOps.headRead(localId, head, paths)

    suspend fun op(localId: String, op: String, call: GitCall, reply: FrameBuilder): JsonElement =
        hostOps.op(localId, op, call, reply, checks)

    suspend fun storeBytes(localId: String): Long = hostOps.storeBytes(localId)

    private fun newLocalId(): String {
        // A ULID: 48 bits of time, 80 of randomness, Crockford's base32.
        val alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
        val time = now()
        val out = StringBuilder()
        for (shift in 45 downTo 0 step 5) out.append(alphabet[((time shr shift) and 31).toInt()])
        val random = SecureRandom()
        repeat(16) { out.append(alphabet[random.nextInt(32)]) }
        return out.toString()
    }

    companion object {
        /** A Delete for good confirmed here counts this long for a first commit to carry it (A855). */
        const val PURGE_TTL_MS = 10 * 60_000L
        /** How long a GitHub account that could not be learned waits before it is asked again (PEN-399). */
        const val ACCOUNT_RETRY_MS = 10 * 60_000L
        const val MAX_PURGES = 1000
        const val MAX_NAME = 80

        val OPS = setOf("fetch", "list", "sizes", "changed", "read", "listDir", "readBlobs", "commit", "push", "log", "maintain")

        /** The most commits one listDir covers: History lists at most 1000 versions. */
        const val MAX_DIR_COMMITS = 1000

        /** The most blobs one readBlobs reads (the page asks in parts). */
        const val MAX_BLOB_IDS = 400

        /** Ops that may reach the host (fetch, push, a deepening log; reads after a deepening). */
        val NETWORK_OPS = setOf("fetch", "push", "read", "sizes", "log", "listDir", "readBlobs")

        private val SECRET = Regex("^[A-Za-z0-9_.~+/=-]{8,1000}$")
        private val TOKEN_USER = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")
        private val COMMIT_EMAIL = Regex("^[^\\s<>@]+@[^\\s<>@]+\\.[^\\s<>@]+$")

        /** Controls (NUL too), format characters (bidi among them), line and paragraph separators. */
        private fun invisible(text: String): Boolean = text.codePoints().anyMatch { code ->
            when (Character.getType(code).toByte()) {
                Character.CONTROL, Character.FORMAT, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> true
                else -> false
            }
        }

        internal val NOTE_ID = Regex("^[0-9A-Z]{26}$")
        private val WRITER_SECRET = Regex("^[0-9a-f]{64}$")
    }
}
