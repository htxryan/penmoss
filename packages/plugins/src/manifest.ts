/**
 * A plugin's manifest, `penmoss-plugin.json` (PEN-296 T2, P1): what the plugin adds (kinds of
 * items, commands, side-panel tabs, agent tools, blocks, base layouts) and what it may reach. `parseManifest`
 * checks one and names the field of each problem, so an author (or an agent) can fix it.
 *
 * Everything a person reads (names, titles) is Title Case, as the app's own words are. A plugin
 * can't restyle the app (D14): a kind's icon is one of the app's icons, by name.
 */
import { ICON_TARGETS, type IconTarget } from '@penmoss/core/item-icons';
import {
  ACTION_SCOPES,
  SUGGEST_TRIGGERS,
  type ActionScope,
  type SuggestTrigger,
} from '@penmoss/core/plugin-api';
import {
  FEATURE_PLUGIN_PREFIX,
  PLUGIN_FEATURE_NAMES,
  isPluginFeature,
  type PluginFeature,
} from '@penmoss/core/plugin-features';
import { titleCaseProblem } from '@penmoss/core/title-case';
import { KIND_ID, PLUGIN_ID, validItemExt, validItemPath } from '@penmoss/model/item';
import { validNetworkHost } from '@penmoss/plugin-runner/hosts';

/** The manifest's file name, at the top of a plugin's folder. */
export const MANIFEST_FILE = 'penmoss-plugin.json';

/**
 * The newest plugin API this build reads; a manifest asking for a newer one isn't loaded. API 2
 * (PEN-367, PEN-371) adds a service frame and the editor and sidebar extension points:
 * suggesters, actions, settings and decorations. A manifest that uses any of them says 2, so an
 * older Penmoss refuses it whole rather than loading half of it.
 */
export const API_VERSION = 2;

/** What a plugin's icons go on: core's ICON_TARGETS (PEN-371). */
const DECORATION_TARGETS = ICON_TARGETS;
export type DecorationTarget = IconTarget;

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
 * What a plugin may ask for (the plan's Permissions): data a person allows when turning it on.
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
  /** The plugin's file that shows an item of this kind. */
  readonly viewer: string;
  readonly new?: {
    /** The New command's title, `New Page…`. */
    readonly title: string;
    /** A folder of the plugin holding one folder per template. */
    readonly templates?: string;
  };
  /** A Markdown file of the plugin that tells agents how to make this kind well. */
  readonly agentGuide?: string;
  /**
   * Ways to show an item, which the app offers in its bar and tells the viewer (`item.view`):
   * Pages' Preview, Side by Side and Source. A `wide` one is offered only where there's room,
   * and is where an item opens there; elsewhere it opens at the first other one.
   */
  readonly views?: readonly KindView[];
}

