/**
 * The commands of one pane (PEN-368). Each pane of the main window shows a page of its own, and
 * a page registers what runs its commands (the open note's ⌘B, Move to Trash, its panel). With
 * two notes open, the last one shown would answer every key, whichever pane has focus. So each
 * pane's page reaches the command centre through a scope of its own: what it registers, and the
 * editor it points the commands at, reach the centre only while its pane is focused, and are
 * handed over as the focus moves. Everything else is the centre's own.
 */
import type { ActiveEditor, CommandCenter, CommandHandler } from './center';

export interface PaneScope {
  /** The centre as the pane's page sees it (`CommandsContext`'s value inside the pane). */
  readonly commands: CommandCenter;
  /** The pane gained or lost the focus. */
  setFocused(focused: boolean): void;
}

interface Registration {
  readonly id: string;
  readonly handler: CommandHandler;
  /** Its removal from the centre while it is there. */
  off: (() => void) | null;
}

export function paneScope(center: CommandCenter, focused: boolean): PaneScope {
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

  const commands = new Proxy(center, {
    get(target, property, receiver) {
      if (property === 'register') return register;
      if (property === 'setEditor') return setEditor;
      if (property === 'editor') return editor;
      const value: unknown = Reflect.get(
        target,
        property,
        receiver === commands ? target : receiver,
      );
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });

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
