package app.penmoss.engine.git

import java.util.concurrent.ConcurrentHashMap

/** A note a sync would delete for good, as Settings lists it before confirming again (A855). */
data class PendingPurge(val id: String, val title: String, val confirmedBefore: Boolean)

sealed interface OwnerAnswer {
    data object Confirmed : OwnerAnswer

    data class Refused(val message: String) : OwnerAnswer
}

/**
 * The phone's owner check (A855): BiometricPrompt with the screen lock allowed, over the app's
 * own screen, with these words, which are Kotlin's own. Never an agent, an intent or a page.
 */
fun interface OwnerConfirm {
    suspend fun confirm(words: String): OwnerAnswer

    /**
     * As [confirm], for a request that may be withdrawn while the person is asked (A887):
     * [live] is checked again right before the prompt shows, and a request no longer live is
     * never shown. The app's BiometricPrompt checks it as late as it can.
     */
    suspend fun confirm(words: String, live: () -> Boolean): OwnerAnswer =
        if (live()) confirm(words) else OwnerAnswer.Refused(OwnerAsks.WITHDRAWN)
}

/** What a commit deletes for good, as the guard page reads it from the head (A876). */
data class CommitPurges(
    val added: List<String>,
    val stray: List<String>,
    val shrunk: List<String>,
    val reversed: List<String>,
    val raced: List<String> = emptyList(),
    /** Commits whose undo mark (`agentUndone`) the commit adds, changes or removes (#174 delta review). */
    val undoneMarks: List<String> = emptyList(),
)

/** The `Penmoss-Writer` trailer's kind (`device` or `agent`), as `commitWriter` reads it; null without one. */
internal fun commitWriterKind(message: String): String? =
    Regex("^Penmoss-Writer: [0-9A-Z]{26} \\((device|agent) \"[^\"]*\"\\)$", RegexOption.MULTILINE).find(message)?.groupValues?.get(1)

/** The commit check (A876): the guard page, which reads the head through [GitNotebooks.headList] and [GitNotebooks.headRead]. */
interface GitGuard {
    suspend fun commitPurges(localId: String, root: String, head: String?, changes: Map<String, ByteArray?>): CommitPurges

    suspend fun purgedAt(localId: String, root: String, head: String?): Set<String>

    suspend fun titles(localId: String, root: String, head: String?, ids: List<String>): Map<String, String>
}

/**
 * Owner confirmations and commit-guard verification for Delete for good, History restore/revert,
 * withheld copies, and notebook removal (A855, A876, A877, A886, A887).
 */
