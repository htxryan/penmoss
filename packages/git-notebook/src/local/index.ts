/**
 * `@penmoss/git-notebook/local` (T50 G2): a git notebook's notes API on this device
 * (`LocalNotebook`), for the CLI, the local MCP server (as tools) and Android's engine page (as
 * named calls, A1753).
 */
export * from './notebook';
export type { ListedTask } from './tasks';
export * from './mcp';
export * from './router';
export * from './freshness';
export * from './slot-queue';
export * from './channel';
export * from './session';
export {
  COMMENT_TOOL_NAMES,
  type ItemPreviewAnswer,
  type ItemPreviewer,
  type ItemPreviewInput,
} from './tools';
export { refusalHints } from './tools/refusals';
export * from './transfer';
export { withoutUndo } from './property-changes';
