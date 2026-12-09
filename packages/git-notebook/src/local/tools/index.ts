/**
 * The local MCP server's tools (T25, A830): each one's name, title, description for agents, the
 * JSON Schema of its arguments and its annotations, and the advice given with a refusal.
 * `LocalMcpServer` (`../mcp.ts`) serves them with its handlers.
 */
export * from './schema';
export * from './definitions';
export * from './folder-args';
export * from './kinds';
export * from './blocks';
export * from './plugin-tools';
