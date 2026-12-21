package app.penmoss.engine.git

import app.penmoss.engine.attempt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Per-notebook JGit transports, commit-author resolution (including GH007 no-reply fallback),
 * and validated transport op dispatch for engine pages (A836, A876, PEN-399).
 */
internal class GitHostOps(
    private val store: GitNotebookStore,
    private val identity: () -> GitIdentity,
    private val now: () -> Long,
    private val timeoutSeconds: Int,
    private val maxStoreBytes: Long,
    private val signingKeys: CommitKeyStore?,
    private val githubAccount: (suspend (remote: String, token: String?) -> GitHubAccount?)?,
) {
    private val transports = ConcurrentHashMap<String, JGitTransport>()
    /** When each notebook's GitHub account was last asked for and not learned. */
    private val accountMisses = ConcurrentHashMap<String, Long>()

    fun transportFor(entry: GitNotebookEntry): JGitTransport = transports.getOrPut(entry.localId) {
        JGitTransport(
            File(store.cloneDir(entry.localId), "repo.git"),
            entry.remote,
            entry.branch,
            GitRemotes.rootOf(entry.dir),
            author = { authorOf(entry.localId) },
            credentials = {
                val current = store.entry(entry.localId)
                current?.let { store.token(it) }?.let { GitCredentials(it, current.tokenUser ?: GitCredentials.DEFAULT_TOKEN_USER) }
            },
            timeoutSeconds = timeoutSeconds,
            maxStoreBytes = maxStoreBytes,
            // Read at each commit: turned on, a commit is signed with this phone's key or not made.
            signing = {
                if (store.entry(entry.localId)?.signCommits != true) {
                    CommitSigning.Off
                } else {
                    CommitSigning.On {
                        val key = signingKeys?.key() ?: error("this phone has no signing key; make one in Settings → Git notebooks")
                        SshCommitSigner(key)
                    }
                }
            },
        )
    }

    /** Stops the git a notebook runs now, and what waits (A859: Sync now while one hangs; a stopped sync). */
    fun cancel(localId: String) {
        transports[localId]?.cancel()
    }

    fun closeTransport(localId: String) {
        transports.remove(localId)?.close()
    }

    fun removeTransport(localId: String) {
        transports.remove(localId)?.let {
            it.cancel()
            it.close()
        }
    }

    suspend fun head(entry: GitNotebookEntry): String? = withContext(Dispatchers.IO) { transportFor(entry).head() }

    /** The guard page's view of the head: the list of files, read here (A876). */
    suspend fun headList(localId: String, head: String): Map<String, String> {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        return withContext(Dispatchers.IO) { transportFor(entry).list(sha(head)) }
    }

    suspend fun headRead(localId: String, head: String, paths: List<String>): Map<String, ByteArray> {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        return withContext(Dispatchers.IO) { transportFor(entry).read(sha(head), paths) }
    }

    /** How the clone stands, for Settings (its size; the head). */
    suspend fun storeBytes(localId: String): Long =
        store.entry(localId)?.let { withContext(Dispatchers.IO) { transportFor(it).storeBytes() } } ?: 0

    /**
     * One transport call for a notebook's engine page. Calls that can reach the host are checked
     * private first; arguments are checked here, never trusted from the page.
     */
    suspend fun op(
        localId: String,
        op: String,
        call: GitCall,
        reply: FrameBuilder,
        checks: GitOwnerChecks,
    ): JsonElement {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (op !in GitNotebooks.OPS) throw GitRefusal("invalid_request", "Unknown git call.")
        if (op in GitNotebooks.NETWORK_OPS) checkRemote(entry)
        val transport = transportFor(entry)
        val args = call.args as? JsonArray ?: JsonArray(emptyList())
        return withContext(Dispatchers.IO) { run(entry, transport, op, args, call, reply, checks) }
    }

    /** Before any call that can reach the host: a remote with a credential in it is refused. */
    private fun checkRemote(entry: GitNotebookEntry) {
        val parts = GitRemotes.parts(entry.remote)
        if (parts == null || parts.credentials) throw GitRefusal("remote_credentials", "The remote has a user name or password in it.")
    }

    /**
     * Who commits a notebook's next commit (#170 F3, F6): its own identity, else its GitHub
     * account's no-reply address (PEN-399), else the phone's now.
     */
    private fun authorOf(localId: String): GitIdentity {
        val entry = store.entry(localId) ?: return identity()
        val email = entry.authorEmail ?: return entry.github?.identity ?: identity()
        return GitIdentity(entry.authorName ?: identity().name, email)
    }

    /**
     * The GitHub account a notebook on github.com pushes as (PEN-399): kept in its entry, else
     * learned with its token and kept; null for another host, without a token, or while GitHub
     * does not say (asked again after ten minutes, or at once when [force]).
     */
    private suspend fun githubOf(localId: String, force: Boolean = false): GitHubAccount? {
        val entry = store.entry(localId) ?: return null
        entry.github?.let { return it }
        val learn = githubAccount ?: return null
        val missed = accountMisses[localId]
        if (!force && missed != null && now() - missed < GitNotebooks.ACCOUNT_RETRY_MS) return null
        val account = attempt { learn(entry.remote, store.token(entry)) }.getOrNull()
        if (account == null) {
            accountMisses[localId] = now()
            return null
        }
        accountMisses.remove(localId)
        store.change { registry ->
            registry.copy(
                notebooks = registry.notebooks.map {
                    if (it.localId == localId) it.copy(githubId = account.id, githubLogin = account.login, githubName = account.name) else it
                },
            )
        }
        store.changed()
        return account
    }

    /**
     * GitHub refused a push as GH007 (PEN-399): with the account known, the notebook commits as
     * its no-reply address from now on (its own name kept), and true answers the push as rejected,
     * so the engine builds the commit again and pushes it in the same sync.
     */
    private suspend fun privateEmailRefused(entry: GitNotebookEntry, error: GitException): Boolean {
        if (!GitHubAccount.isPrivateEmailRefusal(error.hostMessage ?: error.message)) return false
        val before = store.entry(entry.localId) ?: return false
        val used = authorOf(entry.localId)
        if (GitHubAccount.isNoReply(used.email)) return false
        val account = githubOf(entry.localId, force = true) ?: return false
        if (before.authorEmail != null) {
            store.change { registry ->
                registry.copy(
                    notebooks = registry.notebooks.map {
                        if (it.localId == entry.localId) it.copy(authorEmail = account.noReplyEmail) else it
                    },
                )
            }
            store.changed()
        }
        return true
    }

    private suspend fun run(
        entry: GitNotebookEntry,
        transport: JGitTransport,
        op: String,
        args: JsonArray,
        call: GitCall,
        reply: FrameBuilder,
        checks: GitOwnerChecks,
    ): JsonElement = when (op) {
        "fetch" -> transport.fetch()?.let(::JsonPrimitive) ?: JsonNull
        "list" -> pairs(transport.list(sha(args.getOrNull(0))).map { (path, blob) -> path to JsonPrimitive(blob) })
        "sizes" -> pairs(transport.sizes(sha(args.getOrNull(0)), paths(args.getOrNull(1))).map { (path, size) -> path to JsonPrimitive(size) })
        "changed" -> transport.changed(sha(args.getOrNull(0)), sha(args.getOrNull(1)))?.let { list -> JsonArray(list.map(::JsonPrimitive)) } ?: JsonNull
        "read" -> pairs(transport.read(sha(args.getOrNull(0)), paths(args.getOrNull(1))).map { (path, bytes) -> path to reply.blob(bytes) })
        // History (A1789): one note's directory at many commits, then the blobs it lacks.
        "listDir" -> {
            val commits = (args.getOrNull(0) as? JsonArray ?: JsonArray(emptyList())).take(GitNotebooks.MAX_DIR_COMMITS).map { sha(it) }
            val dir = args.getOrNull(1).text() ?: throw GitException(GitErrorCode.GIT, "Not a directory.")
            pairs(
                transport.listDir(commits, dir).map { (commit, files) ->
                    commit to JsonArray(files.map { (path, file) -> JsonArray(listOf(JsonPrimitive(path), JsonPrimitive(file.blob), JsonPrimitive(file.size))) })
                },
            )
        }
        "readBlobs" -> {
            val ids = (args.getOrNull(0) as? JsonArray ?: JsonArray(emptyList())).take(GitNotebooks.MAX_BLOB_IDS).map { sha(it) }
            pairs(transport.readBlobIds(ids).map { (id, bytes) -> id to reply.blob(bytes) })
        }
        "commit" -> commit(entry, transport, args, call, checks)
        "push" -> push(entry, transport, sha(args.getOrNull(0)), checks)
        "log" -> logOp(transport, args)
        "maintain" -> {
            transport.maintain()
            JsonNull
        }
        else -> throw GitRefusal("invalid_request", "Unknown git call.")
    }

    private fun logOp(transport: JGitTransport, args: JsonArray): JsonElement {
        val options = args.getOrNull(0) as? JsonObject
        val wanted = options?.get("paths")?.let(::paths)
        val limit = (options?.get("limit") as? JsonPrimitive)?.intOrNull?.takeIf { it > 0 }?.coerceAtMost(10_000)
        return JsonArray(
            transport.log(wanted, limit).map { commit ->
                JsonObject(
                    mapOf(
                        "id" to JsonPrimitive(commit.id),
                        "parents" to JsonArray(commit.parents.map(::JsonPrimitive)),
                        "author" to JsonObject(mapOf("name" to JsonPrimitive(commit.authorName), "email" to JsonPrimitive(commit.authorEmail))),
                        "at" to JsonPrimitive(commit.at),
                        "message" to JsonPrimitive(commit.message),
                    ),
                )
            },
        )
    }

    private suspend fun commit(
        entry: GitNotebookEntry,
        transport: JGitTransport,
        args: JsonArray,
        call: GitCall,
        checks: GitOwnerChecks,
    ): JsonElement {
        // The GitHub account's no-reply address, learned before the commit asks who made it (PEN-399).
        if (store.entry(entry.localId)?.authorEmail == null) githubOf(entry.localId)
        val head = args.getOrNull(0)?.takeUnless { it is JsonNull }?.let(::sha)
        val raw = args.getOrNull(1) as? JsonArray ?: throw GitException(GitErrorCode.GIT, "Not a list of changes.")
        val changes = linkedMapOf<String, ByteArray?>()
        for (item in raw) {
            val pair = item as? JsonArray ?: throw GitException(GitErrorCode.GIT, "Not a change.")
            val path = pair.getOrNull(0).text()?.takeIf { it.length <= 4096 } ?: throw GitException(GitErrorCode.GIT, "Not a change.")
            val value = pair.getOrNull(1)
            changes[path] = if (value == null || value is JsonNull) null else call.bytes(value) ?: throw GitException(GitErrorCode.GIT, "Not file bytes.")
        }
        val message = args.getOrNull(2).text()?.take(10_000) ?: "Penmoss"
        val purges = checks.verifyCommit(entry, head, changes, message)
        val commit = transport.commit(head, changes, message)
        if (commit != null) checks.recordCommitted(entry.localId, commit, purges)
        return commit?.let(::JsonPrimitive) ?: JsonNull
    }

    private suspend fun push(
        entry: GitNotebookEntry,
        transport: JGitTransport,
        commit: String,
        checks: GitOwnerChecks,
    ): JsonElement {
        val outcome = try {
            transport.push(commit)
        } catch (error: GitException) {
            if (attempt { privateEmailRefused(entry, error) }.getOrDefault(false)) return JsonPrimitive(PushOutcome.REJECTED.wire)
            throw error
        }
        if (outcome == PushOutcome.PUSHED) checks.spendPushed(entry.localId, commit)
        return JsonPrimitive(outcome.wire)
    }

    companion object {
        private val SHA = Regex("^[0-9a-f]{40}([0-9a-f]{24})?$")

        private fun sha(value: JsonElement?): String = sha(value.text())

        private fun sha(value: String?): String = value?.takeIf { SHA.matches(it) } ?: throw GitException(GitErrorCode.GIT, "Not a commit id.")

        private fun paths(value: JsonElement?): List<String> {
            val list = value as? JsonArray ?: throw GitException(GitErrorCode.GIT, "Not a list of paths.")
            if (list.size > 100_000) throw GitException(GitErrorCode.GIT, "Not a list of paths.")
            return list.map { it.text()?.takeIf { path -> path.length <= 4096 } ?: throw GitException(GitErrorCode.GIT, "Not a path.") }
        }

        private fun pairs(entries: List<Pair<String, JsonElement>>): JsonArray =
            JsonArray(entries.map { (key, value) -> JsonArray(listOf(JsonPrimitive(key), value)) })
    }
}
