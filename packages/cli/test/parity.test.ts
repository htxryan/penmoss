/**
 * MCP ↔ CLI parity guard (PEN-405): every MCP tool exposed by the local server, multi-notebook
 * router, and shipped plugins must map either to a verified CLI command/subcommand in `COMMANDS`
 * or to an explicit, justified `mcpOnly` exemption. Adding a new MCP tool without wiring the CLI
 * (or explicitly exempting it) fails this test.
 */
import { LocalMcpServer, localTools, type NotebookSet } from '@penmoss/git-notebook/local';
import { agentBlocks, agentKinds, SHIPPED_AGENT_FILES } from '@penmoss/plugins/agent';
import { SHIPPED } from '@penmoss/plugins/shipped';
import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/main';
import { memoryNotebook } from './support/memory-notebooks';

type ParityEntry = { readonly cli: string; readonly flag?: string } | { readonly mcpOnly: string };

const MCP_TO_CLI: Readonly<Record<string, ParityEntry>> = {
  // Reading & search
  search_notes: { cli: 'search' },
  read_note: { cli: 'cat' },
  read_attachment: { cli: 'attachment get' },
  list_folder: { cli: 'ls' },
  list_tags: { cli: 'tag ls' },
  describe_tags: { cli: 'tag describe' },
  get_backlinks: { cli: 'backlinks' },
  list_recent: { cli: 'ls', flag: 'recent' },
  list_key_conflicts: { cli: 'keys conflicts' },
  get_history: { cli: 'history' },
  get_daily_note: { cli: 'daily' },
  list_templates: { cli: 'template ls' },
  random_note: { cli: 'random' },

  // Writing notes
  create_note: { cli: 'new' },
  append_to_note: { cli: 'append' },
  update_section: { cli: 'edit', flag: 'section' },
  replace_text: { cli: 'edit', flag: 'replace' },
  set_properties: { cli: 'prop set' },
  set_note_key: { cli: 'keys note' },
  move_note: { cli: 'mv' },
  duplicate_note: { cli: 'cp', flag: 'duplicate' },
  copy_note: { cli: 'cp' },
  merge_notes: { cli: 'merge' },
  trash_note: { cli: 'trash' },
  restore_note: { cli: 'restore' },
  attach_file: { cli: 'attach' },

  // Folders
  create_folder: { cli: 'folder new' },
  rename_folder: { cli: 'folder rename' },
  move_folder: { cli: 'folder mv' },
  copy_folder: { cli: 'folder cp' },
  set_folder_sort: { cli: 'folder sort' },
  set_folder_keys: { cli: 'keys set' },
  migrate_folder_keys: { cli: 'keys migrate' },
  delete_folder: { cli: 'folder rm' },

  // History
  save_version: { cli: 'history', flag: 'save' },
  restore_version: { cli: 'history', flag: 'restore' },
  revert_edit: { cli: 'history', flag: 'revert' },

  // Settings, tags & properties
  get_settings: { cli: 'settings' },
  set_settings: { cli: 'settings' },
  get_property_schema: { cli: 'prop type' },
  set_property_schema: { cli: 'prop type' },
  list_properties: { cli: 'prop ls' },
  rename_property: { cli: 'prop rename' },
  delete_property: { cli: 'prop rm' },
  rename_tag: { cli: 'tag rename' },
  delete_tag: { cli: 'tag delete' },
  tag_note: { cli: 'tag add' },

  // Bases
  list_bases: { cli: 'base ls' },
  read_base: { cli: 'base show' },
  query_base: { cli: 'base query' },
  create_base: { cli: 'base new' },
  update_base: { cli: 'base set' },

  // Tasks
  list_tasks: { cli: 'tasks ls' },
  toggle_task: { cli: 'tasks toggle' },
  set_task_due: { cli: 'tasks due' },

  // Plugins
  list_plugins: { cli: 'plugin ls' },

  // Pages plugin kind tools
  create_page: { cli: 'page new' },
  read_page: { cli: 'page show' },
  write_page_file: { cli: 'page write' },
  edit_page_file: { cli: 'page edit' },
  delete_page_file: { cli: 'page rm' },
  rename_page_file: { cli: 'page mv' },
  read_page_data: { cli: 'page data' },
  write_page_data: { cli: 'page data' },
  check_page: { cli: 'page check' },
  write_page_files: {
    mcpOnly:
      'Multi-file batch write helper for MCP agents; CLI uses `page write` or `page new --from`.',
  },
  preview_page: {
    mcpOnly: 'Headless screenshot preview for visual MCP agents (requires Electron/browser host).',
  },

  // Comment threads (interactive agent collaboration)
  list_comment_threads: {
    mcpOnly: 'Interactive comment threads and channel delivery are MCP agent session workflows.',
  },
  read_comment_thread: {
    mcpOnly: 'Interactive comment threads and channel delivery are MCP agent session workflows.',
  },
  create_comment_thread: {
    mcpOnly: 'Interactive comment threads and channel delivery are MCP agent session workflows.',
  },
  reply_to_comment_thread: {
    mcpOnly: 'Interactive comment threads and channel delivery are MCP agent session workflows.',
  },
  resolve_comment_thread: {
    mcpOnly: 'Interactive comment threads and channel delivery are MCP agent session workflows.',
  },

  // Excalidraw drawing block plugin tools
  read_excalidraw: {
    mcpOnly:
      'Plugin-contributed Excalidraw block JSON tool; drawings are edited in the apps or via MCP.',
  },
  create_excalidraw: {
    mcpOnly:
      'Plugin-contributed Excalidraw block JSON tool; drawings are edited in the apps or via MCP.',
  },
  update_excalidraw: {
    mcpOnly:
      'Plugin-contributed Excalidraw block JSON tool; drawings are edited in the apps or via MCP.',
  },
};

