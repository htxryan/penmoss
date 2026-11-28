/**
 * A clone listed as an agent session without a channel (PEN-197): the relay's copy of a notebook
 * keeps an entry in `agentSessions`, so Send to… offers claude.ai. Comments wait for it in the
 * notebook until Claude reads them; nothing is pushed to it.
 */
import { readAgentSession, recordAgentSession, sessionKey } from '@penmoss/model/agent-sessions';
import type { LocalNotebook } from './notebook';

export interface SessionName {
  /** What Send to… shows, e.g. "claude.ai". */
  readonly label: string;
  /** Its name, shown beside the label when another session has the same label. */
  readonly name: string;
  readonly host: string;
}

/**
 * Writes the clone's entry when it has none, its label changed, or it was last seen `every` ago
 * or longer. Returns when the entry was last seen, and whether it was written now; null while the
 * clone has no writer (before its first sync).
 */
export async function keepSession(
  notebook: LocalNotebook,
  who: SessionName,
  now: number,
  every: number,
): Promise<{ readonly lastSeen: number; readonly written: boolean } | null> {
  const writer = notebook.writerId;
  if (!writer) return null;
  const key = await sessionKey(writer, who.name);
  const workspace = notebook.ops.workspace;
  const current = readAgentSession(workspace, key);
  if (current && current.label === who.label && now - current.lastSeen < every) {
    return { lastSeen: current.lastSeen, written: false };
  }
  recordAgentSession(workspace, { key, writer, ...who, lastSeen: now });
  return { lastSeen: now, written: true };
}
