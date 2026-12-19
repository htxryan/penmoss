package app.penmoss.engine.git

/**
 * What the git notebook engine's transport says (T50 G7, A824, A870): the codes
 * `@penmoss/git-notebook`'s `GitTransportError` has, so the engine page reads a refusal from
 * JGit as it reads one from system git on the Mac. Kotlin only moves bytes (A11): what the files
 * hold is the page's business.
 */
enum class GitErrorCode(val wire: String) {
    AUTH("auth"),
    NETWORK("network"),
    NOT_FOUND("not_found"),
    HOST_KEY("host_key"),
    SIGNING("signing"),
    PROTECTED("protected"),
    RULES("rules"),
    REFUSED("refused"),
    GIT_MISSING("git_missing"),
    TIMEOUT("timeout"),
    REDIRECTED("redirected"),
    GIT("git"),
    ;

    companion object {
        fun of(wire: String): GitErrorCode = entries.firstOrNull { it.wire == wire } ?: GIT
    }
}

/** A git call that failed, with our words and, when the host said something, its own (A824). */
class GitException(
    val code: GitErrorCode,
    message: String,
    val hostMessage: String? = null,
    cause: Throwable? = null,
) : Exception(message, cause)

/** A commit as History lists it (`CommitInfo` in the engine). */
data class GitCommitInfo(
    val id: String,
    val parents: List<String>,
    val authorName: String,
    val authorEmail: String,
    /** Epoch ms. */
    val at: Long,
    val message: String,
)

enum class PushOutcome(val wire: String) { PUSHED("pushed"), REJECTED("rejected") }

/** Who commits from this phone (A825): the name and email set in Settings → Git notebooks. */
data class GitIdentity(val name: String, val email: String) {
    companion object {
        /** Where none is set: the writer's label, as the Mac does without git's config. */
        fun fallback(label: String) = GitIdentity(label.ifBlank { "Penmoss for Android" }, "penmoss@localhost")
    }
}

/**
 * A GitHub account as `GET /user` names it (PEN-399): what its no-reply address is made from, as
 * `@penmoss/git-notebook/identity` makes it on the Mac and in the CLI.
 */
data class GitHubAccount(val id: Long, val login: String, val name: String? = null) {
    /** `<id>+<login>@users.noreply.github.com`: GitHub links it to the account and never refuses it (GH007). */
    val noReplyEmail: String get() = "$id+$login@users.noreply.github.com"

    /** Who commits for it by default: its display name, else its login, and its no-reply address. */
    val identity: GitIdentity get() = GitIdentity(name?.takeIf { it.isNotBlank() } ?: login, noReplyEmail)

    companion object {
        private val LOGIN = Regex("^[A-Za-z0-9][A-Za-z0-9-]{0,38}$")
        private val NO_REPLY = Regex("@users\\.noreply\\.github\\.com$", RegexOption.IGNORE_CASE)
        private val GH007 = Regex("GH007|would publish a private email|email privacy restrictions", RegexOption.IGNORE_CASE)

        /** An account from `GET /user`'s fields, or null when they are not one. */
        fun of(id: Long?, login: String?, name: String?): GitHubAccount? =
            if (id == null || id <= 0 || login == null || !LOGIN.matches(login)) null
            else GitHubAccount(id, login, name?.trim()?.takeIf { it.isNotEmpty() && it.length <= 200 && it.none { c -> c == '<' || c == '>' || Character.isISOControl(c) } })

        fun isNoReply(email: String): Boolean = NO_REPLY.containsMatchIn(email.trim())

        /** GitHub's GH007: the account keeps its email private, and the commits carry it. */
        fun isPrivateEmailRefusal(said: String?): Boolean = said != null && GH007.containsMatchIn(said)
    }
}

/** A personal access token (A824: the Keystore holds it) and the user name sent with it. */
data class GitCredentials(val token: String, val user: String = DEFAULT_TOKEN_USER) {
    override fun toString(): String = "GitCredentials(user=$user, token=***)"

    companion object {
        /** What github.com takes as the user name with a token. */
        const val DEFAULT_TOKEN_USER = "x-access-token"
    }
}
