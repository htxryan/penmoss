/**
 * What plugins give agents (PEN-296 T5, P7): each "files" kind and each block type of a plugin
 * that is on, with its guide and its code tools, which run in QuickJS. Nothing here knows any one
 * plugin: every kind, block and tool comes from a manifest and its files. The shapes are
 * `@penmoss/git-notebook`'s `KindToolSpec` and `BlockToolSpec`, which make the MCP tools.
 */
import type { Manifest, ToolInput, ToolManifest } from '../manifest';
import { SHIPPED_AGENT_FILES } from '../shipped-agent';
import { runCodeTool, type CodeAnswer, type CodeLimits } from './quickjs';

export { SHIPPED_AGENT_FILES };

/** A plugin whose kinds and blocks agents may use: its manifest and its text files, by path. */
export interface AgentPlugin {
  readonly manifest: Manifest;
  /** One of Penmoss's own (its tools are named in usage analytics). */
  readonly shipped: boolean;
  /** Its text files by the paths its manifest names (its guides, its tools' modules). */
  readonly files: ReadonlyMap<string, string>;
  /**
   * Reads a larger file when it is needed (a block's agent view: Penmoss's own are built into the
   * app's `plugins/` folder, not bundled with the server); null when the host can't.
   */
  readonly read?: (path: string) => Promise<string | null>;
}

/** What a kind's code tool is given: the item's text files and other files' paths. */
interface ItemInput {
  readonly files: Readonly<Record<string, string>>;
  readonly attachments: readonly string[];
  readonly args: Readonly<Record<string, unknown>>;
}

