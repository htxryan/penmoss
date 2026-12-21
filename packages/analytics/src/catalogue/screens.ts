/**
 * Screen kinds: what kind of page, never a route or an id. `settings.<section>` for each
 * Settings page, and `firstrun.<step>` for each first-run screen.
 */
const SETTINGS_SCREENS: readonly string[] = [
  'appearance',
  'sidebar',
  'note',
  'symbols',
  'journal',
  // PEN-363: each notebook's Templates folder.
  'templates',
  'quick-capture',
  'shortcuts',
  'ai-descriptions',
  // Plugins (PEN-296).
  'plugins',
  'git-notebooks',
  'git-notebook',
  'agents',
  'agent-activity',
  'meaning',
  'github',
  'updates',
  'storage',
  'whats-new',
  'privacy',
  'privacy-data',
  'this-browser',
  'browser-extension',
  'search',
  'home',
];

/** The first run's screen kinds on main (first-run-flow.ts, FirstRunFlow.kt), then consent. */
export const FIRSTRUN_STEPS: readonly string[] = [
  'welcome',
  'goal',
  'way',
  'github',
  'accounts',
  'create',
  'list',
  'branch',
  'repo',
  'folder',
  'url',
  'git-missing',
  'name',
  'setup',
  'ai',
  'ai-provider',
  'consent',
];

export const SCREEN_NAMES: readonly string[] = [
  'home',
  'note',
  'journal',
  'graph',
  'trash',
  'tags',
  'tasks',
  // The Time Machine's page, removed (PEN-190); kept, as the catalogue only grows.
  'time-machine',
  'history',
  'search',
  'capture',
  'agent-activity',
  'feedback',
  'notebook',
  'welcome',
  // PEN-254: browser extension surfaces.
  'extension-panel',
  'extension-popup',
  'extension-options',
  'extension-newtab',
  'extension-note',
  'settings',
  ...SETTINGS_SCREENS.map((section) => `settings.${section}`),
  ...FIRSTRUN_STEPS.map((step) => `firstrun.${step}`),
  // The Properties page (PEN-377).
  'properties',
];

/**
 * The areas a `scroll` event names (PEN-175): the note, the sidebar and its own scrollers (the
 * folder tree, Recent Notes and Tags), a Settings page, and Settings' list of pages. Android's
 * drawer has no inner scrollers, so it records only `sidebar`.
 */
export const SCROLL_NAMES: readonly string[] = [
  'note',
  'sidebar',
  'sidebar.folders',
  'sidebar.recent',
  'sidebar.tags',
  'settings',
  'settings.nav',
];
