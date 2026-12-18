/**
 * The words Settings → Plugins and Turn On… say about a plugin (PEN-296), one source for the
 * Mac and Android (Android's screens read `describeRegistry` from the engine page).
 */
import { PLUGIN_FEATURES } from '@penmoss/core/plugin-features';
import { networkWords, permissionWords } from './state';
import type {
  BaseViewManifest,
  CodeBlockManifest,
  NoteFieldManifest,
  Permission,
  SettingManifest,
} from './manifest';
import { blockTypes, DRAWING_ITEM } from './blocks';
import { originVersion, type PluginOrigin } from './origin';
import type { PluginRegistry, RegisteredPlugin } from './registry';
import { appWide, notOnAndroid } from '@penmoss/core/plugin-features';

/** What a plugin adds, in a few words: “Page items, 1 command”. */
export function pluginAdds(plugin: RegisteredPlugin): string {
  const m = plugin.manifest;
  const parts: string[] = [];
  for (const kind of m.kinds) parts.push(`${kind.name} items`);
  for (const block of m.blocks) parts.push(`${block.name} blocks`);
  for (const view of m.baseViews) parts.push(`${view.name} layout for bases`);
  const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
  if (m.commands.length) parts.push(count(m.commands.length, 'command', 'commands'));
  if (m.panels.length) parts.push(count(m.panels.length, 'panel', 'panels'));
  if (m.tools.length) parts.push(count(m.tools.length, 'agent tool', 'agent tools'));
  for (const suggester of m.suggesters) parts.push(`${suggester.title} suggestions`);
  if (m.actions.length) parts.push(count(m.actions.length, 'editor action', 'editor actions'));
  if (m.decorations)
    parts.push(`icons on ${listWords(m.decorations.icons.on.map((target) => `${target}s`))}`);
  if (m.templates) parts.push(templateWords(m.templates));
  for (const block of m.codeBlocks) parts.push(`${block.title}s`);
  for (const field of m.noteFields) parts.push(`${field.title} in a note’s facts`);
  for (const feature of m.features) parts.push(PLUGIN_FEATURES[feature].title);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Each thing a plugin may reach, as Turn On… lists it. */
export function pluginAsks(plugin: RegisteredPlugin): string[] {
  return [
    ...plugin.manifest.permissions.map(permissionWords),
    ...plugin.manifest.network.map(networkWords),
  ];
}

/**
 * One row of Turn On… (PEN-331, Ryan's option C, "Rows That Explain"): an icon (the app's icon
 * name), what it is, and where it shows or what it reaches.
 */
export interface TurnOnRow {
  readonly icon: string;
  readonly name: string;
  readonly detail: string;
}

/** The icons Turn On…'s rows use beside the kinds' own (Android draws each, from the web's). */
export const TURN_ON_ROW_ICONS = [
  'picture',
  'command',
  'panelR',
  'sparkle',
  'base',
  'file',
  'hash',
  'pencil',
  'comment',
  'page',
  'globe',
  'columns',
  'list',
  'star',
] as const;

const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a');
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Its kinds' names in a sentence ("pages"), or "items" with none. */
function itemWords(plugin: RegisteredPlugin): string {
  const names = plugin.manifest.kinds.map((kind) => `${kind.name.toLowerCase()}s`);
  return names.length > 0 ? names.join(' and ') : 'items';
}

/** The kind a command or panel is for (`kind:<id>`), by name, or null. */
function kindFor(plugin: RegisteredPlugin, when: string | undefined): string | null {
  const id = when?.startsWith('kind:') ? when.slice(5) : null;
  return plugin.manifest.kinds.find((kind) => kind.id === id)?.name.toLowerCase() ?? null;
}

/** A tool's description as "what it does", its first clause. */
function toolDoes(description: string): string {
  const clause = description.split(/[:.]/)[0]!.trim();
  return clause
    ? `An agent tool that ${clause.charAt(0).toLowerCase()}${clause.slice(1)}`
    : 'An agent tool';
}

/** What Turn On… lists under Adds: each kind, block type, command, panel and agent tool. */
export function pluginAddRows(plugin: RegisteredPlugin): TurnOnRow[] {
  const m = plugin.manifest;
  return [
    ...m.kinds.map((kind) => ({
      icon: kind.icon,
      name: `${kind.name} Items`,
      detail: `New → ${kind.name}… in a folder’s menu`,
    })),
    ...m.blocks.map((block) => ({
      icon: 'picture',
      name: `${block.name} Blocks`,
      detail: `${block.insert.title} in a note’s / menu`,
    })),
    ...m.baseViews.map((view) => ({
      icon: view.icon,
      name: `${view.name} Layout`,
      detail: 'In a base’s New View',
    })),
    ...m.commands.map((command) => {
      const kind = kindFor(plugin, command.when);
      return {
        icon: 'command',
        name: command.title,
        detail: kind
          ? `In the command palette while ${article(kind)} ${kind} is open`
          : 'In the command palette',
      };
    }),
    ...m.panels.map((panel) => {
      const kind = kindFor(plugin, panel.when);
      return {
        icon: 'panelR',
        name: panel.title,
        detail: kind ? `In the side panel of each ${kind}` : 'In the side panel',
      };
    }),
    ...m.tools.map((tool) => ({
      icon: 'sparkle',
      name: tool.name,
      detail: toolDoes(tool.description),
    })),
    ...m.suggesters.map((suggester) => ({
      icon: 'pencil',
      name: `${suggester.title} Suggestions`,
      detail: `In a note, as you type ${suggester.trigger}`,
    })),
    ...m.actions.map((action) => ({
      icon: action.scope === 'table' ? 'columns' : action.scope === 'list' ? 'list' : 'command',
      name: action.title,
      detail: ACTION_WHERE[action.scope],
    })),
    ...(m.decorations
      ? [
          {
            icon: 'star',
            name: 'Icons',
            detail: `Set Icon… on ${listWords(m.decorations.icons.on.map((t) => `${t}s`))}`,
          },
        ]
      : []),
    ...(m.templates
      ? [
          {
            icon: 'file',
            name: 'Templates',
            detail: m.templates.fill
              ? 'Fills in templates as you use them'
              : 'Picks the template for a new note in a folder',
          },
        ]
      : []),
    ...m.codeBlocks.map((block) => ({
      icon: 'picture',
      name: block.title,
      detail: `In a note, in place of a ${block.language} code block`,
    })),
    ...m.noteFields.map((field) => ({
      icon: 'hash',
      name: field.title,
      detail: 'With a note’s word count, in its facts',
    })),
    ...m.features.map((feature) => ({
      icon: 'star',
      name: PLUGIN_FEATURES[feature].title,
      detail: PLUGIN_FEATURES[feature].detail,
    })),
  ];
}

/** What a plugin's `templates` point does (PEN-363), in a few words. */
function templateWords(templates: NonNullable<RegisteredPlugin['manifest']['templates']>): string {
  if (templates.fill && templates.folders) return 'template fields and folder templates';
  return templates.fill ? 'template fields' : 'folder templates';
}

const ACTION_WHERE: Readonly<Record<'table' | 'list' | 'selection', string>> = {
  table: 'In the command palette, in a table',
  list: 'In the command palette, in a list',
  selection: 'In the command palette, with text selected',
};

/** `a, b and c`. */
function listWords(words: readonly string[]): string {
  return words.length <= 1
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]!}`;
}

const ASK_ROWS: Readonly<
  Record<
    Permission,
    { readonly icon: string; readonly detail: (plugin: RegisteredPlugin) => string }
  >
> = {
  bases: { icon: 'base', detail: () => 'Every base in this notebook' },
  notes: { icon: 'file', detail: () => 'Every note in this notebook' },
  tags: { icon: 'hash', detail: () => 'Every tag in this notebook' },
  'notes:write': { icon: 'pencil', detail: () => 'Any note in this notebook' },
  comments: { icon: 'comment', detail: (plugin) => `On its own ${itemWords(plugin)}` },
  contentFrames: {
    icon: 'page',
    detail: (plugin) => {
      const kind = plugin.manifest.kinds[0]?.name.toLowerCase();
      return kind
        ? `${capital(article(kind))} ${kind}’s own files, in a frame of their own`
        : 'Its own files, in a frame of their own';
    },
  },
};

/** What Turn On… lists under May: each permission and site, with what it reaches. */
export function pluginAskRows(plugin: RegisteredPlugin): TurnOnRow[] {
  return [
    ...plugin.manifest.permissions.map((permission) => ({
      icon: ASK_ROWS[permission].icon,
      name: permissionWords(permission),
      detail: ASK_ROWS[permission].detail(plugin),
    })),
    ...plugin.manifest.network.map((host) => ({
      icon: 'globe',
      name: networkWords(host),
      detail: 'Over the internet, from this device',
    })),
  ];
}

/** One plugin as a client's screens show it. */
interface PluginSummary {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly description: string;
  readonly shipped: boolean;
  readonly folder: string | null;
  /** Where Install from GitHub took it from (PEN-296 T9), and that version's name. */
  readonly origin: (PluginOrigin & { readonly version: string }) | null;
  readonly status: 'on' | 'off' | 'paused';
  readonly adds: string;
  readonly asks: readonly string[];
  /** Turn On…'s rows (PEN-331): what it adds, and what it may reach. */
  readonly addRows: readonly TurnOnRow[];
  readonly askRows: readonly TurnOnRow[];
  readonly permissions: readonly string[];
  readonly network: readonly string[];
  readonly kinds: readonly {
    readonly kind: string;
    readonly id: string;
    readonly name: string;
    readonly icon: string;
    readonly extension: string;
    readonly newTitle: string | null;
    /** How its viewer shows an item (Pages' Preview, Side by Side, Source). */
    readonly views: readonly {
      readonly id: string;
      readonly title: string;
      readonly wide: boolean;
    }[];
    /**
     * New <Kind>… asks what it should be, for an agent to make (A1874): the kind has a guide
     * for agents (Pages' guide.md).
     */
    readonly describable: boolean;
  }[];
  /** Its block types' ids (PEN-296 T10): the note's page asks for its files when it has any. */
  readonly blocks: readonly string[];
  /**
   * API 2 (PEN-367, PEN-371): whether it has a service frame (the note's page starts it for its
   * suggesters and actions), its settings as Settings → Plugins shows them, and what it lets have
   * an icon.
   */
  readonly service: boolean;
  readonly settings: readonly SettingManifest[];
  readonly icons: readonly string[];
  /**
   * Its block types as the palette offers them (PEN-296 T5; Android's Search actions): the
   * `Insert: …` title and the slash item that inserts one. Excalidraw's has a command of its own.
   */
  readonly inserts: readonly { readonly title: string; readonly item: string }[];
  /** Its layouts for bases (PEN-376): what New View offers, and View Settings' rows. */
  readonly layouts: readonly BaseViewManifest[];
  /** PEN-389: the code blocks it draws, the note facts it works out and the app's features it turns on. */
  readonly codeBlocks: readonly CodeBlockManifest[];
  readonly noteFields: readonly NoteFieldManifest[];
  readonly features: readonly string[];
  /**
   * Whether its features are all the whole app's (Settings → Plugins lists it under the Primary
   * Notebook only), and whether Android has none of them (Android doesn't list it).
   */
  readonly appWide: boolean;
  readonly notOnAndroid: boolean;
}

export interface RegistrySummary {
  readonly plugins: readonly PluginSummary[];
  readonly broken: readonly { readonly folder: string; readonly problems: readonly string[] }[];
}

/** The registry as plain JSON, for Android's Kotlin. */
export function describeRegistry(registry: PluginRegistry): RegistrySummary {
  return {
    plugins: registry.plugins.map((plugin) => ({
      id: plugin.id,
      name: plugin.manifest.name,
      version: plugin.manifest.version,
      author: plugin.manifest.author,
      description: plugin.manifest.description,
      shipped: plugin.shipped,
      folder: plugin.folder ?? null,
      origin: plugin.origin ? { ...plugin.origin, version: originVersion(plugin.origin) } : null,
      status: plugin.status,
      adds: pluginAdds(plugin),
      asks: pluginAsks(plugin),
      addRows: pluginAddRows(plugin),
      askRows: pluginAskRows(plugin),
      permissions: plugin.manifest.permissions,
      network: plugin.manifest.network,
      kinds: plugin.manifest.kinds.map((kind) => ({
        kind: `${plugin.id}/${kind.id}`,
        id: kind.id,
        name: kind.name,
        icon: kind.icon,
        extension: kind.extension,
        newTitle: kind.new?.title ?? null,
        views: (kind.views ?? []).map((view) => ({
          id: view.id,
          title: view.title,
          wide: view.wide === true,
        })),
        describable: kind.agentGuide !== undefined,
      })),
      blocks: plugin.manifest.blocks.map((block) => block.id),
      service: plugin.manifest.service !== undefined,
      settings: plugin.manifest.settings,
      icons: plugin.manifest.decorations?.icons.on ?? [],
      inserts: blockTypes(registry)
        .filter((type) => type.plugin.id === plugin.id && type.item !== DRAWING_ITEM)
        .map((type) => ({ title: `Insert: ${type.insert.title}`, item: type.item })),
      layouts: plugin.manifest.baseViews,
      codeBlocks: plugin.manifest.codeBlocks,
      noteFields: plugin.manifest.noteFields,
      features: plugin.manifest.features,
      appWide: appWide(plugin.manifest.features),
      notOnAndroid: notOnAndroid(plugin.manifest.features),
    })),
    broken: registry.broken.map((broken) => ({
      folder: broken.folder,
      problems: broken.problems.map((p) => `${p.field}: ${p.message}`),
    })),
  };
}
