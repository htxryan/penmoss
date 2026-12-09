/**
 * Every tool plug-ins give agents (PEN-296 T5): their kinds' and block types' tools, made from
 * what the host says is on, and `list_plugins`, which says the same at any time. The server
 * knows no plug-in: names, guides and tools all come from the host's specs.
 */
import { blockTools, type BlockTool, type BlockToolSpec } from './blocks';
import type { ToolDefinition } from './definitions';
import { kindTools, type KindTool, type KindToolSpec } from './kinds';

/** What the host says plug-ins add here now. */
export interface PluginSpecs {
  readonly kinds: readonly KindToolSpec[];
  readonly blocks: readonly BlockToolSpec[];
}

export type PluginTool = KindTool | BlockTool;

/** What every plug-in tool's owner (a kind or a block type) has. */
export interface PluginOwner {
  /** `<plugin id>/<kind or block id>`. */
  readonly id: string;
  readonly what: 'kind' | 'block';
  readonly name: string;
  readonly pluginName: string;
  readonly guide: string | null;
  readonly shipped: boolean;
  readonly notebooks: readonly string[] | null;
}

/** A plug-in tool's kind or block type; null for the server's own tools. */
export function pluginOwner(tool: ToolDefinition): PluginOwner | null {
  const kind = (tool as Partial<KindTool>).kindSpec;
  const owner = (id: string, what: 'kind' | 'block', spec: KindToolSpec | BlockToolSpec) => ({
    id,
    what,
    name: spec.name,
    pluginName: spec.pluginName,
    guide: spec.guide,
    shipped: spec.shipped,
    notebooks: spec.notebooks,
  });
  if (kind) return owner(kind.kind, 'kind', kind);
  const block = (tool as Partial<BlockTool>).blockSpec;
  if (block) return owner(block.block, 'block', block);
  return null;
}

/** The tools of what plug-ins add, kinds first: none takes a name already taken. */
export function pluginTools(specs: PluginSpecs, taken: ReadonlySet<string>): PluginTool[] {
  const kinds = kindTools(specs.kinds, taken);
  const names = new Set([...taken, ...kinds.map((each) => each.name)]);
  return [...kinds, ...blockTools(specs.blocks, names)];
}

/** The tools grouped by their owner, in order. */
function byOwner(
  tools: readonly PluginTool[],
): Map<string, { owner: PluginOwner; tools: PluginTool[] }> {
  const out = new Map<string, { owner: PluginOwner; tools: PluginTool[] }>();
  for (const tool of tools) {
    const owner = pluginOwner(tool)!;
    const entry = out.get(owner.id) ?? { owner, tools: [] };
    entry.tools.push(tool);
    out.set(owner.id, entry);
  }
  return out;
}

/** "a" or "an", by the word's first sound (as far as its first letter says). */
const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a');

const thing = (owner: PluginOwner) => {
  const name = owner.what === 'kind' ? owner.name.toLowerCase() : `${owner.name} block`;
  return `${article(name)} ${name}`;
};

/** What the server's instructions say of what plug-ins add. */
export function pluginInstructions(tools: readonly PluginTool[]): string {
  const lines: string[] = [];
  for (const { owner, tools: list } of byOwner(tools).values()) {
    const names = list.map((each) => each.name).join(', ');
    lines.push(
      owner.what === 'kind'
        ? `- ${thing(owner)} (kind ${owner.id}, from the ${owner.pluginName} plug-in) is an item, not a note: the note tools refuse it. Make and change one with ${names}.`
        : `- ${thing(owner)} (from the ${owner.pluginName} plug-in) is a picture in a note linked to its source file. Read, make and change one with ${names}, never by editing its links.`,
    );
    if (owner.guide) {
      lines.push(`  How to make a good one: ${owner.guide.trim().replace(/\n+/g, ' ')}`);
    }
  }
  return lines.join('\n');
}

/**
 * `list_plugins`: what plug-ins add here as they are now, with how to make each and the tools
 * that do. Always listed where the host has plug-ins, so an agent can ask at any time, whatever
 * its client did with the tool list.
 */
export const LIST_PLUGINS: ToolDefinition = {
  name: 'list_plugins',
  title: 'List what plug-ins add',
  description:
    'What plug-ins add to the notebook as they are on now: kinds of item besides notes and bases (a page…) and kinds of block in notes (a drawing…), each with its plug-in, its tools and its guide to making one well. Call it before making or changing something of a kind you don’t know, or when a plug-in’s tool is missing. With name, only that kind or block.',
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        maxLength: 100,
        description:
          'One kind or block by its id (app.penmoss.pages/page) or its name (Page, Excalidraw Diagram)',
      },
    },
    additionalProperties: false,
  },
  write: false,
  annotations: { title: 'List what plug-ins add', readOnlyHint: true, openWorldHint: false },
};

/** `list_plugins`' answer, from the plug-ins' tools as they are now. */
export function describePlugins(
  tools: readonly PluginTool[],
  only?: string,
): { data: Record<string, unknown>; text: string[] } | { error: string } {
  const wanted = only?.trim().toLowerCase();
  const out = [...byOwner(tools).values()]
    .filter(
      ({ owner }) =>
        wanted === undefined ||
        owner.id.toLowerCase() === wanted ||
        owner.name.toLowerCase() === wanted,
    )
    .map(({ owner, tools: list }) => ({
      what: owner.what,
      id: owner.id,
      name: owner.name,
      plugin: owner.pluginName,
      ...(owner.notebooks === null ? {} : { notebooks: owner.notebooks }),
      tools: list.map((tool) => ({ name: tool.name, does: tool.title })),
      guide: owner.guide,
    }));
  if (wanted !== undefined && out.length === 0) {
    return {
      error: `Nothing called “${only}” is on here. Call list_plugins without name for what is; a plug-in from the notebook is on only once turned on in Settings → Plug-Ins on this device (penmoss plugin on <id> for the CLI).`,
    };
  }
  const text =
    out.length === 0
      ? ['No plug-in adds anything here: notes and bases are all there is.']
      : out.map((each) =>
          [
            `${each.name} (${each.what} ${each.id}, from the ${each.plugin} plug-in${each.notebooks ? `, on in ${each.notebooks.join(', ')}` : ''})`,
            `Tools: ${each.tools.map((tool) => tool.name).join(', ')}`,
            ...(each.guide ? [`Guide:\n${each.guide.trim()}`] : []),
          ].join('\n'),
        );
  return { data: { plugins: out }, text };
}
