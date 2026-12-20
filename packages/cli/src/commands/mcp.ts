/** `penmoss mcp`: local MCP server over stdio for git notebooks. */
import { ToolRecorder } from '../analytics';
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { CliError, EXIT } from '../errors';
import type { NotebookIo } from '../io';

function notebooks(context: Context): NotebookIo {
  if (!context.io.notebooks) {
    throw new CliError(EXIT.ERROR, 'This penmoss cannot open git notebooks here.', 'unsupported');
  }
  return context.io.notebooks;
}

/** The longest `--name` (the old channel's). */
const MAX_SESSION_NAME = 200;

export const mcp: Command = {
  name: 'mcp',
  summary: 'Serve the git notebooks to an agent over MCP (stdio)',
  usage: ['mcp [--channel [--name <name>]]', 'mcp --notebook <name> [--channel [--name <name>]]'],
  description: [
    'Without --notebook, one server for every git notebook on this machine with an agent copy (claude mcp add penmoss -- penmoss mcp): a note’s id or short id finds its notebook, searches and lists cover every notebook and name each result’s, and a new note, folder or daily note takes notebook, its name, when there are several. Each notebook keeps its own agent copy, lock and sync: it syncs when first used, is pulled every two minutes while in use, and a notebook added while the server runs is served from the next call. It searches every notebook by meaning when Semantic Search is on, and indexes them all in turn while it holds the lease. With --channel, the session is listed in every notebook, and a comment sent to it from any of them arrives naming its notebook.',
    'A local MCP server for a git notebook, over stdin and stdout, for agents such as Claude Code (claude mcp add penmoss-work -- penmoss mcp --notebook work). It has the tools of the relay at mcp.penmoss.app (docs/relay.md), with the same names and arguments, on this machine’s clone and as its writer: search_notes (by words, and by meaning once the model is on this Mac: penmoss models fetch), read_note, list_folder, list_tags, describe_tags, get_backlinks, list_recent, get_daily_note, create_note, append_to_note, update_section, replace_text, set_properties, tag_note, rename_tag, delete_tag, move_note, duplicate_note, copy_note, trash_note, restore_note, the folder tools (copy_folder among them), attach_file, get_settings and set_settings, the property schema tools, the base tools (list_bases, read_base, query_base, create_base, update_base); and the comment tools, which the relay does not have: list_comment_threads, read_comment_thread, create_comment_thread, reply_to_comment_thread and resolve_comment_thread.',
    'With the model, the server opens it in a worker thread; the one process on this Mac that holds the indexing lease (normally the app) embeds notes in the background, and searches say how many notes meaning covers so far. History comes from the git log: a version is a commit that touched the note. It syncs when it starts; edits are committed and pushed a minute after they settle, and when the server stops (in the background, logged in the clone’s detached-sync.log); it pulls every two minutes. With --notebook it serves that one notebook’s clone, which can be an agent’s own (penmoss notebook add --agent), so History names it.',
    '--channel makes it a Claude Code channel too (a research preview): comments you send to this session from Penmoss’s Send to… arrive in Claude Code as channel messages. The session is listed in the notebook (hourly), the remote’s head is checked every 10 seconds, and the clone’s own writes are pushed at once. Start Claude Code with `claude --dangerously-load-development-channels server:<the .mcp.json key>`. --name names the session (default: this machine and directory), so a restart in the same place is the same session.',
  ],
  flags: [
    {
      name: 'notebook',
      type: 'string',
      value: 'name',
      description: 'Serve only this git notebook (default: every one with an agent copy)',
    },
    {
      name: 'channel',
      type: 'boolean',
      description: 'Also a Claude Code channel: comments sent to this session arrive in it',
    },
    {
      name: 'name',
      type: 'string',
      value: 'name',
      description: 'With --channel: the session’s name in Send to… (default <host>:<directory>)',
    },
  ],
  examples: [
    'claude mcp add penmoss -- penmoss mcp',
    'claude mcp add penmoss-work -- penmoss mcp --notebook work-agent',
    'claude mcp add penmoss -- penmoss mcp --notebook work-agent --channel',
    'claude --dangerously-load-development-channels server:penmoss',
  ],
  async run(context) {
    context.args([]);
    const name = context.string('notebook');
    const channel = context.bool('channel');
    const sessionName = context.string('name')?.trim();
    if (sessionName !== undefined && !channel) {
      throw new UsageError('--name names a channel session: add --channel');
    }
    if (sessionName !== undefined && (!sessionName || sessionName.length > MAX_SESSION_NAME)) {
      throw new UsageError(`--name must be 1 to ${MAX_SESSION_NAME} characters`);
    }
    const stdio = context.io.stdio;
    if (!stdio) throw new CliError(EXIT.ERROR, 'This penmoss cannot serve stdio here.');
    // Each tool call by name, never its arguments (PEN-137): one session per connection.
    const tools = context.io.analytics
      ? new ToolRecorder(context.io.analytics, context.io.env)
      : null;
    try {
      await notebooks(context).serveMcp(
        name,
        {
          lines: stdio.lines(),
          write: (line) => context.io.stdout.write(`${line}\n`),
          log: (text) => context.io.stderr.write(`${text}\n`),
          ...(stdio.stopped ? { stopped: stdio.stopped() } : {}),
          ...(stdio.detach
            ? { detach: (args: readonly string[], log?: string) => stdio.detach!(args, log) }
            : {}),
          ...(tools ? { onToolCall: tools.record } : {}),
        },
        channel ? { channel: sessionName !== undefined ? { name: sessionName } : {} } : {},
      );
    } finally {
      tools?.close();
    }
  },
};
