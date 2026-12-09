/**
 * A plug-in's manifest, `penmoss-plugin.json` (PEN-296 T2, P1): what the plug-in adds (kinds of
 * items, commands, side-panel tabs, agent tools, blocks) and what it may reach. `parseManifest`
 * checks one and names the field of each problem, so an author (or an agent) can fix it.
 *
 * Everything a person reads (names, titles) is Title Case, as the app's own words are. A plug-in
 * can't restyle the app (D14): a kind's icon is one of the app's icons, by name.
 */
import { titleCaseProblem } from '@penmoss/core/title-case';
import { KIND_ID, PLUGIN_ID, validItemExt, validItemPath } from '@penmoss/model/item';
import { validNetworkHost } from '@penmoss/plugin-runner/grant';

/** The manifest's file name, at the top of a plug-in's folder. */
export const MANIFEST_FILE = 'penmoss-plugin.json';

/** The message API version this build speaks; a manifest asking for a newer one isn't loaded. */
export const API_VERSION = 1;

/** The app's icons a kind may show (each is in `packages/ui`'s Icon and Android's `KindIcons`). */
export const KIND_ICONS = [
  'page',
  'file',
  'globe',
  'code',
  'board',
  'cards',
  'checklist',
  'calendar',
  'graph',
  'list',
  'pencil',
  'brush',
  'picture',
  'star',
] as const;
export type KindIcon = (typeof KIND_ICONS)[number];

/**
 * What a plug-in may ask for (the plan's Permissions): data a person allows when turning it on.
 * `comments` and `contentFrames` are for viewers that show comments and frame content of their own.
 */
const PERMISSIONS = ['bases', 'notes', 'tags', 'notes:write', 'comments', 'contentFrames'] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** A picture type a block's editor gives back. */
const BLOCK_PICTURES = ['svg', 'png', 'webp'] as const;
export type BlockPicture = (typeof BLOCK_PICTURES)[number];

export interface KindManifest {
  readonly id: string;
  readonly name: string;
  readonly icon: KindIcon;
  readonly storage: 'files';
  /** The extension its directory renders with: `page` → `Title.page/`. */
  readonly extension: string;
  /** The plug-in's file that shows an item of this kind. */
  readonly viewer: string;
  readonly new?: {
    /** The New command's title, `New Page…`. */
    readonly title: string;
    /** A folder of the plug-in holding one folder per template. */
    readonly templates?: string;
  };
  /** A Markdown file of the plug-in that tells agents how to make this kind well. */
  readonly agentGuide?: string;
}

export interface CommandManifest {
  readonly id: string;
  readonly title: string;
  /** `kind:<kind id>`: offered only while an item of that kind is open. */
  readonly when?: string;
  readonly keywords?: readonly string[];
}

export interface PanelManifest {
  readonly id: string;
  readonly title: string;
  readonly view: string;
  readonly when?: string;
}

interface ToolManifest {
  readonly name: string;
  readonly description: string;
  /** The plug-in's JavaScript module the tool runs, in QuickJS (P7). */
  readonly module: string;
}

export interface BlockManifest {
  readonly id: string;
  readonly name: string;
  /** The source attachment's extension (`excalidraw`): a picture linked to one is this block. */
  readonly source: string;
  readonly picture: BlockPicture;
  /** The plug-in's file that edits a block, full window. */
  readonly editor: string;
  readonly insert: { readonly title: string; readonly keywords?: readonly string[] };
}

export interface Manifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly api: number;
  readonly description: string;
  readonly author: string;
  readonly homepage?: string;
  readonly kinds: readonly KindManifest[];
  readonly commands: readonly CommandManifest[];
  readonly panels: readonly PanelManifest[];
  readonly tools: readonly ToolManifest[];
  readonly blocks: readonly BlockManifest[];
  readonly permissions: readonly Permission[];
  /** Hosts the plug-in's own frames may reach (`api.example.com`), each allowed when turned on. */
  readonly network: readonly string[];
}

/** One problem with a manifest: the field (`kinds[0].extension`) and what is wrong. */
export interface ManifestProblem {
  readonly field: string;
  readonly message: string;
}

