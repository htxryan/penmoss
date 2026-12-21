/**
 * Features the app draws only while a plugin that names them is on (PEN-389). The code of each
 * stays the app's own, woven into the editor, the menus and Android's screens; a built-in plugin's
 * manifest names it in `features`, as Icons names `decorations.icons` (A1940), so a person can
 * turn the feature off in Settings → Plugins and nothing in their notes changes.
 *
 * Each feature owns its commands and Settings sections here (PEN-410), so turning the plugin off
 * hides them without a parallel lookup table in the web app.
 *
 * A feature of a note follows the plugin's state in that note's notebook; a feature of the whole
 * app follows it in the Primary Notebook, which holds the app's settings.
 */

/** Every feature a plugin may name, with what it reaches and where it exists. */
export const PLUGIN_FEATURES = {
  lineSymbols: {
    scope: 'note',
    android: true,
    title: 'Line Symbols',
    detail: 'Symbols such as ★ and ? in the margin of a line',
    commands: [
      'app.symbols',
      'editor.symbol1',
      'editor.symbol2',
      'editor.symbol3',
      'editor.symbol4',
      'editor.symbol5',
      'editor.symbol6',
      'editor.symbol7',
      'editor.symbol8',
      'editor.symbol9',
      'editor.symbolPicker',
      'editor.insert.symbol',
    ],
    settingsSections: ['symbols'],
  },
  footnotesTab: {
    scope: 'note',
    android: true,
    title: 'Footnotes Tab',
    detail: 'A note’s footnotes in its side panel',
    commands: ['note.footnotesPanel'],
    settingsSections: [],
  },
  noteKeys: {
    scope: 'note',
    android: true,
    title: 'Note Keys',
    detail: 'Keys such as PEN-12 for a folder’s notes, linked wherever they’re named',
    commands: [],
    settingsSections: [],
  },
  dadJokes: {
    scope: 'app',
    android: true,
    title: 'Dad Jokes',
    detail: 'A joke where no note is open',
    commands: [],
    settingsSections: [],
  },
  homepage: {
    scope: 'app',
    android: true,
    title: 'Homepage',
    detail: 'What Penmoss opens with, and a note to go back to',
    commands: ['app.homepage', 'note.setHomepage'],
    settingsSections: [],
  },
  linkPreviews: {
    scope: 'app',
    android: false,
    title: 'Hover Previews',
    detail: 'A linked note beside the link while ⌘ (Ctrl elsewhere) is held',
    commands: [],
    settingsSections: [],
  },
  workspaces: {
    scope: 'app',
    android: false,
    title: 'Saved Workspaces',
    detail: 'Layouts of panes and tabs to open again',
    commands: ['workspace.open', 'workspace.save'],
    settingsSections: [],
  },
} as const satisfies Record<
  string,
  {
    readonly scope: 'note' | 'app';
    readonly android: boolean;
    readonly title: string;
    readonly detail: string;
    readonly commands: readonly string[];
    readonly settingsSections: readonly string[];
  }
>;

export type PluginFeature = keyof typeof PLUGIN_FEATURES;

export const PLUGIN_FEATURE_NAMES = Object.keys(PLUGIN_FEATURES) as PluginFeature[];

export function isPluginFeature(value: unknown): value is PluginFeature {
  return typeof value === 'string' && Object.hasOwn(PLUGIN_FEATURES, value);
}

const COMMAND_TO_FEATURE = new Map<string, PluginFeature>();
const SECTION_TO_FEATURE = new Map<string, PluginFeature>();
for (const feature of PLUGIN_FEATURE_NAMES) {
  for (const command of PLUGIN_FEATURES[feature].commands) COMMAND_TO_FEATURE.set(command, feature);
  for (const section of PLUGIN_FEATURES[feature].settingsSections) {
    SECTION_TO_FEATURE.set(section, feature);
  }
}

/** Which feature owns `commandId`, or null when the command is always available. */
export function featureOfCommand(commandId: string): PluginFeature | null {
  return COMMAND_TO_FEATURE.get(commandId) ?? null;
}

/** Which feature owns Settings section `sectionId`, or null when the section is always available. */
export function featureOfSettingsSection(sectionId: string): PluginFeature | null {
  return SECTION_TO_FEATURE.get(sectionId) ?? null;
}

/** Whether every feature a plugin names is one of the whole app's (it follows the Primary Notebook). */
export function appWide(features: readonly string[]): boolean {
  return (
    features.length > 0 &&
    features.every((f) => isPluginFeature(f) && PLUGIN_FEATURES[f].scope === 'app')
  );
}

/** Whether a plugin with these features does nothing on Android (it isn't listed there). */
export function notOnAndroid(features: readonly string[]): boolean {
  return (
    features.length > 0 && features.every((f) => isPluginFeature(f) && !PLUGIN_FEATURES[f].android)
  );
}

/** Only Penmoss's own plugins may name a feature: the code it turns on is the app's. */
export const FEATURE_PLUGIN_PREFIX = 'app.penmoss.';
