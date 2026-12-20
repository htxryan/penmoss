/**
 * The commands of one pane (PEN-368; typed `CommandScope` without `Proxy` in T6 of PEN-401).
 * Each pane of the main window shows a page of its own, and a page registers what runs its
 * commands (the open note's ⌘B, Move to Trash, its panel). Each pane reaches the command centre
 * through a `CommandScope` of its own: what it registers, and the editor it points the commands
 * at, reach the centre only while its pane is focused, and are handed over as focus moves.
 */
import type { ActiveEditor, CommandHandler, CommandScope } from './center';

export interface PaneScope {
  /** The centre as the pane's page sees it (`CommandsContext`'s value inside the pane). */
  readonly commands: CommandScope;
  /** The pane gained or lost the focus. */
  setFocused(focused: boolean): void;
}

interface Registration {
  readonly id: string;
  readonly handler: CommandHandler;
  /** Its removal from the centre while it is there. */
  off: (() => void) | null;
}

export function paneScope(center: CommandScope, focused: boolean): PaneScope {
  let isFocused = focused;
  const registrations = new Set<Registration>();
  /** The editor the pane's open note points the commands at (null: none). */
  let editor: ActiveEditor | null = null;

  const register = (id: string, handler: CommandHandler): (() => void) => {
    const registration: Registration = { id, handler, off: null };
    if (isFocused) registration.off = center.register(id, handler);
    registrations.add(registration);
    return () => {
      registrations.delete(registration);
      registration.off?.();
      registration.off = null;
    };
  };

  const setEditor = (active: ActiveEditor | null): void => {
    const was = editor;
    editor = active;
    if (!isFocused) return;
    if (active !== null) center.setEditor(active);
    // Only the pane's own editor is taken back: another pane's stays.
    else if (was !== null && center.editor === was) center.setEditor(null);
  };

  const commands: CommandScope = {
    get version() {
      return center.version;
    },
    subscribe: center.subscribe,
    getVersion: center.getVersion,
    availabilityChanged: () => center.availabilityChanged(),
    subscribeAvailability: center.subscribeAvailability,
    getAvailability: center.getAvailability,
    setEditor,
    get editor() {
      return editor;
    },
    get definitions() {
      return center.definitions;
    },
    get all() {
      return center.all;
    },
    setOff: (ids) => center.setOff(ids),
    setExtra: (definitions) => center.setExtra(definitions),
    setTitles: (titles) => center.setTitles(titles),
    register,
    keysOf: (id) => center.keysOf(id),
    isCustom: (id) => center.isCustom(id),
    blockInserts: () => center.blockInserts(),
    insertBlock: (id) => center.insertBlock(id),
    available: (id) => center.available(id),
    run: (id, context) => center.run(id, context),
    conflicts: (id, combo) => center.conflicts(id, combo),
    allConflicts: () => center.allConflicts(),
    rebind: (id, keys) => center.rebind(id, keys),
    reset: (id) => center.reset(id),
    suspend: () => center.suspend(),
    dispatchMenuShortcut: (combo, target) => center.dispatchMenuShortcut(combo, target),
  };

  return {
    commands,
    setFocused(next: boolean) {
      if (next === isFocused) return;
      isFocused = next;
      if (next) {
        for (const registration of registrations) {
          registration.off ??= center.register(registration.id, registration.handler);
        }
        if (editor !== null) center.setEditor(editor);
        return;
      }
      for (const registration of registrations) {
        registration.off?.();
        registration.off = null;
      }
      if (editor !== null && center.editor === editor) center.setEditor(null);
    },
  };
}
