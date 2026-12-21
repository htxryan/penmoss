package app.penmoss.engine.api

import kotlinx.serialization.Serializable

/**
 * Every listed session, Send to…'s ([AgentSession.offered]) first, running ones before them;
 * [synced]: a sync has landed since the engine page opened, so a session missing here is gone.
 */
@Serializable
data class AgentSessionList(
    val now: Long = 0,
    val synced: Boolean = false,
    val sessions: List<AgentSession> = emptyList(),
) {
    /** What Send to… offers: seen this week, running ones first. */
    val offered: List<AgentSession> get() = sessions.filter { it.offered }
}

/** One Claude Code session's `penmoss mcp --channel` entry (`agentSessions` in the WorkspaceDoc). */
@Serializable
data class AgentSession(
    /** `sessionKey(writer, name)`: 24 hex digits. */
    val key: String,
    /** The agent clone's writer id. */
    val writer: String,
    val label: String = "",
    val name: String = "",
    val host: String = "",
    val startedAt: Long = 0,
    val lastSeen: Long = 0,
    /** Seen within two hours: running. */
    val active: Boolean = false,
    /** Seen within a week: Send to… offers it. */
    val offered: Boolean = false,
)

/**
 * The agent session a thread is sent to (A1060): the agent clone's writer, the session's key, and
 * what Send to… showed. Owned by `notebook-api` (A1986) because [NotebookApi.createItem] takes it.
 */
data class CommentTarget(val writer: String, val session: String, val label: String)
