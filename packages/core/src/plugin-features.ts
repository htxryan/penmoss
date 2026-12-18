/**
 * Features the app draws only while a plugin that names them is on (PEN-389). The code of each
 * stays the app's own, woven into the editor, the menus and Android's screens; a built-in plugin's
 * manifest names it in `features`, as Icons names `decorations.icons` (A1940), so a person can
 * turn the feature off in Settings → Plugins and nothing in their notes changes.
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
  },
  footnotesTab: {
    scope: 'note',
    android: true,
    title: 'Footnotes Tab',
    detail: 'A note’s footnotes in its side panel',
  },
  noteKeys: {
    scope: 'note',
    android: true,
    title: 'Note Keys',
    detail: 'Keys such as PEN-12 for a folder’s notes, linked wherever they’re named',
  },
  dadJokes: {
    scope: 'app',
    android: true,
    title: 'Dad Jokes',
    detail: 'A joke where no note is open',
  },
  homepage: {
    scope: 'app',
    android: true,
    title: 'Homepage',
    detail: 'What Penmoss opens with, and a note to go back to',
  },
  linkPreviews: {
    scope: 'app',
    android: false,
    title: 'Hover Previews',
    detail: 'A linked note beside the link while ⌘ (Ctrl elsewhere) is held',
  },
  workspaces: {
    scope: 'app',
    android: false,
    title: 'Saved Workspaces',
    detail: 'Layouts of panes and tabs to open again',
  },
} as const satisfies Record<
  string,
  {
    readonly scope: 'note' | 'app';
    readonly android: boolean;
    readonly title: string;
    readonly detail: string;
  }
>;

export type PluginFeature = keyof typeof PLUGIN_FEATURES;

export const PLUGIN_FEATURE_NAMES = Object.keys(PLUGIN_FEATURES) as PluginFeature[];

export function isPluginFeature(value: unknown): value is PluginFeature {
  return typeof value === 'string' && Object.hasOwn(PLUGIN_FEATURES, value);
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
