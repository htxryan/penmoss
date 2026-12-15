/**
 * Agent tools for a plugin's kind of item (PEN-296 T5, P7): from each "files" kind that is on,
 * the host makes the same tools a third-party kind gets as Pages does: create, read, write,
 * edit, delete and rename a file, named by the kind (`create_page`, `read_page`,
 * `write_page_file`…), with the kind's guide for agents in their words and the server's. A
 * plugin's own code tools (`check_page`) run its module in a sandbox the host gives (QuickJS).
 * No plugin code runs here: these tools only change the item's files, as its frames do.
 */
import type { PageDataSnapshot } from '@penmoss/model/page-data';
import type { ObjectSchema, Schema } from './schema';
import type { ToolDefinition } from './definitions';

/**
 * A plugin's code tool's answer: what to tell the agent and, from a tool that writes, what it
 * changes; or why it stopped.
 */
type CodeToolAnswer<Change> =
  | { readonly text: string; readonly change?: Change }
  /** `engine`: the host's sandbox couldn't load, so the tool never ran (PEN-335). */
  | { readonly error: string; readonly engine?: true };

/** A code tool's own arguments (its manifest's `input`), besides the item or block. */
interface CodeToolInput {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
}

/** A plugin's code tool (`tools` in its manifest), run by the host's sandbox. */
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

/** What a preview shows an item's page to (PEN-335): its size and how long it runs first. */
export interface ItemPreviewInput {
  readonly files: Readonly<Record<string, string>>;
  /** Its other files (pictures, fonts): their bytes, read when the page asks for them. */
  readonly attachment: (path: string) => Promise<Uint8Array | null>;
  readonly width: number;
  readonly height: number;
  readonly waitMs: number;
  /** Preview theme: 'light' or 'dark' (default 'light', PEN-342 T6). */
  readonly theme?: 'light' | 'dark';
  /** Current CRDT page-data snapshot to seed `window.penmoss.storage` & `window.storage`. */
  readonly pageData?: PageDataSnapshot;
}

/** What a preview saw: its script errors, what it couldn't fetch, and a picture of it. */
export type ItemPreviewAnswer =
  | {
      readonly errors: readonly string[];
      /** Addresses outside the item it asked for, which a preview never fetches. */
      readonly blocked: readonly string[];
      readonly png: Uint8Array | null;
    }
  | { readonly error: string };

/** The host's preview: loads an item's page out of sight (never on screen) and reports. */
export type ItemPreviewer = (input: ItemPreviewInput) => Promise<ItemPreviewAnswer>;

/** One "files" kind whose tools a server offers (PEN-296 T5). */
export interface KindToolSpec {
  /** `app.penmoss.pages/page`. */
  readonly kind: string;
  /** The kind's name, as people read it (`Page`). */
  readonly name: string;
  /** The plugin's name (`Pages`). */
  readonly pluginName: string;
  /** Its items' directory extension (`page`). */
  readonly ext: string;
  /** The kind's guide for agents (its manifest's `agentGuide`), or null. */
  readonly guide: string | null;
  /** One of Penmoss's own plugins: usage analytics name its tools; others' are `plugin.tool`. */
  readonly shipped: boolean;
  /** The notebooks (by name) where the kind is on; null: every notebook served. */
  readonly notebooks: readonly string[] | null;
  readonly code: readonly CodeToolSpec[];
  /** The host can run its items' pages out of sight (PEN-335): it gets `preview_<kind>`. */
  readonly preview?: ItemPreviewer;
}

/** A kind's tool: its definition, and which kind and action it is. */
export interface KindTool extends ToolDefinition {
  readonly kindSpec: KindToolSpec;
  readonly action: KindAction;
  /** For a code tool, the plugin's tool. */
  readonly codeTool?: CodeToolSpec;
}