/** One way a kind's viewer shows an item. */
export interface KindView {
  readonly id: string;
  readonly title: string;
  readonly wide?: boolean;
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

/**
 * One argument a plugin's tool takes (PEN-296 T5): the JSON Schema subset Penmoss's own tools
 * declare, which the server checks before the tool runs.
 */
type ToolArgument =
  | {
      readonly type: 'string';
      readonly description?: string;
      readonly enum?: readonly string[];
      readonly maxLength?: number;
    }
  | {
      readonly type: 'integer' | 'number';
      readonly description?: string;
      readonly minimum?: number;
      readonly maximum?: number;
    }
  | { readonly type: 'boolean'; readonly description?: string }
  | {
      readonly type: 'array';
      readonly description?: string;
      readonly items: ToolArgument;
      readonly maxItems?: number;
    }
  | { readonly type: 'object'; readonly description?: string };

/** A tool's arguments, besides the item or block it is for, which the server adds. */
export interface ToolInput {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, ToolArgument>>;
  readonly required?: readonly string[];
}

export interface ToolManifest {
  readonly name: string;
  readonly description: string;
  /** The plugin's JavaScript module the tool runs, in QuickJS (P7). */
  readonly module: string;
  /**
   * What it works on: `kind:<kind id>`, an item of that kind, or `block:<block id>`, a block of
   * that type in a note. Left out: the plugin's first kind, else its first block type.
   */
  readonly for: string;
  /** Its arguments (none when left out). */
  readonly input: ToolInput;
  /** It may change what it works on: the files it returns are written. */
  readonly writes: boolean;
}

export interface BlockManifest {
  readonly id: string;
  readonly name: string;
  /** The source attachment's extension (`excalidraw`): a picture linked to one is this block. */
  readonly source: string;
  readonly picture: BlockPicture;
  /** The plugin's file that edits a block, full window. */
  readonly editor: string;
  readonly insert: {
    readonly title: string;
    readonly command?: string;
    readonly keywords?: readonly string[];
  };
  /** A Markdown file of the plugin that tells agents how to make this block's source well. */
  readonly agentGuide?: string;
  /**
   * One self-contained HTML file that shows a block in an agent's chat (an MCP App view): it
   * gets the block's tool's result, `structuredContent.source`, and draws it (PEN-296 T5).
   */
  readonly agentView?: string;
}

/** A suggester (API 2): typing its trigger in a note asks the plugin's service for options. */
export interface SuggesterManifest {
  readonly id: string;
  /** The list's heading, `Dates`. */
  readonly title: string;
  readonly trigger: SuggestTrigger;
}

/**
 * An editor action (API 2): a command offered while the caret is in its scope. The plugin's
 * service gets that table, list or selection and answers with a new one, which the app checks
 * and applies as one undo step.
 */
export interface ActionManifest {
  readonly id: string;
  readonly title: string;
  readonly scope: ActionScope;
  readonly keywords?: readonly string[];
  /** Its default keys (`Mod-Shift-ArrowUp`), which a person can change in Shortcuts. */
  readonly key?: string;
}

/**
 * A code block a plugin draws (API 2, PEN-389): a fenced block of `language` shows the picture
 * the plugin's service answers (`codeblock:render`) in place of its text, with Edit and Preview,
 * while the plugin is on. Off, it's an ordinary code block.
 */
export interface CodeBlockManifest {
  /** The fence's language, `mermaid`. */
  readonly language: string;
  /** Its name in the code block's language list, `Mermaid Diagram`. */
  readonly title: string;
  /** The slash menu's item that inserts one. */
  readonly insert?: {
    readonly title: string;
    readonly command?: string;
    readonly keywords?: readonly string[];
  };
}
/**
 * A fact about a note a plugin works out (API 2, PEN-389): its service answers `field:<id>` with
 * the note's text, and the app shows the answer with the note's own facts (Metadata, Under the
 * Title, In the Status Bar, Android's Info).
 */
export interface NoteFieldManifest {
  readonly id: string;
  /** Its label, `Token Count`. */
  readonly title: string;
}
/** A plugin's setting (API 2), shown under it in Settings → Plugins, kept per device. */
export type SettingManifest =
  | {
      readonly id: string;
      readonly title: string;
      readonly help?: string;
      readonly type: 'select';
      readonly options: readonly { readonly id: string; readonly title: string }[];
      readonly default: string;
    }
  | {
      readonly id: string;
      readonly title: string;
      readonly help?: string;
      readonly type: 'toggle';
      readonly default: boolean;
    };

/**
 * Templates (API 2, PEN-363): the plugin's service fills a template after core has
 * (`template:fill`, given the markdown and answering with it, or with questions to ask first).
 * A folder's template is core's (Settings → Templates), not a plugin's.
 */
interface TemplatesManifest {
  readonly fill: boolean;
}

/**
 * Decorations (API 2): the app offers Set Icon… and Remove Icon on these, keeps the choice in
 * the notebook and draws the icon, from its own set, while the plugin is on (PEN-371).
 */
interface DecorationsManifest {
  readonly icons: { readonly on: readonly DecorationTarget[] };
}

/**
 * One setting of a plugin's base layout (PEN-376), kept in the view as its own key. The app
 * draws it in View Settings with its own controls on every platform: a property picker, a number,
 * a text, a switch or a choice; the plugin draws no settings of its own.
 */
export type BaseViewOption =
  | (BaseViewOptionCommon & { readonly type: 'property' })
  | (BaseViewOptionCommon & {
      readonly type: 'number';
      readonly min: number;
      readonly max: number;
      readonly step?: number;
      readonly default?: number;
    })
  | (BaseViewOptionCommon & { readonly type: 'text'; readonly placeholder?: string })
  | (BaseViewOptionCommon & { readonly type: 'toggle'; readonly default?: boolean })
  | (BaseViewOptionCommon & {
      readonly type: 'choice';
      readonly choices: readonly { readonly value: string; readonly label: string }[];
      readonly default?: string;
    });

interface BaseViewOptionCommon {
  /** The view's key it writes (`coordinates`), as the `.base` file keeps it. */
  readonly key: string;
  readonly label: string;
}

/**
 * A layout a plugin adds to bases (PEN-376): a view of `type` in a `.base` file is drawn by the
 * plugin's `entry` in its frame, given the view's rows; its `options` are View Settings' rows.
 */
export interface BaseViewManifest {
  /** What the `.base` file names the layout (`map`): lower case, not one of Penmoss's own. */
  readonly type: string;
  readonly name: string;
  readonly icon: KindIcon;
  /** The plugin's file that draws the view. */
  readonly entry: string;
  readonly options: readonly BaseViewOption[];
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
  /** The plugin's file that runs, unseen, for its suggesters and actions (API 2). */
  readonly service?: string;
  readonly suggesters: readonly SuggesterManifest[];
  readonly actions: readonly ActionManifest[];
  readonly settings: readonly SettingManifest[];
  readonly decorations?: DecorationsManifest;
  /** What it does with templates (PEN-363); absent is nothing. */
  readonly templates?: TemplatesManifest;
  /** Layouts for bases (PEN-376); absent in a manifest is none. */
  readonly baseViews: readonly BaseViewManifest[];
  /** Fenced code blocks it draws (PEN-389). */
  readonly codeBlocks: readonly CodeBlockManifest[];
  /** Facts about a note it works out (PEN-389). */
  readonly noteFields: readonly NoteFieldManifest[];
  /** The app's features it turns on, `@penmoss/core/plugin-features` (PEN-389): Penmoss's own only. */
  readonly features: readonly PluginFeature[];
  readonly permissions: readonly Permission[];
  /** Hosts the plugin's own frames may reach (`api.example.com`), each allowed when turned on. */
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
/** A fenced code block's language as a plugin may claim it. */
const CODE_LANGUAGE = /^[a-z][a-z0-9+#.-]*$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{2,47}$/;
/** A host name (no scheme, port or path), optionally `*.` for its subdomains. */
const HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const BLOCK_SOURCE = /^[a-z0-9]{1,10}$/;
const ARGUMENT_NAME = /^[a-z][A-Za-z0-9_]{0,39}$/;
/** The arguments the server gives a tool itself: the item or block, and the notebook. */
const RESERVED_ARGUMENTS = new Set(['id', 'noteId', 'block', 'notebook']);
const MAX_INPUT_JSON = 6_000;
/** A base layout's type, as `.base` files name a plugin's view; not one of Penmoss's own. */
const BASE_VIEW_TYPE = /^[a-z][a-z0-9-]{1,39}$/;
const CORE_LAYOUTS = new Set(['table', 'kanban', 'cards', 'list']);
/** A base layout option's key: a view key, not one Penmoss or Obsidian gives a meaning to. */
const OPTION_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const VIEW_KEYS = new Set([
  'type',
  'name',
  'filters',
  'order',
  'sort',
  'groupBy',
  'groupOrder',
  'summaries',
  'limit',
  'id',
]);
const OPTION_TYPES = ['property', 'number', 'text', 'toggle', 'choice'] as const;

/** One argument's schema, or a problem with it. */
function toolArgument(value: unknown, depth = 0): ToolArgument | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'must be an object';
  const record = value as Record<string, unknown>;
  const description = record['description'];
  if (description !== undefined && (typeof description !== 'string' || description.length > 300)) {
    return 'description must be a string of at most 300 characters';
  }
  const known = new Set([
    'type',
    'description',
    'enum',
    'maxLength',
    'minimum',
    'maximum',
    'items',
    'maxItems',
  ]);
  const extra = Object.keys(record).find((key) => !known.has(key));
  if (extra)
    return `has ${extra}, which Penmoss doesn’t check: use type, description, enum, maxLength, minimum, maximum, items or maxItems`;
  const words = description === undefined ? {} : { description: description };
  const count = (key: string) => {
    const n = record[key];
    return n === undefined || (typeof n === 'number' && Number.isFinite(n))
      ? null
      : `${key} must be a number`;
  };
  switch (record['type']) {
    case 'string': {
      const choices = record['enum'];
      if (
        choices !== undefined &&
        (!Array.isArray(choices) ||
          choices.length === 0 ||
          choices.length > 50 ||
          choices.some((c) => typeof c !== 'string'))
      ) {
        return 'enum must be a list of at most 50 strings';
      }
      const problem = count('maxLength');
      if (problem) return problem;
      return {
        type: 'string',
        ...words,
        ...(choices ? { enum: choices as string[] } : {}),
        ...(record['maxLength'] !== undefined ? { maxLength: record['maxLength'] as number } : {}),
      };
    }
    case 'integer':
    case 'number': {
      const problem = count('minimum') ?? count('maximum');
      if (problem) return problem;
      return {
        type: record['type'],
        ...words,
        ...(record['minimum'] !== undefined ? { minimum: record['minimum'] as number } : {}),
        ...(record['maximum'] !== undefined ? { maximum: record['maximum'] as number } : {}),
      };
    }
    case 'boolean':
      return { type: 'boolean', ...words };
    case 'object':
      return { type: 'object', ...words };
    case 'array': {
      if (depth > 1) return 'lists nest at most two deep';
      const items = toolArgument(record['items'], depth + 1);
      if (typeof items === 'string') return items.startsWith('lists ') ? items : `items ${items}`;
      const problem = count('maxItems');
      if (problem) return problem;
      return {
        type: 'array',
        ...words,
        items,
        ...(record['maxItems'] !== undefined ? { maxItems: record['maxItems'] as number } : {}),
      };
    }
    default:
      return 'type must be string, integer, number, boolean, array or object';
  }
}

/** A tool's `input`, checked: an object schema of named arguments. */
function toolInput(check: Checker, value: unknown, field: string): ToolInput | undefined {
  if (value === undefined) return { type: 'object', properties: {} };
  const input = check.object(value, field);
  if (!input) return undefined;
  if (JSON.stringify(input).length > MAX_INPUT_JSON) {
    check.fail(field, `must be at most ${MAX_INPUT_JSON} characters of JSON`);
    return undefined;
  }
  if (input['type'] !== 'object') {
    check.fail(`${field}.type`, 'must be object');
    return undefined;
  }
  const properties = check.object(input['properties'] ?? {}, `${field}.properties`);
  if (!properties) return undefined;
  const out: Record<string, ToolArgument> = {};
  let ok = true;
  const names = Object.keys(properties);
  if (names.length > 20) {
    check.fail(`${field}.properties`, 'must have at most 20 arguments');
    return undefined;
  }
  for (const name of names) {
    if (!ARGUMENT_NAME.test(name)) {
      check.fail(`${field}.properties.${name}`, 'must be a name such as maxCards');
      ok = false;
      continue;
    }
    if (RESERVED_ARGUMENTS.has(name)) {
      check.fail(`${field}.properties.${name}`, 'is given by Penmoss itself: name it otherwise');
      ok = false;
      continue;
    }
    const argument = toolArgument(properties[name]);
    if (typeof argument === 'string') {
      check.fail(`${field}.properties.${name}`, argument);
      ok = false;
    } else {
      out[name] = argument;
    }
  }
  const required = input['required'];
  if (
    required !== undefined &&
    (!Array.isArray(required) ||
      required.some((r) => typeof r !== 'string' || !Object.hasOwn(out, r)))
  ) {
    check.fail(`${field}.required`, 'must list arguments it declares');
    ok = false;
  }
  if (!ok) return undefined;
  return {
    type: 'object',
    properties: out,
    ...(Array.isArray(required) && required.length > 0 ? { required: required as string[] } : {}),
  };
}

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
      this.fail(name, 'must be a relative path inside the plugin, such as viewer.html');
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

