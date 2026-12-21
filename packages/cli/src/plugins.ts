/**
 * Plugins on this machine's CLI (PEN-296 T5): like each app, the CLI is a device of its own
 * (P4). Which plugins it has turned on for each notebook, and what it allowed them, are kept in
 * `~/.penmoss/plugins.json`, never in the notebook. Every plugin is off until `penmoss plugin on`,
 * Penmoss's own too (A1953), except that the notebooks this machine already had when that rule
 * came keep Pages and Excalidraw on, once, as the apps do. The kinds of those that are on get
 * agent tools (`penmoss mcp`) and commands (`penmoss page …`).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitNotebookEngine } from '@penmoss/git-notebook';
import { PluginRegistry } from '@penmoss/plugins/registry';
import { SHIPPED } from '@penmoss/plugins/shipped';
import { keepOnceOn, type PluginStates } from '@penmoss/plugins/state';
import { notebookAgentSpecs, type NotebookAgentSpecs } from '@penmoss/plugins/agent';
import type { NotebookPlugins } from './io';
import { NotebookRegistry } from './notebooks/registry';
import { bestEffort } from '@penmoss/core/best-effort';

interface StatesFile {
  readonly version: 1;
  /** By notebook id: that notebook's plugins' states on this machine. */
  readonly notebooks: Readonly<Record<string, PluginStates>>;
  /** Set once the notebooks this machine had kept Pages and Excalidraw on (A1953). */
  readonly beganOff?: true;
}

/** `~/.penmoss/plugins.json`: each notebook's plugins' states on this machine. */
export class PluginStatesFile {
  private readonly path: string;

  constructor(private readonly home: string) {
    this.path = join(home, 'plugins.json');
  }

  private async load(): Promise<StatesFile> {
    const file = await this.parse();
    return file.beganOff ? file : this.keepOnceOn(file);
  }

  private async parse(): Promise<StatesFile> {
    const text = await readFile(this.path, 'utf8').catch(() => null);
    if (text === null) return { version: 1, notebooks: {} };
    try {
      const parsed = JSON.parse(text) as Partial<StatesFile>;
      const notebooks =
        typeof parsed.notebooks === 'object' && parsed.notebooks !== null ? parsed.notebooks : {};
      return { version: 1, notebooks, ...(parsed.beganOff === true ? { beganOff: true } : {}) };
    } catch {
      return { version: 1, notebooks: {} };
    }
  }

  /**
   * Once on a machine (A1953): each notebook it knows keeps Pages and Excalidraw on as they
   * were, unless turned off; notebooks added later start with every plugin off.
   */
  private async keepOnceOn(file: StatesFile): Promise<StatesFile> {
    const known = await new NotebookRegistry(this.home).read().catch(() => null);
    if (!known) return file;
    const notebooks: Record<string, PluginStates> = { ...file.notebooks };
    for (const entry of known.notebooks) {
      const id = entry.notebookId ?? entry.localId;
      notebooks[id] = keepOnceOn(notebooks[id] ?? {}, SHIPPED);
    }
    const next: StatesFile = { version: 1, notebooks, beganOff: true };
    await bestEffort(this.write(next));
    return next;
  }

  private async write(file: StatesFile): Promise<void> {
    await mkdir(join(this.path, '..'), { recursive: true });
    const temporary = `${this.path}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.path);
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
    await this.write({ ...file, notebooks: { ...file.notebooks, [notebookId]: next } });
    return next;
  }
}

/** A notebook's plugins with their states here: Penmoss's own and its `.penmoss/plugins/`. */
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

/** A session's plugins: its registry and kinds as `~/.penmoss/plugins.json` says now. */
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
