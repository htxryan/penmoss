/**
 * Copy Agent Reference (T52 item 4; shortened by PEN-69; version 3 in PEN-155): one line of
 * plain text naming a note so an agent can read it through Penmoss's MCP server, the one
 * `penmoss mcp` that serves every notebook (A1585): the read_note call, which holds the note's
 * short reference (`note-ref.ts`), whose first 4 characters find its notebook. Ryan pastes it
 * into an agent conversation.
 *
 * Every client produces the same text from the same parts: the web and Mac apps call this, and
 * Android matches apps/android/contract/agent-reference-v1.json (written from this function by
 * apps/web/test/unit/agent-reference-contract.test.ts).
 *
 * ```
 * Reference note via Penmoss MCP tool read_note {"id":"K7QD-9HTF2CXA","asOf":"2026-12-03T13:58:40Z"}
 * ```
 *
 * `asOf` (PEN-279) is when the note last changed as the client saw it, to the second: the server
 * pulls until its copy is at least that new, so the agent never reads an older note.
 */
import { shortNoteRef } from './note-ref';

export interface AgentReferenceInput {
  /** The note's id (a ULID). */
  readonly id: string;
  /**
   * The git notebook's id (`.penmoss/notebook.json`): the note is named by its short reference
   * in it. Without it, by its whole id.
   */
  readonly notebookId?: string;
  /** The notebook's other note ids: one ending as this one's does makes its reference longer. */
  readonly noteIds?: Iterable<string>;
  /** When the note last changed (ms), as this client has it: the reference's `asOf` (PEN-279). */
  readonly updatedAt?: number | null;
}

/** `asOf`'s text: UTC to the second, rounded down, so a copy that has the note is never behind. */
function referenceAsOf(updatedAt: number): string {
  return new Date(Math.floor(updatedAt / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

/** One line: every run of whitespace (line breaks, tabs) as one space, trimmed. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The reference's text: one line. */
export function agentReference(input: AgentReferenceInput): string {
  const id = oneLine(input.id);
  const ref =
    input.notebookId === undefined || input.notebookId.trim() === ''
      ? id
      : shortNoteRef(input.notebookId, id, input.noteIds);
  // The one server finds the notebook from the short id (PEN-155): no server is named.
  const asOf =
    typeof input.updatedAt === 'number' && input.updatedAt > 0
      ? `,"asOf":"${referenceAsOf(input.updatedAt)}"`
      : '';
  return `Reference note via Penmoss MCP tool read_note {"id":"${ref}"${asOf}}`;
}
