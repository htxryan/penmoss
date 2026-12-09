/**
 * Plug-ins on this machine's CLI (PEN-296 T5): like each app, the CLI is a device of its own
 * (P4). Which plug-ins it has turned on for each notebook, and what it allowed them, are kept in
 * `~/.penmoss/plugins.json`, never in the notebook: one shipped with Penmoss (Pages) is on until
 * turned off; one from the notebook is off until `penmoss plugin on`. The kinds of those that
 * are on get agent tools (`penmoss mcp`) and commands (`penmoss page …`).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitNotebookEngine } from '@penmoss/git-notebook';
import { PluginRegistry } from '@penmoss/plugins/registry';
import { SHIPPED } from '@penmoss/plugins/shipped';
import type { PluginStates } from '@penmoss/plugins/state';
import { notebookAgentSpecs, type NotebookAgentSpecs } from '@penmoss/plugins/agent';
import type { NotebookPlugins } from './io';

interface StatesFile {
  readonly version: 1;
  /** By notebook id: that notebook's plug-ins' states on this machine. */
  readonly notebooks: Readonly<Record<string, PluginStates>>;
}

/** `~/.penmoss/plugins.json`: each notebook's plug-ins' states on this machine. */
export class PluginStatesFile {
  private readonly path: string;

  constructor(home: string) {
    this.path = join(home, 'plugins.json');
  }

  private async load(): Promise<StatesFile> {
    const text = await readFile(this.path, 'utf8').catch(() => null);
    if (text === null) return { version: 1, notebooks: {} };
    try {
      const parsed = JSON.parse(text) as Partial<StatesFile>;
      const notebooks =
        typeof parsed.notebooks === 'object' && parsed.notebooks !== null ? parsed.notebooks : {};
      return { version: 1, notebooks };
    } catch {
      return { version: 1, notebooks: {} };
    }
  }

  async read(notebookId: string): Promise<PluginStates> {
    return (await this.load()).notebooks[notebookId] ?? {};
  }

  /** Changes one notebook's states (a temporary file renamed over the old). */
  async change(
    notebookId: string,
    change: (states: PluginStates) => PluginStates,
  ): Promise<PluginStates> {
    const file = await this.load();
    const next = change(file.notebooks[notebookId] ?? {});
    const written: StatesFile = {
      version: 1,
      notebooks: { ...file.notebooks, [notebookId]: next },
    };
    await mkdir(join(this.path, '..'), { recursive: true });
    const temporary = `${this.path}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(written, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.path);
    return next;
  }
}

/** A notebook's plug-ins with their states here: Penmoss's own and its `.penmoss/plugins/`. */
async function pluginRegistry(
  engine: GitNotebookEngine,
  states: PluginStates,
): Promise<PluginRegistry> {
  return new PluginRegistry(SHIPPED, await engine.notebookPlugins(), states);
}

/** One notebook's kinds and block types that get tools and commands here (on where `notebooks` says). */
export async function notebookPlugins(
  engine: GitNotebookEngine,
  states: PluginStates,
  notebooks: readonly string[] | null,
  shippedPlugins?: string,
): Promise<NotebookAgentSpecs> {
  return notebookAgentSpecs(
    engine,
    await pluginRegistry(engine, states),
    notebooks,
    shippedPlugins
      ? (folder, path) => readFile(join(shippedPlugins, folder, path), 'utf8').catch(() => null)
      : undefined,
  );
}

/** A session's plug-ins: its registry and kinds as `~/.penmoss/plugins.json` says now. */
export function sessionPlugins(
  engine: GitNotebookEngine,
  file: PluginStatesFile,
  notebookId: string,
  githubToken: () => Promise<string | null> = () => Promise.resolve(null),
): NotebookPlugins {
  return {
    setFolder: (folder, files) => engine.setPluginFolder(folder, files),
    githubToken,
    registry: async () => pluginRegistry(engine, await file.read(notebookId)),
    kinds: async () => (await notebookPlugins(engine, await file.read(notebookId), null)).kinds,
    change: async (change) => {
      await file.change(notebookId, change);
    },
  };
}

export type { NotebookAgentSpecs };
