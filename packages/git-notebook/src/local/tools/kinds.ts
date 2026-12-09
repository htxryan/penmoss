/**
 * Agent tools for a plug-in's kind of item (PEN-296 T5, P7): from each "files" kind that is on,
 * the host makes the same tools a third-party kind gets as Pages does: create, read, write,
 * edit, delete and rename a file, named by the kind (`create_page`, `read_page`,
 * `write_page_file`…), with the kind's guide for agents in their words and the server's. A
 * plug-in's own code tools (`check_page`) run its module in a sandbox the host gives (QuickJS).
 * No plug-in code runs here: these tools only change the item's files, as its frames do.
 */
import type { ObjectSchema, Schema } from './schema';
import type { ToolDefinition } from './definitions';

/**
 * A plug-in's code tool's answer: what to tell the agent and, from a tool that writes, what it
 * changes; or why it stopped.
 */
type CodeToolAnswer<Change> =
  { readonly text: string; readonly change?: Change } | { readonly error: string };

/** A code tool's own arguments (its manifest's `input`), besides the item or block. */
interface CodeToolInput {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
}

/** A plug-in's code tool (`tools` in its manifest), run by the host's sandbox. */
export interface CodeToolSpec<Input = ItemToolInput, Change = ItemToolChange> {
  /** Its name, as the manifest gives it (`check_page`). */
  readonly name: string;
  readonly description: string;
  readonly input: CodeToolInput;
  /** It may change what it works on. */
  readonly writes: boolean;
  run(input: Input): Promise<CodeToolAnswer<Change>>;
}

/** What a kind's code tool is given: the item's text files, its other files' paths, the args. */
interface ItemToolInput {
  readonly files: Readonly<Record<string, string>>;
  readonly attachments: readonly string[];
  readonly args: Readonly<Record<string, unknown>>;
}

/** An item's files a tool writes (text) or removes (null), by path. */
type ItemToolChange = Readonly<Record<string, string | null>>;

/** One "files" kind whose tools a server offers (PEN-296 T5). */
export interface KindToolSpec {
  /** `app.penmoss.pages/page`. */
  readonly kind: string;
  /** The kind's name, as people read it (`Page`). */
  readonly name: string;
  /** The plug-in's name (`Pages`). */
  readonly pluginName: string;
  /** Its items' directory extension (`page`). */
  readonly ext: string;
  /** The kind's guide for agents (its manifest's `agentGuide`), or null. */
  readonly guide: string | null;
  /** One of Penmoss's own plug-ins: usage analytics name its tools; others' are `plugin.tool`. */
  readonly shipped: boolean;
  /** The notebooks (by name) where the kind is on; null: every notebook served. */
  readonly notebooks: readonly string[] | null;
  readonly code: readonly CodeToolSpec[];
}

/** A kind's tool: its definition, and which kind and action it is. */
export interface KindTool extends ToolDefinition {
  readonly kindSpec: KindToolSpec;
  readonly action: KindAction;
  /** For a code tool, the plug-in's tool. */
  readonly codeTool?: CodeToolSpec;
}

type KindAction = 'create' | 'read' | 'write' | 'edit' | 'delete' | 'rename' | 'code';

/** The part of a kind's tool names its id gives: `page`, `garden_plan`. */
function kindWord(kind: string): string {
  return kind.slice(kind.indexOf('/') + 1).replace(/-/g, '_');
}

/** A guide's words in a tool description: trimmed to what a description holds. */
const MAX_GUIDE_IN_DESCRIPTION = 4_000;

const ID = (name: string): Schema => ({
  type: 'string',
  maxLength: 80,
  description: `The ${name}'s id (26 characters) or its short id, from create_…, search_notes, list_recent or list_folder.`,
});
const PATH: Schema = {
  type: 'string',
  maxLength: 200,
  description: 'The file’s path inside the item, such as index.html or js/app.js.',
};
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const DESTROY = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

const object = (properties: Record<string, Schema>, required: readonly string[]): ObjectSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

/** The guide, as a description's last paragraph. */
function guided(spec: KindToolSpec): string {
  if (!spec.guide) return '';
  const guide =
    spec.guide.length > MAX_GUIDE_IN_DESCRIPTION
      ? `${spec.guide.slice(0, MAX_GUIDE_IN_DESCRIPTION)}…`
      : spec.guide;
  return `\n\nHow to make a good ${spec.name.toLowerCase()}:\n${guide.trim()}`;
}