  unique(ids: readonly (string | undefined)[], field: string, key = 'id'): void {
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      if (id === undefined) return;
      if (seen.has(id)) this.fail(`${field}[${i}].${key}`, `repeats “${id}”`);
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
    check.fail(field, 'must be kind:<a kind id of this plugin>');
    return undefined;
  }
  if (!kinds.has(when.slice(5))) {
    check.fail(field, `names no kind of this plugin (${when.slice(5)})`);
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
    check.fail('api', `must be the plugin API version, 1 to ${API_VERSION}`);
  } else if (api > API_VERSION) {
    check.fail('api', `needs plugin API ${api}; this Penmoss has ${API_VERSION}: update Penmoss`);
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
    const views: KindView[] = [];
    if (kind['views'] !== undefined) {
      const list = check.array(kind, 'views');
      if (list.length === 1 || list.length > 4)
        check.fail(`${field}.views`, 'must hold 2 to 4 views');
      list.forEach((each, v) => {
        const at = `${field}.views[${v}]`;
        const view = check.object(each, at);
        if (!view) return;
        const viewId = check.string(view, 'id', at, {
          max: 20,
          pattern: KIND_ID,
          patternText: 'must be lower case, such as source',
        });
        const title = check.title(view, 'title', at, 20);
        const wide = view['wide'];
        if (wide !== undefined && typeof wide !== 'boolean')
          check.fail(`${at}.wide`, 'must be true or false');
        if (viewId && title) views.push({ id: viewId, title, ...(wide === true ? { wide } : {}) });
      });
      check.unique(
        views.map((each) => each.id),
        `${field}.views`,
      );
      if (views.length > 0 && views.every((each) => each.wide)) {
        check.fail(`${field}.views`, 'needs a view that isn’t wide, for a phone');
      }
    }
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
        ...(views.length >= 2 ? { views } : {}),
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
    const forWhat = check.string(tool, 'for', field, {
      optional: true,
      max: 60,
      pattern: /^(?:kind|block):[a-z0-9]+(?:-[a-z0-9]+)*$/,
      patternText: 'must be kind:<kind id> or block:<block id>',
    });
    const input = toolInput(check, tool['input'], `${field}.input`);
    const writes = tool['writes'];
    if (writes !== undefined && typeof writes !== 'boolean') {
      check.fail(`${field}.writes`, 'must be true or false');
    }
    if (toolName && toolDescription && module && input)
      tools.push({
        name: toolName,
        description: toolDescription,
        module,
        for: forWhat ?? '',
        input,
        writes: writes === true,
      });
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
      const command = checkInsertCommand(check, spec, `${field}.insert`, id);
      const keywords = check.strings(spec['keywords'], `${field}.insert.keywords`);
      if (title)
        insert = {
          title,
          ...(command ? { command } : {}),
          ...(keywords ? { keywords } : {}),
        };
    }
    const blockGuide = check.file(block, 'agentGuide', field, true);
    const blockView = check.file(block, 'agentView', field, true);
    if (blockView && !/\.html?$/i.test(blockView)) {
      check.fail(`${field}.agentView`, 'must be an .html file');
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
        ...(blockGuide ? { agentGuide: blockGuide } : {}),
        ...(blockView ? { agentView: blockView } : {}),
      });
    }
  });

  const baseViews: BaseViewManifest[] = [];
  check.array(root, 'baseViews').forEach((value, i) => {
    const field = `baseViews[${i}]`;
    const view = check.object(value, field);
    if (!view) return;
    const type = check.string(view, 'type', field, {
      max: 40,
      pattern: BASE_VIEW_TYPE,
      patternText: 'must be lower case, such as map',
    });
    if (type && CORE_LAYOUTS.has(type)) {
      check.fail(`${field}.type`, `is one of Penmoss’s own layouts (${type})`);
    }
    const viewName = check.title(view, 'name', field, 24);
    const icon = view['icon'];
    if (!(KIND_ICONS as readonly unknown[]).includes(icon)) {
      check.fail(`${field}.icon`, `must be one of the app's icons: ${KIND_ICONS.join(', ')}`);
    }
    const entry = check.file(view, 'entry', field);
    const options: BaseViewOption[] = [];
    const list = view['options'] === undefined ? [] : check.array(view, 'options');
    if (list.length > 12) check.fail(`${field}.options`, 'must hold at most 12 options');
    list.forEach((each, o) => {
      const at = `${field}.options[${o}]`;
      const option = check.object(each, at);
      if (!option) return;
      const key = check.string(option, 'key', at, {
        max: 40,
        pattern: OPTION_KEY,
        patternText: 'must be a view key such as coordinates',
      });
      if (key && VIEW_KEYS.has(key)) check.fail(`${at}.key`, `is a view’s own key (${key})`);
      const label = check.title(option, 'label', at, 40);
      const kind = option['type'];
      if (!(OPTION_TYPES as readonly unknown[]).includes(kind)) {
        check.fail(`${at}.type`, `must be one of ${OPTION_TYPES.join(', ')}`);
        return;
      }
      if (!key || !label) return;
      switch (kind) {
        case 'property':
          options.push({ key, label, type: 'property' });
          break;
        case 'text': {
          const placeholder = check.string(option, 'placeholder', at, { optional: true, max: 60 });
          options.push({ key, label, type: 'text', ...(placeholder ? { placeholder } : {}) });
          break;
        }
        case 'toggle': {
          const fallback = option['default'];
          if (fallback !== undefined && typeof fallback !== 'boolean')
            check.fail(`${at}.default`, 'must be true or false');
          options.push({
            key,
            label,
            type: 'toggle',
            ...(typeof fallback === 'boolean' ? { default: fallback } : {}),
          });
          break;
        }
        case 'number': {
          const number = (name: string, optional = false): number | undefined => {
            const got = option[name];
            if (got === undefined && optional) return undefined;
            if (typeof got !== 'number' || !Number.isFinite(got)) {
              check.fail(`${at}.${name}`, 'must be a number');
              return undefined;
            }
            return got;
          };
          const min = number('min');
          const max = number('max');
          const step = number('step', true);
          const fallback = number('default', true);
          if (min === undefined || max === undefined) return;
          if (min >= max) check.fail(`${at}.max`, 'must be more than min');
          if (fallback !== undefined && (fallback < min || fallback > max))
            check.fail(`${at}.default`, 'must be between min and max');
          if (step !== undefined && step <= 0) check.fail(`${at}.step`, 'must be more than 0');
          options.push({
            key,
            label,
            type: 'number',
            min,
            max,
            ...(step !== undefined ? { step } : {}),
            ...(fallback !== undefined ? { default: fallback } : {}),
          });
          break;
        }
        case 'choice': {
          const choices: { value: string; label: string }[] = [];
          const items = check.array(option, 'choices');
          if (items.length < 2 || items.length > 6)
            check.fail(`${at}.choices`, 'must hold 2 to 6 choices');
          items.forEach((item, c) => {
            const place = `${at}.choices[${c}]`;
            const choice = check.object(item, place);
            if (!choice) return;
            const choiceValue = check.string(choice, 'value', place, { max: 40 });
            const choiceLabel = check.title(choice, 'label', place, 24);
            if (choiceValue && choiceLabel)
              choices.push({ value: choiceValue, label: choiceLabel });
          });
          check.unique(
            choices.map((each) => each.value),
            `${at}.choices`,
            'value',
          );
          const fallback = check.string(option, 'default', at, { optional: true, max: 40 });
          if (fallback && !choices.some((each) => each.value === fallback))
            check.fail(`${at}.default`, 'must be one of its choices');
          options.push({
            key,
            label,
            type: 'choice',
            choices,
            ...(fallback ? { default: fallback } : {}),
          });
          break;
        }
      }
    });
    check.unique(
      options.map((each) => each.key),
      `${field}.options`,
      'key',
    );
    if (
      type &&
      !CORE_LAYOUTS.has(type) &&
      viewName &&
      entry &&
      (KIND_ICONS as readonly unknown[]).includes(icon)
    ) {
      baseViews.push({ type, name: viewName, icon: icon as KindIcon, entry, options });
    }
  });
  check.unique(
    baseViews.map((each) => each.type),
    'baseViews',
    'type',
  );

  // What each tool is for (PEN-296 T5): a kind of item or a block type of this plugin.
  const toolFor = tools.map((tool, i) => {
    const field = `tools[${i}].for`;
    if (tool.for === '') {
      const first = kinds[0] ? `kind:${kinds[0].id}` : blocks[0] ? `block:${blocks[0].id}` : '';
      if (!first)
        check.fail(field, 'a tool works on an item of a kind, or a block: add one to the plugin');
      return { ...tool, for: first };
    }
    const [what, id] = tool.for.split(':') as [string, string];
    const found =
      what === 'kind' ? kinds.some((k) => k.id === id) : blocks.some((b) => b.id === id);
    if (!found)
      check.fail(field, `names no ${what === 'kind' ? 'kind' : 'block'} “${id}” of this plugin`);
    return tool;
  });
  tools.splice(0, tools.length, ...toolFor);
  check.unique(
    blocks.map((b) => b.id),
    'blocks',
  );

  const extra = parseApi2(check, root, id);
  if (extra.used.length > 0 && api === 1) {
    for (const field of extra.used) check.fail(field, 'needs "api": 2');
  }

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

  if (baseViews.length > 0 && !permissions.includes('bases')) {
    check.fail('permissions', 'must include bases: a base layout is given the view’s rows');
  }
  if (
    kinds.length +
      commands.length +
      panels.length +
      tools.length +
      blocks.length +
      extra.suggesters.length +
      extra.actions.length +
      (extra.decorations ? 1 : 0) +
      (extra.templates ? 1 : 0) +
      extra.codeBlocks.length +
      extra.noteFields.length +
      extra.features.length +
      baseViews.length ===
      0 &&
    check.problems.length === 0
  ) {
    check.fail(
      '(manifest)',
      'adds nothing: give it kinds, commands, panels, tools, blocks, suggesters, actions, decorations, templates, code blocks, note fields or base layouts',
    );
  }
  if (extra.features.length > 0 && id && !id.startsWith(FEATURE_PLUGIN_PREFIX)) {
    check.fail('features', 'is for Penmoss’s own plugins: it turns on the app’s own code');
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
      ...(extra.service ? { service: extra.service } : {}),
      suggesters: extra.suggesters,
      actions: extra.actions,
      settings: extra.settings,
      ...(extra.decorations ? { decorations: extra.decorations } : {}),
      ...(extra.templates ? { templates: extra.templates } : {}),
      baseViews,
      codeBlocks: extra.codeBlocks,
      noteFields: extra.noteFields,
      features: extra.features,
      permissions,
      network,
    },
  };
}

