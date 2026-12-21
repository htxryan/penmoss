/**
 * Manifest types and shared value sets (PEN-296 T2, P1): what a `penmoss-plugin.json` declares.
 */
import { ICON_TARGETS, type IconTarget } from '@penmoss/core/item-icons';
import type { ActionScope, SuggestTrigger } from '@penmoss/core/plugin-api';
import type { PluginFeature } from '@penmoss/core/plugin-features';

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
export const DECORATION_TARGETS = ICON_TARGETS;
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
export const PERMISSIONS = [
  'bases',
  'notes',
  'tags',
  'notes:write',
  'comments',
  'contentFrames',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** A picture type a block's editor gives back. */
export const BLOCK_PICTURES = ['svg', 'png', 'webp'] as const;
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
export type ToolArgument =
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
export interface TemplatesManifest {
  readonly fill: boolean;
}

/**
 * Decorations (API 2): the app offers Set Icon… and Remove Icon on these, keeps the choice in
 * the notebook and draws the icon, from its own set, while the plugin is on (PEN-371).
 */
export interface DecorationsManifest {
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