/** Every tool of one kind, its code tools last. */
function kindToolDefinitions(spec: KindToolSpec): readonly KindTool[] {
  const word = kindWord(spec.kind);
  const thing = spec.name.toLowerCase();
  const tool = (
    action: KindAction,
    name: string,
    title: string,
    description: string,
    inputSchema: ObjectSchema,
    annotations: KindTool['annotations'],
    write: boolean,
  ): KindTool => ({
    name,
    title,
    description,
    inputSchema,
    annotations: { title, ...annotations },
    write,
    kindSpec: spec,
    action,
    route: action === 'create' ? { folder: 'folderId' } : { note: true },
  });
  const files: Schema = {
    type: 'object',
    description: `Its first text files, by path: {"index.html": "<!doctype html>…"}.`,
  };
  return [
    tool(
      'create',
      `create_${word}`,
      `Create a ${thing}`,
      `Creates a ${thing} (${spec.pluginName}'s kind of item: a folder of files kept in the notebook as one item), with its title and first files, and returns its id.${guided(spec)}`,
      object(
        {
          title: { type: 'string', maxLength: 200, description: `The ${thing}'s title.` },
          folderId: {
            type: ['string', 'null'],
            description:
              'The folder it goes in, from list_folder; null or left out for the top level.',
          },
          files,
        },
        ['title'],
      ),
      WRITE,
      true,
    ),
    tool(
      'read',
      `read_${word}`,
      `Read a ${thing}`,
      `Reads a ${thing}: its title, folder and files, with each text file's text (or only path's, when given). Pictures and fonts are listed by path.${guided(spec)}`,
      object({ id: ID(thing), path: PATH }, ['id']),
      READ,
      false,
    ),
    tool(
      'write',
      `write_${word}_file`,
      `Write a ${thing} file`,
      `Makes one text file of a ${thing} hold text, creating it when it isn't there. Prefer edit_${word}_file for a small change to a long file: others may be editing it too.`,
      object(
        {
          id: ID(thing),
          path: PATH,
          text: { type: 'string', description: 'The file’s whole text.' },
        },
        ['id', 'path', 'text'],
      ),
      WRITE,
      true,
    ),
    tool(
      'edit',
      `edit_${word}_file`,
      `Edit a ${thing} file`,
      `Replaces text in one text file of a ${thing}: find must occur exactly once, unless all is true.`,
      object(
        {
          id: ID(thing),
          path: PATH,
          find: { type: 'string', description: 'The exact text to find.' },
          replace: { type: 'string', description: 'What to put in its place.' },
          all: { type: 'boolean', description: 'Replace every occurrence (default false).' },
        },
        ['id', 'path', 'find', 'replace'],
      ),
      WRITE,
      true,
    ),
    tool(
      'delete',
      `delete_${word}_file`,
      `Delete a ${thing} file`,
      `Deletes one file of a ${thing}. The ${thing}'s history keeps it.`,
      object({ id: ID(thing), path: PATH }, ['id', 'path']),
      DESTROY,
      true,
    ),
    tool(
      'rename',
      `rename_${word}_file`,
      `Rename a ${thing} file`,
      `Moves one file of a ${thing} to another path. Update what names it (links, imports) yourself.`,
      object({ id: ID(thing), from: PATH, to: PATH }, ['id', 'from', 'to']),
      WRITE,
      true,
    ),
    ...spec.code.map((code): KindTool => ({
      ...tool(
        'code',
        code.name,
        code.name.charAt(0).toUpperCase() + code.name.slice(1).replace(/_/g, ' '),
        `${code.description} (${spec.pluginName}'s tool for a ${thing}: ${code.writes ? `it may change the ${thing}'s files` : `it reads the ${thing}'s files and changes nothing`}.)`,
        object({ id: ID(thing), ...code.input.properties }, ['id', ...(code.input.required ?? [])]),
        code.writes ? WRITE : READ,
        code.writes,
      ),
      codeTool: code,
    })),
  ];
}

/**
 * The tools of every kind given, in order: a kind or code tool whose name another tool has
 * already (the server's own, or an earlier kind's) is left out, so a plug-in can't take a tool's
 * name. Penmoss's own kinds come first.
 */
export function kindTools(
  specs: readonly KindToolSpec[],
  taken: ReadonlySet<string>,
): readonly KindTool[] {
  const names = new Set(taken);
  const out: KindTool[] = [];
  const ordered = [...specs].sort((a, b) => Number(b.shipped) - Number(a.shipped));
  for (const spec of ordered) {
    const tools = kindToolDefinitions(spec);
    const own = tools.filter((each) => each.action !== 'code');
    // A kind whose own tools collide gives none: half a kind's tools would mislead.
    if (own.some((each) => names.has(each.name))) continue;
    for (const each of tools) {
      if (names.has(each.name)) continue;
      names.add(each.name);
      out.push(each);
    }
  }
  return out;
}
