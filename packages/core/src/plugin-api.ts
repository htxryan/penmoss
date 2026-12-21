/**
 * One plugin API contract shared by the host, editor, runner, and built-in plugins (PEN-410).
 * Pure TypeScript with zero `@penmoss/*` or Node imports so every package and plugin bundle can
 * import it without circular dependencies or platform leakage (A1970).
 */

/** Every character a plugin editor suggester may start on. */
export const SUGGEST_TRIGGERS = ['@', '!', ';', '~', ':'] as const;
export type SuggestTrigger = (typeof SUGGEST_TRIGGERS)[number];

/** Every document scope a plugin editor action may snapshot and transform. */
export const ACTION_SCOPES = ['table', 'list', 'selection'] as const;
export type ActionScope = (typeof ACTION_SCOPES)[number];

/** Column alignment values inside a table action snapshot. */
export type TableAlign = 'left' | 'center' | 'right';

/** Service request name for plugin-rendered fenced code blocks. */
export const CODE_BLOCK_RENDER = 'codeblock:render';

/** Service request name for plugin template filling. */
export const TEMPLATE_FILL = 'template:fill';

/** Service request name for an editor suggester (`suggest:<id>`). */
export const suggestRequest = (id: string) => `suggest:${id}` as const;

/** Service request name for an editor action (`action:<id>`). */
export const actionRequest = (id: string) => `action:${id}` as const;

/** Service request name for a note fact field (`field:<id>`). */
export const fieldRequest = (id: string) => `field:${id}` as const;

// ---------------------------------------------------------------------------
// Clock, settings, and common request metadata.

/** Today and now in the notebook's time zone, sent on every plugin service request. */
export interface PluginClock {
  /** Today in the notebook's time zone, `2026-12-17`. */
  readonly today: string;
  /** Now there, `14:05`. */
  readonly now: string;
  readonly timeZone: string;
}

type PluginSettingValue = string | boolean;
export type PluginSettingsValues = Readonly<Record<string, PluginSettingValue>>;

/** Common fields sent by the app on every plugin service request. */
export interface PluginAsked extends PluginClock {
  readonly settings: PluginSettingsValues;
}

// ---------------------------------------------------------------------------
// Suggesters.

/** One option a suggester offers: its words, optional detail, and inserted markdown. */
export interface PluginSuggestion {
  readonly title: string;
  readonly detail?: string;
  readonly insert: string;
}

/** What a suggester is asked: the query after its trigger plus clock and settings. */
export interface SuggestRequest extends PluginAsked {
  readonly query: string;
}

// ---------------------------------------------------------------------------
// Editor actions.

interface TableRowSnapshot {
  readonly id: string;
  readonly cells: readonly string[];
}

export interface TableSnapshot {
  readonly header: readonly string[];
  readonly align: readonly (TableAlign | null)[];
  readonly rows: readonly TableRowSnapshot[];
  /** The caret's row (-1 in the header) and column. */
  readonly cursor: { readonly row: number; readonly column: number };
  /** The `<!-- TBLFM: ... -->` line under the table, as written, or null. */
  readonly formula: string | null;
}

interface ListItemSnapshot {
  readonly id: string;
  readonly depth: number;
  /** The item's first line, as inline markdown. */
  readonly text: string;
  /** A task's tick, or null for a plain item. */
  readonly checked: boolean | null;
}

export interface ListSnapshot {
  readonly items: readonly ListItemSnapshot[];
  /** The caret's item id. */
  readonly cursor: string;
}

export interface SelectionSnapshot {
  readonly text: string;
}

export type ActionSnapshot =
  | { readonly scope: 'table'; readonly table: TableSnapshot }
  | { readonly scope: 'list'; readonly list: ListSnapshot }
  | { readonly scope: 'selection'; readonly selection: SelectionSnapshot };

/** What an action asks of the editor besides an edit: zoom into a list item, or out. */
export interface ActionEffects {
  readonly focus?: string | null;
}

// ---------------------------------------------------------------------------
// Code blocks.

/** The theme a code-block picture is drawn in: colour tokens by name and dark mode flag. */
export interface CodeBlockTheme {
  readonly colours: Readonly<Record<string, string>>;
  readonly dark: boolean;
}

/** A code block a plugin draws, as offered to the editor. */
export interface EditorCodeBlock {
  /** The fence's language, e.g. `mermaid`. */
  readonly language: string;
  /** Its name in the language list, e.g. `Mermaid Diagram`. */
  readonly title: string;
  /** The slash menu's item, when the plugin offers one. */
  readonly insert?: {
    readonly title: string;
    readonly command?: string;
    readonly keywords?: readonly string[];
  };
}

/** What a code block's plugin is asked to draw (`codeblock:render`). */
export interface CodeBlockRequest extends CodeBlockTheme {
  readonly language: string;
  readonly source: string;
  readonly settings: PluginSettingsValues;
}

/** A code-block plugin's answer: an SVG picture or a short error line. */
export type CodeBlockPicture = { readonly svg: string } | { readonly error: string };

// ---------------------------------------------------------------------------
// Templates.

/** A question a template plugin asks before filling a template. */
export interface TemplateQuestion {
  /** Its key in the answers map. */
  readonly name: string;
  /** What the dialog shows, as the template wrote it. */
  readonly label: string;
  /** What the field starts with. */
  readonly value: string;
}

// ---------------------------------------------------------------------------
// Frame contracts (block editors, base views, items).

/** What `block.open` answers to a block editor frame. */
export interface BlockOpen {
  readonly source: Uint8Array | null;
  readonly title: string;
  readonly dark: boolean;
  readonly picture: string;
  /** Whether the app takes Save To… and Export Image… (`ui.saveFile`). */
  readonly saveFile: boolean;
  /** Render mode: answer with the source's picture at once, showing nothing. */
  readonly render?: boolean;
}

export interface BaseViewRow {
  readonly id: string;
  readonly title: string;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface BaseViewState {
  readonly view: { readonly settings: Readonly<Record<string, unknown>> };
  readonly rows: readonly BaseViewRow[];
  readonly embedded: boolean;
  readonly readOnly: boolean;
}

// ---------------------------------------------------------------------------
// Runtime handles injected onto `window.penmoss` inside plugin frames.

/** The `window.penmoss` surface available inside a plugin service frame (API v2). */
export interface PenmossService {
  handle(name: string, handler: (data: unknown) => unknown): () => void;
  readonly editor: {
    onSuggest(id: string, handler: (data: unknown) => unknown): () => void;
    onAction(id: string, handler: (data: unknown) => unknown): () => void;
  };
}

/** The `window.penmoss` surface available inside a plugin UI frame (block, base view, item). */
export interface PenmossFrame {
  call(method: string, params?: unknown): Promise<unknown>;
  on(event: string, listener: (data: unknown) => void): () => void;
  readonly theme?: { readonly dark: boolean };
  readonly context?: { readonly item?: { readonly title: string } };
}

/** Returns the service bridge injected by the plugin runner on `globalThis.penmoss`. */
export function penmossService(): PenmossService {
  return (globalThis as unknown as { readonly penmoss: PenmossService }).penmoss;
}

/** Returns the UI frame bridge injected by the plugin runner on `globalThis.penmoss`. */
export function penmossFrame(): PenmossFrame {
  return (globalThis as unknown as { readonly penmoss: PenmossFrame }).penmoss;
}
