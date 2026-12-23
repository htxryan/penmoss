/**
 * The local MCP server's tools (T25, A830; unified into `ToolSpec`s in T3 of PEN-401): each
 * tool's definition, handler, multi-notebook routing, span merge, transfer spec and freshness
 * metadata live together in one family file. `LocalMcpServer` (`../mcp.ts`) and `NotebookRouter`
 * (`../router.ts`) derive all behaviour from these specs.
 */
import { BASE_TOOLS } from './bases';
import { FOLDER_TOOLS } from './folders';
import { HISTORY_TOOLS } from './history';
import { readingToolSpecs } from './reading';
import { SETTINGS_TOOLS } from './settings';
import { withPull, type ToolSpec } from './shared';
import { TASK_TOOLS } from './tasks';
import { WRITING_TOOLS } from './writing';

export * from './schema';
export * from './shared';
export * from './refusals';
export * from './comments';
export * from './folder-args';
export * from './kinds';
export * from './blocks';
export * from './plugin-tools';

/**
 * List order advertised by `tools/list` (preserves the contracted fixture order while letting
 * each tool live in its domain family file).
 */
const TOOL_ORDER: readonly string[] = [
  'search_notes',
  'read_note',
  'read_attachment',
  'list_folder',
  'list_tags',
  'describe_tags',
  'get_backlinks',
  'list_recent',
  'list_key_conflicts',
  'get_history',
  'get_daily_note',
  'create_note',
  'list_templates',
  'append_to_note',
  'update_section',
  'replace_text',
  'set_properties',
  'set_note_key',
  'move_note',
  'duplicate_note',
  'copy_note',
  'merge_notes',
  'random_note',
  'trash_note',
  'restore_note',
  'create_folder',
  'rename_folder',
  'move_folder',
  'copy_folder',
  'set_folder_sort',
  'set_folder_keys',
  'migrate_folder_keys',
  'delete_folder',
  'save_version',
  'restore_version',
  'revert_edit',
  'attach_file',
  'get_settings',
  'set_settings',
  'get_property_schema',
  'set_property_schema',
  'list_bases',
  'read_base',
  'query_base',
  'create_base',
  'update_base',
  'rename_tag',
  'delete_tag',
  'list_properties',
  'rename_property',
  'delete_property',
  'tag_note',
  'list_tasks',
  'toggle_task',
  'set_task_due',
];

/** Every built-in tool except the comment tools (`commentToolDefinitions`), in list order. */
export function toolDefinitions(meaning = false): readonly ToolSpec[] {
  const all: readonly ToolSpec[] = [
    ...readingToolSpecs(meaning),
    ...WRITING_TOOLS,
    ...FOLDER_TOOLS,
    ...HISTORY_TOOLS,
    ...SETTINGS_TOOLS,
    ...BASE_TOOLS,
    ...TASK_TOOLS,
  ];
  const byName = new Map(all.map((tool) => [tool.name, tool]));
  const ordered = TOOL_ORDER.map((name) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Missing ToolSpec for ${name}`);
    byName.delete(name);
    return tool;
  });
  return withPull([...ordered, ...byName.values()]);
}
