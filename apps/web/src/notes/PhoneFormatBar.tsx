import { CommandButton } from '../shell/CommandButton';
import { formatBarState, TURN_INTO_ITEMS, turnInto, type FormatBarState } from '@penmoss/editor';
import { useEffect, useState, type PointerEvent } from 'react';
import { useCommands, useCommandsVersion } from '../commands/hooks';
import { Menu, MenuItem } from '../shell/Menu';
import {
  PHONE_BLOCK_ACTIONS,
  PHONE_FORMAT_BUTTONS,
  PHONE_TEXT_STYLES,
  type PhoneFormatButton,
} from './phone-format-buttons';

// Keeps the caret (and the on-screen keyboard) in the note while a button is pressed.
const keepFocus = (event: PointerEvent) => event.preventDefault();

/** Commands that are on or off at the selection: their buttons show as pressed. */
const TOGGLES = new Set([
  'editor.bold',
  'editor.italic',
  'editor.code',
  'editor.link',
  'editor.bulletList',
  'editor.orderedList',
  'editor.taskList',
]);

/** Whether a button can run now, from the bar's state (as Android's bar greys them, A301). */
function enabled(command: string, state: FormatBarState | null): boolean {
  if (!state) return true;
  switch (command) {
    case 'editor.undo':
      return state.canUndo;
    case 'editor.redo':
      return state.canRedo;
    case 'editor.indent':
      return state.canIndent;
    case 'editor.outdent':
      return state.canOutdent;
    case 'editor.symbolPicker':
      return state.canSymbol;
    default:
      return true;
  }
}

/**
 * The phone's formatting bar (T36), with Android's buttons in Android's order (A301, A482, A483,
 * A747): + opens the slash menu's blocks at the caret, Text Style and Block Actions are the app's
 * menus as sheets, and the table's buttons show while the caret is in a table. It is fixed to the
 * bottom of the screen, which the on-screen keyboard shrinks (`interactive-widget=resizes-content`),
 * so it sits just above the keys; on an iPhone, which lays the keyboard over the page, it moves up
 * by `--keyboard-inset` (shell/keyboard-inset.ts). It scrolls sideways when the phone is narrow.
 * Each button runs the editor command the shortcuts and the palette run (the shared
 * `EDITOR_COMMANDS` Android's bar runs too), and what it shows comes from the same reading of the
 * selection as Android's (`formatBarState`).
 */
export function PhoneFormatBar() {
  const commands = useCommands();
  useCommandsVersion();
  const editor = commands.editor?.editor ?? null;
  const [state, setState] = useState<FormatBarState | null>(null);
  const [turning, setTurning] = useState(false);

  useEffect(() => {
    if (!editor) return;
    const read = () => {
      if (!editor.isDestroyed) setState(formatBarState(editor));
    };
    read();
    editor.on('transaction', read);
    editor.on('focus', read);
    return () => {
      editor.off('transaction', read);
      editor.off('focus', read);
    };
  }, [editor]);

  const title = (id: string) => commands.definitions.get(id)?.title ?? id;

  /**
   * A menu's choice, once the menu has closed and given the focus back: the command takes the
   * focus back to the note, so the keyboard comes back with the caret where it was.
   */
  const fromMenu = (run: () => void) => () =>
    queueMicrotask(() => {
      run();
      if (editor && !editor.isDestroyed && !editor.view.hasFocus()) editor.view.focus();
    });

  const button = (each: PhoneFormatButton) => {
    if (each.kind === 'menu') {
      return each.menu === 'style' ? (
        <Menu
          key="style"
          label={each.label}
          icon={each.icon}
          iconSize={20}
          sheet
          testId="phone-format-style"
          data-event={each.event}
        >
          {PHONE_TEXT_STYLES.map(({ command, label }) => (
            <MenuItem
              key={command}
              data-command={command}
              onClick={fromMenu(() => commands.run(command, { source: 'menu' }))}
            >
              {label}
            </MenuItem>
          ))}
        </Menu>
      ) : (
        <Menu
          key="block"
          label={each.label}
          icon={each.icon}
          iconSize={20}
          sheet
          testId="phone-format-block"
          data-event={each.event}
          onOpenChange={(open) => {
            if (open) setTurning(false);
          }}
        >
          {turning
            ? TURN_INTO_ITEMS.map((item, index) => (
                <MenuItem
                  key={item.id}
                  // The list replaced the item that had the focus: its first item takes it.
                  autoFocus={index === 0}
                  data-event="editor.block-sheet.pick"
                  hint={<span className="menu-keys">{item.icon}</span>}
                  onClick={fromMenu(() => {
                    if (editor && !editor.isDestroyed) turnInto(editor, item);
                  })}
                >
                  {item.label}
                </MenuItem>
              ))
            : [...PHONE_BLOCK_ACTIONS.slice(0, 2), null, ...PHONE_BLOCK_ACTIONS.slice(2)].map(
                (action) =>
                  action === null ? (
                    <MenuItem
                      key="turn-into"
                      data-event="editor.block.turn-into"
                      data-testid="phone-format-turn-into"
                      disabled={state ? !state.canTurnInto : false}
                      onClick={(event) => {
                        // Stays open: the menu turns into the blocks this one can become.
                        event.stopPropagation();
                        setTurning(true);
                      }}
                    >
                      Turn Into…
                    </MenuItem>
                  ) : (
                    <MenuItem
                      key={action.command}
                      data-command={action.command}
                      danger={action.danger === true}
                      disabled={action.can && state ? !state[action.can] : false}
                      onClick={fromMenu(() => commands.run(action.command, { source: 'menu' }))}
                    >
                      {action.label}
                    </MenuItem>
                  ),
              )}
        </Menu>
      );
    }
    if (each.table && !state?.inTable) return null;
    const { command } = each;
    // A feature whose plugin is off has no button (★ while Line Symbols is off, PEN-389).
    if (!commands.definitions.has(command)) return null;
    const label = each.label ?? title(command);
    const pressed = TOGGLES.has(command) ? (state?.active.includes(command) ?? false) : undefined;
    return (
      <CommandButton
        key={command}
        command={command}
        label={label}
        icon={each.icon}
        iconSize={20}
        aria-pressed={pressed}
        disabled={!enabled(command, state) || !commands.available(command)}
        onPointerDown={keepFocus}
      />
    );
  };

  return (
    <div className="phone-format" role="toolbar" aria-label="Formatting">
      {PHONE_FORMAT_BUTTONS.map(button)}
    </div>
  );
}