export type ManifestResult =
  | { readonly ok: true; readonly manifest: Manifest }
  | { readonly ok: false; readonly problems: readonly ManifestProblem[] };

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const ITEM_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{2,47}$/;
/** A host name (no scheme, port or path), optionally `*.` for its subdomains. */
const HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const BLOCK_SOURCE = /^[a-z0-9]{1,10}$/;

class Checker {
  readonly problems: ManifestProblem[] = [];

  fail(field: string, message: string): void {
    this.problems.push({ field, message });
  }

  object(value: unknown, field: string): Record<string, unknown> | null {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    this.fail(field, 'must be an object');
    return null;
  }

  string(
    record: Record<string, unknown>,
    key: string,
    field: string,
    options: { optional?: boolean; max?: number; pattern?: RegExp; patternText?: string } = {},
  ): string | undefined {
    const value = record[key];
    const name = field ? `${field}.${key}` : key;
    if (value === undefined && options.optional) return undefined;
    if (typeof value !== 'string' || value.trim() === '') {
      this.fail(name, 'must be a non-empty string');
      return undefined;
    }
    if (value.length > (options.max ?? 200)) {
      this.fail(name, `must be at most ${options.max ?? 200} characters`);
      return undefined;
    }
    if (options.pattern && !options.pattern.test(value)) {
      this.fail(name, options.patternText ?? 'is not in the right form');
      return undefined;
    }
    return value;
  }

  /** A name or title a person reads: Title Case, as the app's own words are. */
  title(record: Record<string, unknown>, key: string, field: string, max = 40): string | undefined {
    const value = this.string(record, key, field, { max });
    if (value === undefined) return undefined;
    const problem = titleCaseProblem(value.replace(/…$/, ''));
    if (problem) {
      this.fail(field ? `${field}.${key}` : key, `must be in Title Case (${problem})`);
      return undefined;
    }
    return value;
  }

  file(
    record: Record<string, unknown>,
    key: string,
    field: string,
    optional = false,
  ): string | undefined {
    const value = record[key];
    const name = `${field}.${key}`;
    if (value === undefined && optional) return undefined;
    if (!validItemPath(value)) {
      this.fail(name, 'must be a relative path inside the plug-in, such as viewer.html');
      return undefined;
    }
    return value;
  }

  array(record: Record<string, unknown>, key: string): unknown[] {
    const value = record[key];
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      this.fail(key, 'must be a list');
      return [];
    }
    return value;
  }

  strings(value: unknown, field: string, max = 20): string[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || v.length > 40)) {
      this.fail(field, 'must be a list of short strings');
      return undefined;
    }
    if (value.length > max) {
      this.fail(field, `must have at most ${max} entries`);
      return undefined;
    }
    return value as string[];
  }

  unique(ids: readonly (string | undefined)[], field: string): void {
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      if (id === undefined) return;
      if (seen.has(id)) this.fail(`${field}[${i}].id`, `repeats “${id}”`);
      seen.add(id);
    });
  }
}

function checkWhen(
  check: Checker,
  when: unknown,
  field: string,
  kinds: ReadonlySet<string>,
): string | undefined {
  if (when === undefined) return undefined;
  if (typeof when !== 'string' || !/^kind:[a-z0-9-]+$/.test(when)) {
    check.fail(field, 'must be kind:<a kind id of this plug-in>');
    return undefined;
  }
  if (!kinds.has(when.slice(5))) {
    check.fail(field, `names no kind of this plug-in (${when.slice(5)})`);
    return undefined;
  }
  return when;
}