/** Built-in insert command id (`editor.insert.<slug>`), reserved for `app.penmoss.*` plugins (A1960). */
const INSERT_COMMAND = /^editor\.insert\.[a-z][a-zA-Z0-9-]{0,39}$/;

function checkInsertCommand(
  check: Checker,
  spec: Record<string, unknown>,
  at: string,
  pluginId: string | undefined,
): string | undefined {
  if (spec['command'] === undefined) return undefined;
  const command = check.string(spec, 'command', at, {
    max: 60,
    pattern: INSERT_COMMAND,
    patternText: 'must be a built-in insert command id, such as editor.insert.mermaid',
  });
  if (command && pluginId && !pluginId.startsWith(FEATURE_PLUGIN_PREFIX)) {
    check.fail(
      `${at}.command`,
      'is for Penmoss’s own plugins: third-party inserts use their own command id',
    );
  }
  return command;
}

/** A key as the app's shortcuts write it: modifiers, then one key (`Mod-Shift-ArrowUp`). */
const KEY =
  /^(?:(?:Mod|Ctrl|Alt|Shift|Meta)-){1,4}(?:[a-z0-9.,;/\\[\]'`=-]|Arrow(?:Up|Down|Left|Right)|Enter|Backspace|Delete|Home|End|PageUp|PageDown|F(?:[1-9]|1[0-2]))$/;

/** API 2's fields (`used` names each one given, so an API 1 manifest can be told). */
function parseApi2(
  check: Checker,
  root: Record<string, unknown>,
  pluginId: string | undefined,
): {
  used: string[];
  service?: string;
  suggesters: SuggesterManifest[];
  actions: ActionManifest[];
  settings: SettingManifest[];
  decorations?: DecorationsManifest;
  templates?: TemplatesManifest;
  codeBlocks: CodeBlockManifest[];
  noteFields: NoteFieldManifest[];
  features: PluginFeature[];
} {
  const used = [
    'service',
    'suggesters',
    'actions',
    'settings',
    'decorations',
    'templates',
    'codeBlocks',
    'noteFields',
    'features',
  ].filter((key) => root[key] !== undefined);
  const service =
    root['service'] === undefined ? undefined : check.file(root, 'service', '(manifest)');
  if (service && !/\.html?$/i.test(service)) check.fail('service', 'must be an .html file');

  const suggesters: SuggesterManifest[] = [];
  check.array(root, 'suggesters').forEach((value, i) => {
    const field = `suggesters[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const id = check.string(record, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as dates',
    });
    const title = check.title(record, 'title', field, 24);
    const trigger = record['trigger'];
    if (!(SUGGEST_TRIGGERS as readonly unknown[]).includes(trigger)) {
      check.fail(`${field}.trigger`, `must be one of ${SUGGEST_TRIGGERS.join(' ')}`);
    }
    if (id && title && (SUGGEST_TRIGGERS as readonly unknown[]).includes(trigger))
      suggesters.push({ id, title, trigger: trigger as SuggestTrigger });
  });
  check.unique(
    suggesters.map((s) => s.id),
    'suggesters',
  );

  const actions: ActionManifest[] = [];
  check.array(root, 'actions').forEach((value, i) => {
    const field = `actions[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const id = check.string(record, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as sort-rows',
    });
    const title = check.title(record, 'title', field, 60);
    const scope = record['scope'];
    if (!(ACTION_SCOPES as readonly unknown[]).includes(scope)) {
      check.fail(`${field}.scope`, `must be one of ${ACTION_SCOPES.join(', ')}`);
    }
    const keywords = check.strings(record['keywords'], `${field}.keywords`);
    const key = check.string(record, 'key', field, {
      optional: true,
      max: 40,
      pattern: KEY,
      patternText: 'must be keys such as Mod-Shift-ArrowUp',
    });
    if (id && title && (ACTION_SCOPES as readonly unknown[]).includes(scope))
      actions.push({
        id,
        title,
        scope: scope as ActionScope,
        ...(keywords ? { keywords } : {}),
        ...(key ? { key } : {}),
      });
  });
  check.unique(
    actions.map((a) => a.id),
    'actions',
  );

  const settings: SettingManifest[] = [];
  check.array(root, 'settings').forEach((value, i) => {
    const field = `settings[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const id = check.string(record, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as date-format',
    });
    const title = check.title(record, 'title', field, 40);
    const help = check.string(record, 'help', field, { optional: true, max: 200 });
    const words = { ...(help ? { help } : {}) };
    if (record['type'] === 'toggle') {
      if (typeof record['default'] !== 'boolean')
        check.fail(`${field}.default`, 'must be true or false');
      else if (id && title)
        settings.push({ id, title, ...words, type: 'toggle', default: record['default'] });
      return;
    }
    if (record['type'] !== 'select') {
      check.fail(`${field}.type`, 'must be select or toggle');
      return;
    }
    const options: { id: string; title: string }[] = [];
    const list = check.array(record, 'options');
    if (list.length < 2 || list.length > 12)
      check.fail(`${field}.options`, 'must hold 2 to 12 options');
    list.forEach((each, o) => {
      const at = `${field}.options[${o}]`;
      const option = check.object(each, at);
      if (!option) return;
      const optionId = check.string(option, 'id', at, {
        max: 40,
        pattern: ITEM_ID,
        patternText: 'must be lower case, such as iso',
      });
      const optionTitle = check.title(option, 'title', at, 40);
      if (optionId && optionTitle) options.push({ id: optionId, title: optionTitle });
    });
    check.unique(
      options.map((o) => o.id),
      `${field}.options`,
    );
    const fallback = record['default'];
    if (typeof fallback !== 'string' || !options.some((o) => o.id === fallback)) {
      check.fail(`${field}.default`, 'must be the id of one of its options');
      return;
    }
    if (id && title && options.length >= 2)
      settings.push({ id, title, ...words, type: 'select', options, default: fallback });
  });
  check.unique(
    settings.map((s) => s.id),
    'settings',
  );

  let decorations: DecorationsManifest | undefined;
  if (root['decorations'] !== undefined) {
    const record = check.object(root['decorations'], 'decorations');
    const icons = record ? check.object(record['icons'], 'decorations.icons') : null;
    const on = icons ? icons['on'] : undefined;
    if (
      icons &&
      (!Array.isArray(on) ||
        on.length === 0 ||
        on.some((t) => !(DECORATION_TARGETS as readonly unknown[]).includes(t)))
    ) {
      check.fail('decorations.icons.on', `must list some of ${DECORATION_TARGETS.join(', ')}`);
    } else if (icons) {
      decorations = { icons: { on: [...new Set(on as DecorationTarget[])] } };
    }
  }

  let templates: TemplatesManifest | undefined;
  if (root['templates'] !== undefined) {
    const record = check.object(root['templates'], 'templates');
    if (record) {
      const value = record['fill'];
      if (value !== undefined && typeof value !== 'boolean')
        check.fail('templates.fill', 'must be true or false');
      const fill = value === true;
      const unknown = Object.keys(record).filter((key) => key !== 'fill');
      if (unknown.length > 0) check.fail('templates', `has no ${unknown.join(', ')}`);
      if (!fill) check.fail('templates', 'must turn on fill');
      else templates = { fill };
    }
  }

  const codeBlocks: CodeBlockManifest[] = [];
  check.array(root, 'codeBlocks').forEach((value, i) => {
    const field = `codeBlocks[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const language = check.string(record, 'language', field, {
      max: 30,
      pattern: CODE_LANGUAGE,
      patternText: 'must be a fence’s language in lower case, such as mermaid',
    });
    const title = check.title(record, 'title', field, 40);
    let insert: CodeBlockManifest['insert'];
    if (record['insert'] !== undefined) {
      const at = `${field}.insert`;
      const each = check.object(record['insert'], at);
      const insertTitle = each ? check.title(each, 'title', at, 40) : undefined;
      const command = each ? checkInsertCommand(check, each, at, pluginId) : undefined;
      const keywords = each ? check.strings(each['keywords'], `${at}.keywords`) : undefined;
      if (insertTitle) {
        insert = {
          title: insertTitle,
          ...(command ? { command } : {}),
          ...(keywords ? { keywords } : {}),
        };
      }
    }
    if (language && title) codeBlocks.push({ language, title, ...(insert ? { insert } : {}) });
  });
  check.unique(
    codeBlocks.map((b) => b.language),
    'codeBlocks',
    'language',
  );

  const noteFields: NoteFieldManifest[] = [];
  check.array(root, 'noteFields').forEach((value, i) => {
    const field = `noteFields[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const id = check.string(record, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as tokens',
    });
    const title = check.title(record, 'title', field, 30);
    if (id && title) noteFields.push({ id, title });
  });
  check.unique(
    noteFields.map((f) => f.id),
    'noteFields',
  );

  const features: PluginFeature[] = [];
  check.array(root, 'features').forEach((value, i) => {
    if (!isPluginFeature(value)) {
      check.fail(`features[${i}]`, `must be one of ${PLUGIN_FEATURE_NAMES.join(', ')}`);
    } else if (!features.includes(value)) {
      features.push(value);
    }
  });

  if (
    (suggesters.length > 0 ||
      actions.length > 0 ||
      templates ||
      codeBlocks.length > 0 ||
      noteFields.length > 0) &&
    !service
  ) {
    check.fail(
      'service',
      'is needed for suggesters, actions, templates, code blocks and note fields: the file that answers them',
    );
  }
  return {
    used,
    ...(service ? { service } : {}),
    suggesters,
    actions,
    settings,
    ...(decorations ? { decorations } : {}),
    ...(templates ? { templates } : {}),
    codeBlocks,
    noteFields,
    features,
  };
}

/** A manifest's problems as one message, one per line. */
export function describeProblems(problems: readonly ManifestProblem[]): string {
  return problems.map((p) => `${p.field}: ${p.message}`).join('\n');
}
