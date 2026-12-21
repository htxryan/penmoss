/**
 * Every user-visible action in the app as a command (T20, FR-NAV-1): static metadata lives in
 * `@penmoss/core/commands` (`APP_COMMAND_SPECS`) and `@penmoss/editor/commands` (`EDITOR_COMMANDS`);
 * this module resolves default keys for the current platform so the palette, cheat sheet, and
 * shortcut editor share one list.
 */
import {
  APP_COMMAND_SPECS,
  resolveCommandKeys,
  type CommandArea,
  type KeyScope,
} from '@penmoss/core/commands';
import { EDITOR_COMMANDS } from '@penmoss/editor/commands';
import { applePlatformOr } from '@penmoss/editor/keys';

export type { CommandArea, KeyScope };

export interface CommandDefinition {
  readonly id: string;
  readonly title: string;
  readonly area: CommandArea;
  /** Default key combinations; the user's bindings (synced settings) replace them. */
  readonly keys: readonly string[];
  readonly scope: KeyScope;
  /**
   * Acts only in a narrow situation and otherwise passes its keys on to the
   * next command bound to them, so sharing them is not a conflict (A42: Mod+K
   * links selected text, and opens the palette otherwise).
   */
  readonly yields?: boolean;
  /** Not in the palette (it acts on the focused row, or is the palette itself). */
  readonly hidden?: boolean;
  /**
   * Arrives with another task (named here): listed in the shortcut editor so
   * its keys stay reserved, but never run and not in the palette.
   */
  readonly pending?: string;
}

const apple = applePlatformOr(true, false);

const APP_COMMANDS: readonly CommandDefinition[] = APP_COMMAND_SPECS.map((spec) => ({
  id: spec.id,
  title: spec.title,
  area: spec.area,
  keys: resolveCommandKeys(spec.keys, apple),
  scope: spec.scope,
  ...(spec.yields ? { yields: true } : {}),
  ...(spec.hidden ? { hidden: true } : {}),
  ...(spec.pending !== undefined ? { pending: spec.pending } : {}),
}));

/** The app's commands, then the editor's (formatting, then one "Insert: …" per block). */
export const COMMANDS: readonly CommandDefinition[] = [
  ...APP_COMMANDS,
  ...EDITOR_COMMANDS.map((command): CommandDefinition => ({
    id: command.id,
    title: command.title,
    area: command.area,
    keys: command.keys,
    scope: 'editor',
    ...(command.yields ? { yields: true } : {}),
  })),
];