type KindAction =
  | 'create'
  | 'read'
  | 'write'
  | 'writeFiles'
  | 'edit'
  | 'delete'
  | 'rename'
  | 'readData'
  | 'writeData'
  | 'preview'
  | 'code';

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
const BASE_VERSION = (thing: string): Schema => ({
  type: 'integer',
  minimum: 0,
  description: `The baseVersion read_… or your last change to this ${thing} returned: the change goes ahead only while the files it changes are as they were then. Leave it out only for a ${thing} no one else is editing.`,
});
const AS_OF: Schema = {
  type: 'string',
  maxLength: 40,
  description:
    'When it last changed as the user saw it (ISO 8601), from a copied reference: read it at least as new as that.',
};
const PULL: Schema = {
  type: 'boolean',
  description:
    'true: pull from the remote first, for changes made on other devices. Pass it on your first call of a turn, not on every call.',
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
      `Reads a ${thing}: its title, folder and files, with each text file's text (or only path's, when given), when it last changed (updatedAt) and its baseVersion: pass that to the tools that change it. Pictures and fonts are listed by path. A reference the user copied in Penmoss passes asOf: when this copy is older, the server pulls and waits a few seconds for it.${guided(spec)}`,
      object({ id: ID(thing), path: PATH, asOf: AS_OF, pull: PULL }, ['id']),
      READ,
      false,
    ),
    tool(
      'write',
      `write_${word}_file`,
      `Write a ${thing} file`,
      `Makes one text file of a ${thing} hold text, creating it when it isn't there. Prefer edit_${word}_file for a small change to a long file, and write_${word}_files to change several files at once: others may be editing it too.`,
      object(
        {
          id: ID(thing),
          path: PATH,
          text: { type: 'string', description: 'The file’s whole text.' },
          baseVersion: BASE_VERSION(thing),
        },
        ['id', 'path', 'text'],
      ),
      WRITE,
      true,
    ),
    tool(
      'writeFiles',
      `write_${word}_files`,
      `Write ${thing} files`,
      `Changes several files of a ${thing} in one go, all of them or none: each path's whole text, or null to delete that file. Use it when files depend on each other (HTML, its CSS and its JavaScript), so the ${thing} is never half changed.`,
      object(
        {
          id: ID(thing),
          files: {
            type: 'object',
            description: `By path, each file's whole text, or null to delete it: {"index.html": "…", "app.js": "…", "old.js": null}.`,
          },
          baseVersion: BASE_VERSION(thing),
        },
        ['id', 'files'],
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
          baseVersion: BASE_VERSION(thing),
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
      object({ id: ID(thing), path: PATH, baseVersion: BASE_VERSION(thing) }, ['id', 'path']),
      DESTROY,
      true,
    ),
    tool(
      'rename',
      `rename_${word}_file`,
      `Rename a ${thing} file`,
      `Moves one file of a ${thing} to another path. Update what names it (links, imports) yourself.`,
      object({ id: ID(thing), from: PATH, to: PATH, baseVersion: BASE_VERSION(thing) }, [
        'id',
        'from',
        'to',
      ]),
      WRITE,
      true,
    ),
    tool(
      'readData',
      `read_${word}_data`,
      `Read ${thing} saved data`,
      `Reads the structured CRDT data saved by a ${thing} (keys, shared keys, and collections/records written via window.storage or penmoss.storage). Pass key for a single key, prefix to filter keys, or collection (with optional limit/offset) for records.`,
      object(
        {
          id: ID(thing),
          key: { type: 'string', maxLength: 200, description: 'Read one key from KV storage.' },
          shared: {
            type: 'boolean',
            description: 'Read from the shared KV namespace (default false).',
          },
          prefix: {
            type: 'string',
            maxLength: 200,
            description: 'Filter KV keys starting with this prefix.',
          },
          collection: {
            type: 'string',
            maxLength: 64,
            description: 'Read records from one named collection.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 500,
            description: 'Max collection records to return.',
          },
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'Collection record offset for pagination.',
          },
          asOf: AS_OF,
          pull: PULL,
        },
        ['id'],
      ),
      READ,
      false,
    ),
    tool(
      'writeData',
      `write_${word}_data`,
      `Write ${thing} saved data`,
      `Atomically updates a ${thing}'s structured CRDT data (set/delete KV keys, add/update/delete collection records, or clear all data). Merges per-key and per-field with concurrent edits from Mac, Android, and Web.`,
      object(
        {
          id: ID(thing),
          set: { type: 'object', description: 'KV entries to set (key → JSON value).' },
          delete: {
            type: 'array',
            items: { type: 'string' },
            description: 'KV keys to delete.',
          },
          sharedSet: { type: 'object', description: 'Shared KV entries to set.' },
          sharedDelete: {
            type: 'array',
            items: { type: 'string' },
            description: 'Shared KV keys to delete.',
          },
          collection: {
            type: 'object',
            description:
              'Collection mutation: { name, add?: object[], update?: { id, patch }[], delete?: string[] }.',
          },
          clear: { type: 'boolean', description: 'Clear all saved data before applying updates.' },
          baseVersion: BASE_VERSION(thing),
        },
        ['id'],
      ),
      WRITE,
      true,
    ),
    ...(spec.preview
      ? [
          tool(
            'preview',
            `preview_${word}`,
            `Preview a ${thing}`,
            `Runs a ${thing} out of sight, as it is saved now, with window.penmoss, window.storage, Penmoss theme tokens, and the offline React/JSX/Tailwind runtime, and returns a screenshot with its script errors and blocked external addresses. Call it after changing a ${thing}, to see that it works.`,
            object(
              {
                id: ID(thing),
                width: {
                  type: 'integer',
                  minimum: 320,
                  maximum: 2560,
                  description: 'The window’s width in pixels (default 1280).',
                },
                height: {
                  type: 'integer',
                  minimum: 240,
                  maximum: 2560,
                  description: 'Its height in pixels (default 800).',
                },
                waitMs: {
                  type: 'integer',
                  minimum: 0,
                  maximum: 10_000,
                  description:
                    'How long it runs after loading before the screenshot (default 1000 ms).',
                },
                theme: {
                  type: 'string',
                  enum: ['light', 'dark'],
                  description: 'Preview colour theme: light (default) or dark.',
                },
              },
              ['id'],
            ),
            READ,
            false,
          ),
        ]
      : []),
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
 * already (the server's own, or an earlier kind's) is left out, so a plugin can't take a tool's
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