internal class GitOwnerChecks(
    private val store: GitNotebookStore,
    private val owner: OwnerConfirm,
    private val guard: GitGuard,
    private val now: () -> Long,
    private val headOf: suspend (GitNotebookEntry) -> String?,
) {
    /** Commits made with confirmed purges in them, until their push lands. */
    private val commitPurges = ConcurrentHashMap<String, List<String>>()
    /** Per notebook: purges a commit this phone let through carried, until they land (no TTL then). */
    private val approvedPurges = ConcurrentHashMap<String, MutableSet<String>>()
    /** Commits made with confirmed copies in them (A886), until their push lands. */
    private val commitKeeps = ConcurrentHashMap<String, List<String>>()
    /** Per notebook: confirmed copies a commit this phone let through carried, until they land. */
    private val approvedKeeps = ConcurrentHashMap<String, MutableSet<String>>()
    /** Per notebook: what the last refused commit would have deleted for good unconfirmed. */
    private val refusedPurges = ConcurrentHashMap<String, List<String>>()

    /**
     * Asks the owner. With [request] (the app's own request the page asked for this in, A877):
     * its time does not run while the person is asked, and the answer counts only if the request
     * still waits for it (A887): one that ran out meanwhile was withdrawn, and the app has said
     * nothing happened, so nothing does.
     */
    suspend fun ask(words: String, request: OwnerAsks.Ask? = null) {
        // A request that ran out while its titles were read is never shown a prompt (A887).
        if (request != null && !request.live) throw withdrawn()
        request?.prompt(true)
        val answer = try {
            if (request == null) owner.confirm(words) else owner.confirm(words) { request.live }
        } finally {
            request?.prompt(false)
        }
        if (request != null && answer is OwnerAnswer.Refused && !request.live && !request.committed) throw withdrawn()
        when (answer) {
            OwnerAnswer.Confirmed -> if (request != null && !request.commit()) throw withdrawn()
            is OwnerAnswer.Refused -> throw GitRefusal("not_confirmed", answer.message)
        }
    }

    private fun withdrawn() = GitRefusal("timeout", "The request ran out before you confirmed, so nothing was done. Try again.")

    /** Remove confirmation (A856): names the repository and how many changes are lost. */
    suspend fun confirmRemove(entry: GitNotebookEntry, unpushed: Int?, oldCopies: Int) {
        // Room's copies from before Android cleared the store (A886), never brought back yet.
        val old = when {
            oldCopies <= 0 -> ""
            oldCopies == 1 -> "1 note from before its storage was cleared"
            else -> "$oldCopies notes from before its storage was cleared"
        }
        val lost = when {
            unpushed == null -> " and lose any changes not pushed yet" + (if (old.isEmpty()) "" else " and $old")
            unpushed == 0 && old.isEmpty() -> ""
            unpushed == 0 -> " and lose $old"
            unpushed == 1 -> " and lose 1 change never pushed" + (if (old.isEmpty()) "" else " and $old")
            else -> " and lose $unpushed changes never pushed" + (if (old.isEmpty()) "" else " and $old")
        }
        ask(OwnerWords.fit("remove the git notebook at ", GitRemotes.repositoryWords(entry.remote), " from this phone$lost"))
    }

    /**
     * Delete for good of one note: the owner check, in the phone's own words, naming the note as
     * the branch has it (never as the page says). Only a commit that deletes for good a note
     * confirmed here gets through; the confirmation goes once its push lands.
     */
    suspend fun confirmPurge(localId: String, noteId: String, request: OwnerAsks.Ask? = null) {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (!GitNotebooks.NOTE_ID.matches(noteId)) throw GitRefusal("invalid_request", "Not a note id.")
        val root = GitRemotes.rootOf(entry.dir)
        val head = headOf(entry)
        val title = guard.titles(localId, root, head, listOf(noteId))[noteId]
        ask(
            OwnerWords.fit(
                "delete 1 note for good (git history keeps it) in the git notebook at ",
                GitRemotes.repositoryWords(entry.remote),
                ": ${OwnerWords.note(noteId, title)}",
            ),
            request,
        )
        recordPurges(entry.localId, listOf(noteId))
    }

    /**
     * Confirming again (a confirmation ran out before its sync): only notes this phone confirmed
     * once already, whose confirmation ran out, and not deleted on the branch yet. A note never
     * confirmed here is refused, never confirmed with the person: Keep note is its way out.
     */
    suspend fun confirmPurgesAgain(localId: String, noteIds: List<String>) {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (noteIds.isEmpty() || noteIds.size > GitNotebooks.MAX_PURGES || !noteIds.all { GitNotebooks.NOTE_ID.matches(it) }) {
            throw GitRefusal("invalid_request", "Not a note id.")
        }
        val root = GitRemotes.rootOf(entry.dir)
        val head = headOf(entry)
        val landed = guard.purgedAt(localId, root, head)
        var wanted = noteIds.distinct().filterNot { it in landed }
        val held = entry.purges.associate { it.id to it.at }
        val never = wanted.filterNot { it in held }
        if (never.isNotEmpty()) {
            throw GitRefusal(
                "never_confirmed",
                "${if (never.size == 1) "A note" else "${never.size} notes"} here ${if (never.size == 1) "was" else "were"} never confirmed for Delete for good on this phone, so none was confirmed again and the sync stays stopped. Keep the note, or delete it for good again.",
            )
        }
        val approved = approvedPurges[localId].orEmpty()
        wanted = wanted.filter { now() - held.getValue(it) >= GitNotebooks.PURGE_TTL_MS && it !in approved }
        if (wanted.isEmpty()) return
        val count = if (wanted.size == 1) "1 note" else "${wanted.size} notes"
        ask(
            OwnerWords.fit(
                "delete $count for good, confirmed once already on this phone (git history keeps ${if (wanted.size == 1) "it" else "them"}), in the git notebook at ",
                GitRemotes.repositoryWords(entry.remote),
                "",
            ),
        )
        recordPurges(entry.localId, wanted)
    }

    private suspend fun recordPurges(localId: String, ids: List<String>) {
        val at = now()
        store.change { registry ->
            registry.copy(
                notebooks = registry.notebooks.map { each ->
                    if (each.localId != localId) each else each.copy(purges = (each.purges.filterNot { it.id in ids } + ids.map { PurgeConfirmation(it, at) }).takeLast(GitNotebooks.MAX_PURGES))
                },
            )
        }
    }

    /**
     * What "Confirm Delete for good" in Settings would confirm again (A855), named from the branch:
     * what the last refused sync would have deleted, and confirmations here that ran out, not
     * deleted on the branch yet. `confirmedBefore` false: never confirmed here (Keep note only).
     */
    suspend fun purgesToConfirm(localId: String, also: List<String> = emptyList()): List<PendingPurge> {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (also.size > GitNotebooks.MAX_PURGES || !also.all { GitNotebooks.NOTE_ID.matches(it) }) {
            throw GitRefusal("invalid_request", "Not a note id.")
        }
        val approved = approvedPurges[localId].orEmpty()
        val held = entry.purges.associate { it.id to it.at }
        val needs = { id: String -> id !in held || (now() - held.getValue(id) >= GitNotebooks.PURGE_TTL_MS && id !in approved) }
        val ids = ((refusedPurges[localId].orEmpty() + held.keys).distinct().filter(needs) + also).distinct()
        if (ids.isEmpty()) return emptyList()
        val root = GitRemotes.rootOf(entry.dir)
        val head = headOf(entry)
        val landed = guard.purgedAt(localId, root, head)
        val left = ids.filterNot { it in landed }
        val titles = guard.titles(localId, root, head, left)
        return left.map { PendingPurge(it, titles[it] ?: "", it in held) }
    }

    /** Keep and sync of a copy withheld from the push (A886). */
    suspend fun confirmKeepCopy(localId: String, noteId: String, title: String) {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (!GitNotebooks.NOTE_ID.matches(noteId)) throw GitRefusal("invalid_request", "Not a note id.")
        ask(
            OwnerWords.fit(
                "push a copy kept on this phone, of a note deleted for good on another device, as a new note to ",
                GitRemotes.repositoryWords(entry.remote),
                ": ${OwnerWords.note(noteId, title)}",
            ),
        )
        val at = now()
        store.change { registry ->
            registry.copy(
                notebooks = registry.notebooks.map { each ->
                    if (each.localId != localId) each else each.copy(keeps = (each.keeps.filterNot { it.id == noteId } + PurgeConfirmation(noteId, at)).takeLast(GitNotebooks.MAX_PURGES))
                },
            )
        }
    }

    /** Delete for good of a copy withheld from the push (A886). */
    suspend fun confirmDropCopy(localId: String, noteId: String, title: String) {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (!GitNotebooks.NOTE_ID.matches(noteId)) throw GitRefusal("invalid_request", "Not a note id.")
        ask(
            OwnerWords.fit(
                "delete for good a copy kept on this phone only (never pushed, so git has none of it), of ",
                GitRemotes.repositoryWords(entry.remote),
                ": ${OwnerWords.note(noteId, title)}",
            ),
        )
    }

    /** History's restore or revert (A877): the owner check, naming the note from the branch. */
    suspend fun confirmRestore(localId: String, noteId: String, revert: Boolean, request: OwnerAsks.Ask? = null) {
        val entry = store.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        if (!GitNotebooks.NOTE_ID.matches(noteId)) throw GitRefusal("invalid_request", "Not a note id.")
        val head = headOf(entry)
        val title = guard.titles(localId, GitRemotes.rootOf(entry.dir), head, listOf(noteId))[noteId]
        val what = if (revert) "undo an earlier change (the note as it is now is saved as a version first)" else "restore an earlier version (the note as it is now is saved as a version first)"
        ask(OwnerWords.fit("$what in the git notebook at ", GitRemotes.repositoryWords(entry.remote), ": ${OwnerWords.note(noteId, title)}"), request)
    }

    /** Checks a proposed commit against the guard page and owner confirmations (A876, A886). */
    suspend fun verifyCommit(
        entry: GitNotebookEntry,
        head: String?,
        changes: Map<String, ByteArray?>,
        message: String,
    ): CommitPurges {
        val purges = guard.commitPurges(entry.localId, GitRemotes.rootOf(entry.dir), head, changes)
        if (purges.reversed.isNotEmpty()) {
            val one = purges.reversed.size == 1
            throw GitRefusal(
                "purge_reversed",
                "This sync would take back ${if (one) "a note" else "${purges.reversed.size} notes"} already deleted for good in the repository, which would bring ${if (one) "it" else "them"} back from any device with an old copy, so nothing was pushed.",
            )
        }
        val current = store.entry(entry.localId) ?: entry
        val keptOk = approvedKeeps.getOrPut(entry.localId) { ConcurrentHashMap.newKeySet() }
        val confirmedKeeps = current.keeps.filter { now() - it.at < GitNotebooks.PURGE_TTL_MS }.map { it.id }.toSet() + keptOk
        if (purges.raced.any { it !in confirmedKeeps }) {
            throw GitRefusal("purge_raced", "This sync would add a copy of a note already deleted for good in the repository, so nothing was pushed.")
        }
        // Only a person's writer marks an agent's change undone (#174 delta review).
        if (purges.undoneMarks.isNotEmpty() && commitWriterKind(message) == "agent") {
            throw GitRefusal(
                "agent_undone",
                "This sync would mark an agent’s change undone from an agent’s writer, but only you mark an agent’s change undone, so nothing was pushed.",
            )
        }
        if (purges.shrunk.isNotEmpty()) {
            throw GitRefusal("log_shrunk", "This sync would replace a log in the repository with less than it holds, which would wipe notes or folders without deleting them, so nothing was pushed.")
        }
        val approved = approvedPurges.getOrPut(entry.localId) { ConcurrentHashMap.newKeySet() }
        val confirmed = current.purges.filter { now() - it.at < GitNotebooks.PURGE_TTL_MS }.map { it.id }.toSet() + approved
        val unconfirmed = purges.added.filterNot { it in confirmed } + purges.stray
        if (unconfirmed.isNotEmpty()) {
            refusedPurges[entry.localId] = unconfirmed
            store.changed()
            throw GitRefusal(
                "purge_unconfirmed",
                "This sync would delete ${if (unconfirmed.size == 1) "a note" else "${unconfirmed.size} notes"} for good that nobody confirmed on this phone in the last ${GitNotebooks.PURGE_TTL_MS / 60_000} minutes, so nothing was pushed. Confirm Delete for good again in Settings → Git notebooks, or keep the note.",
            )
        }
        refusedPurges.remove(entry.localId)
        return purges
    }

    /** Records confirmed purges/copies carried by [commit] until its push lands. */
    fun recordCommitted(localId: String, commit: String, purges: CommitPurges) {
        if (purges.added.isNotEmpty()) {
            commitPurges[commit] = purges.added
            approvedPurges.getOrPut(localId) { ConcurrentHashMap.newKeySet() } += purges.added
        }
        if (purges.raced.isNotEmpty()) {
            commitKeeps[commit] = purges.raced
            approvedKeeps.getOrPut(localId) { ConcurrentHashMap.newKeySet() } += purges.raced
        }
    }

    /** Spends single-use purge and keep confirmations carried by [commit] once its push lands. */
    suspend fun spendPushed(localId: String, commit: String) {
        val landed = commitPurges[commit]
        if (landed != null) {
            commitPurges.remove(commit)
            approvedPurges[localId]?.removeAll(landed.toSet())
            store.change { registry ->
                registry.copy(
                    notebooks = registry.notebooks.map {
                        if (it.localId == localId) it.copy(purges = it.purges.filterNot { p -> p.id in landed }) else it
                    },
                )
            }
        }
        val kept = commitKeeps[commit]
        if (kept != null) {
            commitKeeps.remove(commit)
            approvedKeeps[localId]?.removeAll(kept.toSet())
            store.change { registry ->
                registry.copy(
                    notebooks = registry.notebooks.map {
                        if (it.localId == localId) it.copy(keeps = it.keeps.filterNot { k -> k.id in kept }) else it
                    },
                )
            }
        }
    }
}