/** Checks a parsed `penmoss-plugin.json`. */
export function parseManifest(json: unknown): ManifestResult {
  const check = new Checker();
  const root = check.object(json, '(manifest)');
  if (!root) return { ok: false, problems: check.problems };

  const id = check.string(root, 'id', '', {
    max: 64,
    pattern: PLUGIN_ID,
    patternText: 'must be lower case, such as com.example.timeline',
  });
  const name = check.title(root, 'name', '');
  const version = check.string(root, 'version', '', {
    max: 40,
    pattern: VERSION,
    patternText: 'must be a version such as 1.0.0',
  });
  const api = root['api'];
  if (typeof api !== 'number' || !Number.isInteger(api) || api < 1) {
    check.fail('api', 'must be the plug-in API version, 1');
  } else if (api > API_VERSION) {
    check.fail('api', `needs plug-in API ${api}; this Penmoss has ${API_VERSION}: update Penmoss`);
  }
  const description = check.string(root, 'description', '', { max: 300 });
  const author = check.string(root, 'author', '', { max: 80 });
  const homepage = check.string(root, 'homepage', '', {
    optional: true,
    pattern: /^https:\/\/\S+$/,
    patternText: 'must be an https:// address',
  });

  const kinds: KindManifest[] = [];
  check.array(root, 'kinds').forEach((value, i) => {
    const field = `kinds[${i}]`;
    const kind = check.object(value, field);
    if (!kind) return;
    const kindId = check.string(kind, 'id', field, {
      max: 40,
      pattern: KIND_ID,
      patternText: 'must be lower case, such as page',
    });
    const kindName = check.title(kind, 'name', field);
    const icon = kind['icon'];
    if (!(KIND_ICONS as readonly unknown[]).includes(icon)) {
      check.fail(`${field}.icon`, `must be one of the app's icons: ${KIND_ICONS.join(', ')}`);
    }
    if (kind['storage'] !== 'files') check.fail(`${field}.storage`, 'must be files');
    const extension = kind['extension'];
    if (!validItemExt(extension)) {
      check.fail(
        `${field}.extension`,
        'must be 1 to 16 lower-case letters or digits, not md or base',
      );
    }
    const viewer = check.file(kind, 'viewer', field);
    let made: KindManifest['new'];
    if (kind['new'] !== undefined) {
      const spec = check.object(kind['new'], `${field}.new`);
      if (spec) {
        const title = check.title(spec, 'title', `${field}.new`);
        const templates = check.file(spec, 'templates', `${field}.new`, true);
        if (title) made = { title, ...(templates ? { templates } : {}) };
      }
    }
    const agentGuide = check.file(kind, 'agentGuide', field, true);
    if (kindId && kindName && viewer && validItemExt(extension)) {
      kinds.push({
        id: kindId,
        name: kindName,
        icon: icon as KindIcon,
        storage: 'files',
        extension,
        viewer,
        ...(made ? { new: made } : {}),
        ...(agentGuide ? { agentGuide } : {}),
      });
    }
  });
  check.unique(
    kinds.map((k) => k.id),
    'kinds',
  );
  const extensions = new Set<string>();
  kinds.forEach((k, i) => {
    if (extensions.has(k.extension))
      check.fail(`kinds[${i}].extension`, `repeats “${k.extension}”`);
    extensions.add(k.extension);
  });
  const kindIds = new Set(kinds.map((k) => k.id));

  const commands: CommandManifest[] = [];
  check.array(root, 'commands').forEach((value, i) => {
    const field = `commands[${i}]`;
    const command = check.object(value, field);
    if (!command) return;
    const commandId = check.string(command, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as comment-element',
    });
    const title = check.title(command, 'title', field, 60);
    const when = checkWhen(check, command['when'], `${field}.when`, kindIds);
    const keywords = check.strings(command['keywords'], `${field}.keywords`);
    if (commandId && title) {
      commands.push({
        id: commandId,
        title,
        ...(when ? { when } : {}),
        ...(keywords ? { keywords } : {}),
      });
    }
  });
  check.unique(
    commands.map((c) => c.id),
    'commands',
  );

  const panels: PanelManifest[] = [];
  check.array(root, 'panels').forEach((value, i) => {
    const field = `panels[${i}]`;
    const panel = check.object(value, field);
    if (!panel) return;
    const panelId = check.string(panel, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as files',
    });
    const title = check.title(panel, 'title', field, 24);
    const view = check.file(panel, 'view', field);
    const when = checkWhen(check, panel['when'], `${field}.when`, kindIds);
    if (panelId && title && view)
      panels.push({ id: panelId, title, view, ...(when ? { when } : {}) });
  });
  check.unique(
    panels.map((p) => p.id),
    'panels',
  );

  const tools: ToolManifest[] = [];
  check.array(root, 'tools').forEach((value, i) => {
    const field = `tools[${i}]`;
    const tool = check.object(value, field);
    if (!tool) return;
    const toolName = check.string(tool, 'name', field, {
      max: 48,
      pattern: TOOL_NAME,
      patternText: 'must be snake_case, such as check_page',
    });
    const toolDescription = check.string(tool, 'description', field, { max: 1000 });
    const module = check.file(tool, 'module', field);
    if (toolName && toolDescription && module)
      tools.push({ name: toolName, description: toolDescription, module });
  });
  const toolNames = new Set<string>();
  tools.forEach((t, i) => {
    if (toolNames.has(t.name)) check.fail(`tools[${i}].name`, `repeats “${t.name}”`);
    toolNames.add(t.name);
  });

  const blocks: BlockManifest[] = [];
  check.array(root, 'blocks').forEach((value, i) => {
    const field = `blocks[${i}]`;
    const block = check.object(value, field);
    if (!block) return;
    const blockId = check.string(block, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as excalidraw',
    });
    const blockName = check.title(block, 'name', field);
    const source = check.string(block, 'source', field, {
      max: 10,
      pattern: BLOCK_SOURCE,
      patternText: 'must be the source file’s extension, such as excalidraw',
    });
    const picture = block['picture'];
    if (!(BLOCK_PICTURES as readonly unknown[]).includes(picture)) {
      check.fail(`${field}.picture`, `must be one of ${BLOCK_PICTURES.join(', ')}`);
    }
    if (source && (BLOCK_PICTURES as readonly string[]).includes(source)) {
      check.fail(`${field}.source`, 'must not be a picture type');
    }
    const editor = check.file(block, 'editor', field);
    let insert: BlockManifest['insert'] | undefined;
    const spec = check.object(block['insert'], `${field}.insert`);
    if (spec) {
      const title = check.title(spec, 'title', `${field}.insert`, 60);
      const keywords = check.strings(spec['keywords'], `${field}.insert.keywords`);
      if (title) insert = { title, ...(keywords ? { keywords } : {}) };
    }
    if (
      blockId &&
      blockName &&
      source &&
      editor &&
      insert &&
      (BLOCK_PICTURES as readonly unknown[]).includes(picture)
    ) {
      blocks.push({
        id: blockId,
        name: blockName,
        source,
        picture: picture as BlockPicture,
        editor,
        insert,
      });
    }
  });
  check.unique(
    blocks.map((b) => b.id),
    'blocks',
  );

  const permissions: Permission[] = [];
  check.array(root, 'permissions').forEach((value, i) => {
    if (!(PERMISSIONS as readonly unknown[]).includes(value)) {
      check.fail(`permissions[${i}]`, `must be one of ${PERMISSIONS.join(', ')}`);
    } else if (!permissions.includes(value as Permission)) {
      permissions.push(value as Permission);
    }
  });

  const network: string[] = [];
  check.array(root, 'network').forEach((value, i) => {
    if (typeof value !== 'string' || !HOST.test(value) || !validNetworkHost(value)) {
      check.fail(`network[${i}]`, 'must be a host name such as api.example.com');
    } else if (!network.includes(value)) {
      network.push(value);
    }
  });

  if (
    kinds.length + commands.length + panels.length + tools.length + blocks.length === 0 &&
    check.problems.length === 0
  ) {
    check.fail('(manifest)', 'adds nothing: give it kinds, commands, panels, tools or blocks');
  }
  if (check.problems.length > 0 || !id || !name || !version || !description || !author) {
    return { ok: false, problems: check.problems };
  }
  return {
    ok: true,
    manifest: {
      id,
      name,
      version,
      api: api as number,
      description,
      author,
      ...(homepage ? { homepage } : {}),
      kinds,
      commands,
      panels,
      tools,
      blocks,
      permissions,
      network,
    },
  };
}

/** A manifest's problems as one message, one per line. */
export function describeProblems(problems: readonly ManifestProblem[]): string {
  return problems.map((p) => `${p.field}: ${p.message}`).join('\n');
}
