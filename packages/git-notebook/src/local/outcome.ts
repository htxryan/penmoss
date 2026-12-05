/** What a tool call gives, shared by the server (mcp.ts) and the router over several notebooks. */

/** How a tool call ended, for usage analytics (PEN-137): never what it was asked or answered. */
export type ToolResult = 'ok' | 'invalid' | 'notFound' | 'conflict' | 'failed';

/**
 * What a tool answers: data (also sent as JSON text), or a message for the agent, with how it
 * failed (`failed` when not said).
 */
export type LocalToolOutcome =
  | {
      readonly data: Record<string, unknown>;
      readonly text?: readonly string[];
      /** Pictures, sent after the text as MCP image content (PEN-280). */
      readonly images?: readonly { readonly data: string; readonly mimeType: string }[];
    }
  | { readonly error: string; readonly result?: Exclude<ToolResult, 'ok'> };
