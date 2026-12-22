/**
 * Usage analytics' catalogue (PEN-137): every name an event may carry, by kind. A client records
 * only names listed here, and the ingest Worker drops any other, so a name can never be built
 * from data. The catalogue only grows (the Worker deploys before an app that uses new names).
 *
 * Coverage is enforced: `scripts/analytics-names.mjs` checks every `data-event` id, dialog and
 * Settings key the page records are here, and `apps/web/test/unit/analytics-catalogue.test.ts`
 * every command and screen; `packages/cli` checks its commands and `packages/git-notebook` its MCP
 * tools; `scripts/lint-conventions.mjs` checks Android's ids. Both scripts read
 * `apps/android/contract/analytics-catalogue-v1.json`, which `packages/analytics/test/analytics-contract.test.ts` writes from this folder.
 */
import type { EventKind } from '../events';
import { CLI_FLAGS, CLI_NAMES } from './cli-names.gen';
import { BASES_CLICKS } from './clicks/bases';
import { EDITOR_CLICKS } from './clicks/editor';
import { EXTENSION_CLICKS } from './clicks/extension';
import { FIRSTRUN_CLICKS } from './clicks/firstrun';
import { NOTE_CLICKS } from './clicks/note';
import { PLUGINS_CLICKS } from './clicks/plugins';
import { PRIVACY_CLICKS } from './clicks/privacy';
import { RETIRED_CLICK_NAMES } from './clicks/retired';
import { SETTINGS_CLICKS } from './clicks/settings';
import { TABS_CLICKS } from './clicks/tabs';
import { WORKSPACE_CLICKS } from './clicks/workspace';
import { COMMAND_NAMES } from './command-names.gen';
import { DIALOG_NAMES, MENU_NAMES } from './dialogs';
import { FIRSTRUN_STEPS, SCREEN_NAMES, SCROLL_NAMES } from './screens';
import { isSettingWord, SETTING_NAMES, SETTING_VALUES } from './settings';
import { TOOL_NAMES } from './tool-names.gen';

export {
  CLI_FLAGS,
  CLI_NAMES,
  COMMAND_NAMES,
  DIALOG_NAMES,
  FIRSTRUN_STEPS,
  isSettingWord,
  RETIRED_CLICK_NAMES,
  SCREEN_NAMES,
  SCROLL_NAMES,
  SETTING_NAMES,
  SETTING_VALUES,
  TOOL_NAMES,
};

/**
 * Tracked controls' ids (`data-event` on the web, `Modifier.tracked` on Android). A control
 * with a `data-command` is counted once, by its command's run, and needs no id here.
 */
export const CLICK_NAMES: readonly string[] = [
  ...SETTINGS_CLICKS,
  ...BASES_CLICKS,
  ...EDITOR_CLICKS,
  ...NOTE_CLICKS,
  ...FIRSTRUN_CLICKS,
  ...WORKSPACE_CLICKS,
  ...TABS_CLICKS,
  ...PLUGINS_CLICKS,
  ...PRIVACY_CLICKS,
  ...EXTENSION_CLICKS,
];

/**
 * The app's own events. `window` (a window's size, full screen and maximised, PEN-174) and
 * `layout` (the sidebar, the note panel, Full Width, the theme's mode and the tabs) take props of
 * their own (`NAME_PROP_SPECS`), and no other app event takes those.
 */
const APP_NAMES: readonly string[] = [
  'launch',
  'quit',
  'foreground',
  'background',
  'window',
  'layout',
  // A web clip's outcome (PEN-213): saved, link only, or failed, with a reason code.
  'clip',
];
const FEEDBACK_NAMES: readonly string[] = ['sent'];
const SYNC_NAMES: readonly string[] = ['pass'];

/**
 * Session detail (PEN-177): a note's shape when it opens, typing bursts, block splices, the cursor
 * and the selection, by the note's ref and block positions, never a word.
 */
const NOTE_NAMES: readonly string[] = ['open', 'typing', 'blocks', 'cursor', 'select'];

/**
 * The fields an `input` event names (PEN-177): the dialog the field is in (DIALOG_NAMES), and
 * Settings' Search Settings field, which is on a page, not in a dialog.
 */
const INPUT_NAMES: readonly string[] = [...DIALOG_NAMES, 'settingsSearch'];

/** The sidebar tree (PEN-177): a folder expanded or collapsed, a note opened from it. */
const TREE_NAMES: readonly string[] = ['expand', 'collapse', 'open'];

export const CATALOGUE: Readonly<Record<EventKind, readonly string[]>> = {
  app: APP_NAMES,
  command: COMMAND_NAMES,
  screen: SCREEN_NAMES,
  dialog: DIALOG_NAMES,
  click: CLICK_NAMES,
  menu: MENU_NAMES,
  setting: SETTING_NAMES,
  firstrun: FIRSTRUN_STEPS,
  feedback: FEEDBACK_NAMES,
  sync: SYNC_NAMES,
  cli: CLI_NAMES,
  tool: TOOL_NAMES,
  scroll: SCROLL_NAMES,
  note: NOTE_NAMES,
  input: INPUT_NAMES,
  tree: TREE_NAMES,
};

const SETS = new Map(
  Object.entries(CATALOGUE).map(([kind, names]) => [kind, new Set(names)] as const),
);

/** Whether `name` is a known name of `kind`. */
export function isCatalogued(kind: string, name: string): boolean {
  return SETS.get(kind)?.has(name) ?? false;
}
