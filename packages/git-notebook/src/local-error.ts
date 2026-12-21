/**
 * The one refusal error across the notes boundary (`NotebookOps`, `LocalNotebook`, MCP tools,
 * CLI and Android's engine page — PEN-405, A1978): carries an HTTP-style status, machine-readable
 * refusal code, human message, and optional structured details.
 */
export class LocalError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'LocalError';
  }
}
