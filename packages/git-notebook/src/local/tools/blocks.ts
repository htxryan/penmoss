/**
 * Agent tools for a plugin's block type (PEN-296 T5, P10): from each block type that is on, the
 * host makes `read_<id>` (a note's blocks of the type, or one's source), `create_<id>` (a new
 * block from its source) and `update_<id>` (a block's new source), named by the block's id
 * (`create_excalidraw`), with its guide for agents; and the plugin's own tools for the block.
 * No plugin code runs here: a block's picture is drawn by the host's `render`, else linked as
 * the placeholder every app redraws.
 */
import type { BlockPicture } from '../blocks';
import type { LocalNotebook } from '../notebook';
import type { CodeToolSpec } from './kinds';
import type { ObjectSchema, Schema } from './schema';
import type { Handler, ToolSpec } from './shared';

/** What a block's code tool is given: its source file's text, and the agent's arguments. */
interface BlockToolInput {
  readonly source: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** One block type whose tools a server offers. */
export interface BlockToolSpec {
  /** `<plugin id>/<block id>`. */
  readonly block: string;
  /** The block's own id, which names its tools (`excalidraw`). */
  readonly id: string;
  /** Its name, as people read it (`Excalidraw Diagram`), and a new block's alt text. */
  readonly name: string;
  readonly pluginName: string;
  /** The source attachment's extension (`excalidraw`). */
  readonly source: string;
  /** The picture's (`svg`). */
  readonly picture: string;
  readonly guide: string | null;
  readonly shipped: boolean;
  readonly notebooks: readonly string[] | null;
  /** The plugin's tools for the block; one that writes gives the new source. */
  readonly code: readonly CodeToolSpec<BlockToolInput, string>[];
  /** Draws a block from its source here, or null (the placeholder is linked). */
  readonly render?: (source: string) => Promise<BlockPicture | null>;
  /** Its view in an agent's chat: an MCP App's HTML (its manifest's `agentView`); null when none. */
  readonly view?: (() => Promise<string | null>) | null;
}

/** An MCP App view's resource address for a block type. */
export function blockViewUri(spec: Pick<BlockToolSpec, 'block'>): string {
  return `ui://penmoss/blocks/${spec.block}`;
}

/** The MCP Apps extension (SEP-1865) and the one view type it has. */
const MCP_APPS = 'io.modelcontextprotocol/ui';
export const MCP_APP_MIME = 'text/html;profile=mcp-app';

/** Whether a client's `initialize` capabilities say it shows MCP App views. */
export function showsAppViews(capabilities: unknown): boolean {
  const extensions = (capabilities as { extensions?: Record<string, unknown> } | null)?.extensions;
  const ui = extensions?.[MCP_APPS] as { mimeTypes?: unknown } | undefined;
  return Array.isArray(ui?.mimeTypes) && ui.mimeTypes.includes(MCP_APP_MIME);
}

type BlockAction = 'read' | 'create' | 'update' | 'code';

/** A block type's tool: its spec, handler, and which block type and action it is. */
export interface BlockTool extends ToolSpec {
  readonly blockSpec: BlockToolSpec;
  readonly action: BlockAction;
  readonly codeTool?: CodeToolSpec<BlockToolInput, string>;
}

/** The part of a block type's tool names its id gives: `excalidraw`, `mind_map`. */
function blockWord(id: string): string {
  return id.replace(/-/g, '_');
}

const MAX_GUIDE_IN_DESCRIPTION = 4_000;

const NOTE: Schema = {
  type: 'string',
  maxLength: 80,
  description: 'The note’s id (26 characters) or its short id.',
};
const BLOCK: Schema = {
  type: 'string',
  maxLength: 200,
  description:
    'The block, by its source file’s path in the note (attachments/<sha256>.<ext>), as read_note shows it: [![…](picture)](source).',
};
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const object = (properties: Record<string, Schema>, required: readonly string[]): ObjectSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

function guided(spec: BlockToolSpec): string {
  if (!spec.guide) return '';
  const guide =
    spec.guide.length > MAX_GUIDE_IN_DESCRIPTION
      ? `${spec.guide.slice(0, MAX_GUIDE_IN_DESCRIPTION)}…`
      : spec.guide;
  return `\n\nHow to make a good ${spec.name}:\n${guide.trim()}`;
}

/** A code tool's title: its name in words, `count_cards` → `Count cards`. */
const titled = (name: string) => {
  const words = name.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The handler of one block type's tool. */
function blockHandler(
  spec: BlockToolSpec,
  action: BlockAction,
  codeTool?: CodeToolSpec<BlockToolInput, string>,
): Handler {
  const ext = spec.source;
  /** Its picture, drawn here when the host can; null links the placeholder. */
  const draw = async (text: string): Promise<BlockPicture | null> => {
    try {
      return (await spec.render?.(text)) ?? null;
    } catch {
      return null;
    }
  };
  const shown = (block: { source: string; picture: string; drawn: boolean }) => ({
    block: block.source,
    picture: block.picture,
    drawn: block.drawn,
  });
  switch (action) {
    case 'read':
      return async (notebook: LocalNotebook, args) => {
        const id = args['id'] as string;
        const wanted = args['block'] as string | undefined;
        if (wanted === undefined) {
          const blocks = notebook.blocksIn(id, ext).map(shown);
          return {
            data: { id, blocks },
            ...(blocks.length === 0 ? { text: [`The note has no ${spec.name} blocks.`] } : {}),
          };
        }
        const { block, text } = await notebook.readBlock(id, ext, wanted);
        return { data: { id, ...shown(block), source: text } };
      };
    case 'create':
      return async (notebook, args) => {
        const id = args['id'] as string;
        const text = args['text'] as string;
        const made = await notebook.createBlock({
          id,
          ext,
          name: spec.name,
          text,
          picture: await draw(text),
          ...(args['heading'] !== undefined ? { heading: args['heading'] as string } : {}),
        });
        // The source is for a view in the agent's chat (MCP Apps); the agent wrote it, so the words
        // it reads leave it out.
        return {
          data: { id, ...shown(made.block), baseVersion: made.baseVersion, source: text },
          text: [JSON.stringify({ id, ...shown(made.block), baseVersion: made.baseVersion })],
        };
      };
    case 'update':
      return async (notebook, args) => {
        const id = args['id'] as string;
        const text = args['text'] as string;
        const done = await notebook.updateBlock({
          id,
          ext,
          source: args['block'] as string,
          text,
          picture: await draw(text),
        });
        const said = {
          id,
          ...shown(done.block),
          ...(done.same ? { changed: false } : {}),
          baseVersion: done.baseVersion,
        };
        return { data: { ...said, source: text }, text: [JSON.stringify(said)] };
      };
    case 'code':
      return async (notebook, args) => {
        const code = codeTool!;
        const id = args['id'] as string;
        const { block, text } = await notebook.readBlock(id, ext, args['block'] as string);
        const rest = { ...args };
        delete rest['id'];
        delete rest['block'];
        const answer = await code.run({ source: text, args: rest });
        if ('error' in answer)
          return { error: `${code.name} stopped: ${answer.error}`, result: 'failed' };
        if (!code.writes || answer.change === undefined || answer.change === text) {
          return {
            data: { id, block: block.source, result: answer.text, source: text },
            text: [answer.text],
          };
        }
        const done = await notebook.updateBlock({
          id,
          ext,
          source: block.source,
          text: answer.change,
          picture: await draw(answer.change),
        });
        return {
          data: {
            id,
            result: answer.text,
            ...shown(done.block),
            baseVersion: done.baseVersion,
            source: answer.change,
          },
          text: [answer.text],
        };
      };
  }
}

/** Every tool of one block type, its code tools last. */
function blockToolDefinitions(spec: BlockToolSpec): readonly BlockTool[] {
  const word = blockWord(spec.id);
  const tool = (
    action: BlockAction,
    name: string,
    title: string,
    description: string,
    inputSchema: ObjectSchema,
    annotations: BlockTool['annotations'],
    write: boolean,
    codeTool?: CodeToolSpec<BlockToolInput, string>,
  ): BlockTool => ({
    name,
    title,
    description,
    inputSchema,
    annotations: { title, ...annotations },
    write,
    blockSpec: spec,
    action,
    route: { note: true },
    ...(codeTool ? { codeTool } : {}),
    handler: blockHandler(spec, action, codeTool),
  });
  const source: Schema = {
    type: 'string',
    description: `The block’s source file’s whole text (a .${spec.source} file).`,
  };
  const block = `${spec.pluginName}'s ${spec.name} block (a picture in a note linked to its .${spec.source} source file)`;
  return [
    tool(
      'read',
      `read_${word}`,
      `Read ${spec.name} blocks`,
      `Lists the note's ${spec.name} blocks (each one's source path, and whether its picture is drawn), or with block gives one's source text. ${block}.`,
      object({ id: NOTE, block: BLOCK }, ['id']),
      READ,
      false,
    ),
    tool(
      'create',
      `create_${word}`,
      `Create a ${spec.name} block`,
      `Adds a ${block} at the end of the note, or of the section under heading, from its source text. Its picture is drawn from the source.${guided(spec)}`,
      object(
        {
          id: NOTE,
          text: source,
          heading: {
            type: 'string',
            maxLength: 500,
            description: 'Add it at the end of this heading’s section instead.',
          },
        },
        ['id', 'text'],
      ),
      WRITE,
      true,
    ),
    tool(
      'update',
      `update_${word}`,
      `Update a ${spec.name} block`,
      `Gives a ${block} new source text; its picture is drawn again. Every copy of the block in the note changes.${guided(spec)}`,
      object({ id: NOTE, block: BLOCK, text: source }, ['id', 'block', 'text']),
      WRITE,
      true,
    ),
    ...spec.code.map((code) =>
      tool(
        'code',
        code.name,
        titled(code.name),
        `${code.description} (${spec.pluginName}'s tool for a ${spec.name} block: ${code.writes ? 'it may change the block' : 'it reads the block’s source and changes nothing'}.)`,
        object({ id: NOTE, block: BLOCK, ...code.input.properties }, [
          'id',
          'block',
          ...(code.input.required ?? []),
        ]),
        code.writes ? WRITE : READ,
        code.writes,
        code,
      ),
    ),
  ];
}

/**
 * The tools of every block type given, in order, Penmoss's own first: a block type whose own
 * tools collide with a taken name gives none; a colliding code tool is left out.
 */
export function blockTools(
  specs: readonly BlockToolSpec[],
  taken: ReadonlySet<string>,
): readonly BlockTool[] {
  const names = new Set(taken);
  const out: BlockTool[] = [];
  const ordered = [...specs].sort((a, b) => Number(b.shipped) - Number(a.shipped));
  for (const spec of ordered) {
    const tools = blockToolDefinitions(spec);
    const own = tools.filter((each) => each.action !== 'code');
    if (own.some((each) => names.has(each.name))) continue;
    for (const each of tools) {
      if (names.has(each.name)) continue;
      names.add(each.name);
      out.push(each);
    }
  }
  return out;
}