async function allRuntimeMcpTools(): Promise<string[]> {
  const nb = await memoryNotebook('notes');
  const shippedPlugins = SHIPPED.map((manifest) => ({
    manifest,
    shipped: true as const,
    files: SHIPPED_AGENT_FILES[manifest.id] ?? new Map<string, string>(),
  }));
  const preview = () => Promise.resolve({ errors: [], blocked: [], png: null });
  const kinds = agentKinds(shippedPlugins, null).map((kind) => ({ ...kind, preview }));
  const blocks = agentBlocks(shippedPlugins, null);

  const server = new LocalMcpServer(
    { use: (_write, run) => Promise.resolve(run(nb.notebook)) },
    'test',
    undefined,
    { meaning: true, plugins: () => ({ kinds, blocks }) },
  );
  const single = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as {
    result: { tools: Array<{ name: string }> };
  };

  const set: NotebookSet = {
    notebooks: () => [{ name: 'notes', tag: '01JB' }],
    use: (_name, _write, run) => Promise.resolve(run(nb.notebook)),
  };
  const multiServer = new LocalMcpServer(set, 'test', undefined, {
    meaning: true,
    plugins: () => ({ kinds, blocks }),
  });
  const multi = (await multiServer.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })) as {
    result: { tools: Array<{ name: string }> };
  };

  const names = new Set([
    ...localTools(true).map((tool) => tool.name),
    ...single.result.tools.map((tool) => tool.name),
    ...multi.result.tools.map((tool) => tool.name),
  ]);
  return [...names].sort();
}

describe('MCP ↔ CLI parity', () => {
  it('maps every MCP tool (built-in, router, and shipped plugins) to a real CLI command or explicit exemption', async () => {
    const mcpTools = await allRuntimeMcpTools();
    const mapped = Object.keys(MCP_TO_CLI).sort();

    const missing = mcpTools.filter((name) => !Object.hasOwn(MCP_TO_CLI, name));
    const stale = mapped.filter((name) => !mcpTools.includes(name));
    expect(missing, 'Unmapped MCP tools — add a CLI command or explicit mcpOnly entry').toEqual([]);
    expect(stale, 'Stale parity entries for removed MCP tools').toEqual([]);

    const byName = new Map(COMMANDS.map((cmd) => [cmd.name, cmd]));
    for (const [tool, entry] of Object.entries(MCP_TO_CLI)) {
      if ('mcpOnly' in entry) {
        expect(entry.mcpOnly.trim().length, `mcpOnly rationale for ${tool}`).toBeGreaterThan(10);
        continue;
      }
      const [cmdName, subName] = entry.cli.split(' ');
      const command = byName.get(cmdName!);
      expect(command, `${tool} → CLI command "${cmdName}" must exist`).toBeDefined();
      if (subName) {
        const sub = command!.subcommands?.find((each) => each.name === subName);
        expect(sub, `${tool} → CLI subcommand "${entry.cli}" must exist`).toBeDefined();
      }
      if (entry.flag) {
        const flag = command!.flags.find((each) => each.name === entry.flag);
        expect(
          flag,
          `${tool} → CLI flag "--${entry.flag}" on "${cmdName}" must exist`,
        ).toBeDefined();
      }
    }
  });
});