/** What a block's code tool is given: the block's source file's text. */
interface BlockInput {
  readonly source: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** What a code tool answered: its text, and what it changes (only a tool that `writes`). */
type CodeResult<Change> =
  | { readonly text: string; readonly change?: Change }
  | { readonly error: string; readonly engine?: true };

/** An item's files a tool writes (text) or removes (null), by path. */
type ItemChange = Readonly<Record<string, string | null>>;

/** A plugin's code tool, as the MCP server runs it. */
interface AgentCodeTool<Input, Change> {
  readonly name: string;
  readonly description: string;
  readonly input: ToolInput;
  readonly writes: boolean;
  run(input: Input): Promise<CodeResult<Change>>;
}

/** One kind's tools' spec (git-notebook's `KindToolSpec`). */
export interface AgentKind {
  readonly kind: string;
  readonly name: string;
  readonly pluginName: string;
  readonly ext: string;
  readonly guide: string | null;
  readonly shipped: boolean;
  readonly notebooks: readonly string[] | null;
  readonly code: readonly AgentCodeTool<ItemInput, ItemChange>[];
}

/** One block type's tools' spec (git-notebook's `BlockToolSpec`). */
export interface AgentBlock {
  /** `<plugin id>/<block id>`. */
  readonly block: string;
  /** Its own id, which names its tools: `excalidraw` → `create_excalidraw`. */
  readonly id: string;
  readonly name: string;
  readonly pluginName: string;
  /** The source attachment's extension (`excalidraw`), and the picture's (`svg`). */
  readonly source: string;
  readonly picture: string;
  readonly guide: string | null;
  readonly shipped: boolean;
  readonly notebooks: readonly string[] | null;
  /** Its code tools; one that changes the block gives its new source. */
  readonly code: readonly AgentCodeTool<BlockInput, string>[];
  /** Its view in an agent's chat (an MCP App's HTML), read when a client asks; null when none. */
  readonly view: (() => Promise<string | null>) | null;
}

/** What a writing tool's answer changes: nothing (null), a change, or a problem with it. */
type Read<Change> = null | { readonly change: Change } | { readonly problem: string };

/** Most of a guide that goes into a tool's words. */
const MAX_GUIDE = 8_000;

/** Most of what a tool's answer says. */
const MAX_TEXT = 60_000;

const guideOf = (files: ReadonlyMap<string, string>, path: string | undefined) => {
  const guide = path ? (files.get(path) ?? null) : null;
  return guide === null ? null : guide.slice(0, MAX_GUIDE);
};

/** What a tool answered and, for one that `writes`, what it changes. */
function resultOf<Change>(
  answer: CodeAnswer,
  writes: boolean,
  read: (value: Record<string, unknown>) => Read<Change>,
): CodeResult<Change> {
  if ('error' in answer) return answer;
  const value = answer.value;
  if (!writes || typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { text: answer.text.slice(0, MAX_TEXT) };
  }
  const record = value as Record<string, unknown>;
  const said = record['text'];
  if (said !== undefined && typeof said !== 'string') {
    return { error: 'its answer’s text is not a string' };
  }
  const found = read(record);
  if (found !== null && 'problem' in found) return { error: found.problem };
  const text = (said ?? (found === null ? answer.text : 'Done.')).slice(0, MAX_TEXT);
  return found === null ? { text } : { text, change: found.change };
}

/** `{files: {path: text | null}}`, an item's files to write or remove. */
function itemChange(record: Record<string, unknown>): Read<ItemChange> {
  const files = record['files'];
  if (files === undefined) return null;
  if (typeof files !== 'object' || files === null || Array.isArray(files)) {
    return { problem: 'its answer’s files must be an object of paths' };
  }
  const out: Record<string, string | null> = {};
  for (const [path, text] of Object.entries(files as Record<string, unknown>)) {
    if (text !== null && typeof text !== 'string') {
      return { problem: `its answer gives ${path} as neither text nor null` };
    }
    out[path] = text;
  }
  return { change: out };
}

function codeTool<Input, Change>(
  tool: ToolManifest,
  files: ReadonlyMap<string, string>,
  limits: CodeLimits | undefined,
  read: (value: Record<string, unknown>) => Read<Change>,
): AgentCodeTool<Input, Change> {
  return {
    name: tool.name,
    description: tool.description,
    input: tool.input,
    writes: tool.writes,
    run: async (input) =>
      resultOf(
        await runCodeTool({ path: tool.module, files, input, ...(limits ? { limits } : {}) }),
        tool.writes,
        read,
      ),
  };
}

/**
 * Every "files" kind of these plugins (each one on where `notebooks` says: null, every notebook
 * served), with its guide and the code tools that are for it.
 */
export function agentKinds(
  plugins: readonly AgentPlugin[],
  notebooks: readonly string[] | null = null,
  limits?: CodeLimits,
): AgentKind[] {
  return plugins.flatMap(({ manifest, files, shipped }) =>
    manifest.kinds
      .filter((kind) => kind.storage === 'files')
      .map((kind) => ({
        kind: `${manifest.id}/${kind.id}`,
        name: kind.name,
        pluginName: manifest.name,
        ext: kind.extension,
        guide: guideOf(files, kind.agentGuide),
        shipped,
        notebooks,
        code: manifest.tools
          .filter((tool) => tool.for === `kind:${kind.id}`)
          .map((tool) => codeTool<ItemInput, ItemChange>(tool, files, limits, itemChange)),
      })),
  );
}

/** Every block type of these plugins, with its guide and the code tools that are for it. */
export function agentBlocks(
  plugins: readonly AgentPlugin[],
  notebooks: readonly string[] | null = null,
  limits?: CodeLimits,
): AgentBlock[] {
  return plugins.flatMap(({ manifest, files, shipped, read }) =>
    manifest.blocks.map((block) => ({
      block: `${manifest.id}/${block.id}`,
      id: block.id,
      name: block.name,
      pluginName: manifest.name,
      source: block.source,
      picture: block.picture,
      guide: guideOf(files, block.agentGuide),
      shipped,
      notebooks,
      code: manifest.tools
        .filter((tool) => tool.for === `block:${block.id}`)
        .map((tool) => codeTool<BlockInput, string>(tool, files, limits, blockSource)),
      view: block.agentView
        ? async () => files.get(block.agentView!) ?? (await read?.(block.agentView!)) ?? null
        : null,
    })),
  );
}

/** A block tool's new source: `{source: text}`. */
function blockSource(record: Record<string, unknown>): Read<string> {
  const source = record['source'];
  if (source === undefined) return null;
  return typeof source === 'string'
    ? { change: source }
    : { problem: 'its answer’s source is not text' };
}

/** The same specs from several notebooks, as one each, on where it is on. */
function mergeByNotebook<T extends { readonly notebooks: readonly string[] | null }>(
  perNotebook: ReadonlyMap<string, readonly T[]>,
  key: (each: T) => string,
): T[] {
  const merged = new Map<string, T>();
  for (const [notebook, specs] of perNotebook) {
    for (const spec of specs) {
      const seen = merged.get(key(spec));
      merged.set(key(spec), {
        ...(seen ?? spec),
        notebooks: [...(seen?.notebooks ?? []), notebook],
      });
    }
  }
  return [...merged.values()];
}

/** Kinds from several notebooks (`mergeByNotebook` by kind). */
export const mergeAgentKinds = (perNotebook: ReadonlyMap<string, readonly AgentKind[]>) =>
  mergeByNotebook(perNotebook, (each) => each.kind);

/** Block types from several notebooks (`mergeByNotebook` by block type). */
export const mergeAgentBlocks = (perNotebook: ReadonlyMap<string, readonly AgentBlock[]>) =>
  mergeByNotebook(perNotebook, (each) => each.block);
