/**
 * The `penmoss` command the Mac app hands out (A992, PEN-121) and the lines that give an agent its
 * MCP server (T21 of PEN-219 moved them out of local-agents.ts).
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The switch that makes this binary the CLI (A992). */
export const CLI_FLAG = '--penmoss-cli';
/**
 * The CLI's own bundle in the packaged Mac app (PEN-121, amending A992): its executable, from the
 * app's `Contents` (scripts/cli-bundle.mjs makes it). Run from there, the CLI checks in with
 * LaunchServices as `app.penmoss.mac.cli`, a background-only app, never as Penmoss itself.
 */
export const CLI_EXECUTABLE = ['Helpers', 'Penmoss CLI.app', 'Contents', 'MacOS', 'Penmoss'];

/**
 * The command that runs this app as the CLI. A packaged Mac app hands out its CLI bundle's
 * executable (PEN-121), unless that bundle is missing, when the app's own binary still works;
 * development (the app's folder after Electron) and Linux are as before (A992).
 */
export function cliCommand(options: {
  /** `app.getPath('exe')`. */
  readonly exe: string;
  /** `app.getAppPath()`, used only unpackaged. */
  readonly appPath: string;
  readonly packaged: boolean;
  readonly platform: NodeJS.Platform;
  /** For the tests: whether a file is there. */
  readonly exists?: (path: string) => boolean;
}): { readonly cli: readonly string[]; readonly old: readonly string[] | null } {
  const { exe, packaged, platform } = options;
  if (!packaged) return { cli: [exe, options.appPath, CLI_FLAG], old: null };
  const own = [exe, CLI_FLAG];
  if (platform !== 'darwin') return { cli: own, old: null };
  const bundled = join(dirname(dirname(exe)), ...CLI_EXECUTABLE);
  return (options.exists ?? existsSync)(bundled)
    ? { cli: [bundled, CLI_FLAG], old: own }
    : { cli: own, old: null };
}

/** Marks the script the app writes, so it never overwrites someone else's `penmoss`. */
export const MARKER = '# Written by Penmoss for Mac: runs the penmoss CLI in the app (A992).';
/** The text of the app's `penmoss` script running `cli`, the person's arguments after it. */
export function cliScript(cli: readonly string[]): string {
  return `#!/bin/sh\n${MARKER}\nexec ${cli.map(shellWord).join(' ')} "$@"\n`;
}

/** How to give an agent an MCP server: Claude Code's commands and Codex's lines. */
export interface AgentServerLines {
  /** The MCP server's name in the agent's configuration. */
  readonly server: string;
  /** `claude mcp add …`, to paste into a terminal. */
  readonly claude: string;
  /**
   * The same with `--channel` (T60, A1063, A1073): the server is also the channel that brings
   * Claude Code the comments Ryan sends to this session.
   */
  readonly claudeChannel: string;
  /** How Claude Code is started so it loads that channel: `claude --dangerously-load-… server:<server>`. */
  readonly claudeLaunch: string;
  /** The lines for Codex's `~/.codex/config.toml`. */
  readonly codex: string;
}

/** A word for a shell: as is when it is plain, in single quotes otherwise. */
export function shellWord(word: string): string {
  return /^[A-Za-z0-9_./:=@%+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}

/** A TOML basic string. */
const tomlString = (text: string) =>
  `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`;

/** The lines that give an agent the MCP server `server`, run as `words` (the app's binary first). */
export function serverLines(server: string, words: readonly string[]): AgentServerLines {
  const [command = '', ...args] = words;
  const claude = (extra: readonly string[]) =>
    ['claude', 'mcp', 'add', server, '--', ...words, ...extra].map(shellWord).join(' ');
  return {
    server,
    claude: claude([]),
    claudeChannel: claude(['--channel']),
    claudeLaunch: ['claude', '--dangerously-load-development-channels', `server:${server}`]
      .map(shellWord)
      .join(' '),
    codex: [
      `[mcp_servers.${tomlString(server)}]`,
      `command = ${tomlString(command)}`,
      `args = [${args.map(tomlString).join(', ')}]`,
    ].join('\n'),
  };
}
