/**
 * A refusal from the engines agents and the apps share (edits, comments), in the notes API's shape:
 * the HTTP status it answers with, a code the MCP tools advise on, a sentence, and details.
 */
export interface ApiFailure {
  readonly ok: false;
  readonly status: 400 | 403 | 404 | 409 | 422 | 429;
  readonly code: string;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export const failure = (
  status: ApiFailure['status'],
  code: string,
  message: string,
  details?: Readonly<Record<string, unknown>>,
): ApiFailure => ({ ok: false, status, code, message, ...(details ? { details } : {}) });
