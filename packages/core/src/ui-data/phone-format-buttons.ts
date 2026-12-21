/**
 * The phone's formatting bar (T36), the buttons of Android's bar (A301, A482, A483, A747) in its
 * order: each the editor command it runs, or one of its two menus, and its icon. Plain data in
 * `@penmoss/core`, free of React, so the web app and the usage dashboard's session player
 * (PEN-178) draw the same bar.
 */
import type { IconName } from './icon-paths';

export type PhoneFormatButton =
  | {
      readonly kind: 'command';
      readonly command: string;
      readonly icon: IconName;
      /** Its name on the bar, where Android's differs from the command's title. */
      readonly label?: string;
      /** Shown only while the caret is in a table (A483). */
      readonly table?: true;
    }
  | {
      readonly kind: 'menu';
      readonly menu: 'style' | 'block';
      readonly label: string;
      readonly icon: IconName;
      /** The menu button's tracked id, Android's (PEN-137). */
      readonly event: string;
    };

const command = (
  id: string,
  icon: IconName,
  extra: { readonly label?: string; readonly table?: true } = {},
): PhoneFormatButton => ({ kind: 'command', command: id, icon, ...extra });

export const PHONE_FORMAT_BUTTONS: readonly PhoneFormatButton[] = [
  command('editor.insertBlock', 'plus', { label: 'Insert a Block' }),
  command('editor.bold', 'bold'),
  command('editor.italic', 'italic'),
  command('editor.code', 'code'),
  command('editor.link', 'link', { label: 'Link' }),
  command('editor.hiddenComment', 'eyeOff', { label: 'Hidden Comment' }),
  {
    kind: 'menu',
    menu: 'style',
    label: 'Text Style',
    icon: 'heading',
    event: 'editor.format.style',
  },
  {
    kind: 'menu',
    menu: 'block',
    label: 'Block Actions',
    icon: 'grip',
    event: 'editor.format.block',
  },
  command('editor.bulletList', 'list'),
  command('editor.orderedList', 'numberedList'),
  command('editor.taskList', 'checklist'),
  command('editor.symbolPicker', 'star', { label: 'Symbol' }),
  command('editor.outdent', 'outdent'),
  command('editor.indent', 'indent'),
  command('editor.previousCell', 'previousCell', { table: true }),
  command('editor.nextCell', 'nextCell', { table: true }),
  command('editor.addRow', 'addRow', { table: true }),
  command('editor.addColumn', 'addColumn', { table: true }),
  command('editor.insert.image', 'picture', { label: 'Add a Picture' }),
  command('editor.insert.file', 'attach', { label: 'Attach a File' }),
  command('editor.undo', 'undo'),
  command('editor.redo', 'redo'),
];

/** The Text Style menu (Android's STYLES): the text styles and the rarer marks. */
export const PHONE_TEXT_STYLES: ReadonlyArray<{
  readonly command: string;
  readonly label: string;
}> = [
  { command: 'editor.paragraph', label: 'Text' },
  { command: 'editor.heading1', label: 'Heading 1' },
  { command: 'editor.heading2', label: 'Heading 2' },
  { command: 'editor.heading3', label: 'Heading 3' },
  { command: 'editor.heading4', label: 'Heading 4' },
  { command: 'editor.heading5', label: 'Heading 5' },
  { command: 'editor.heading6', label: 'Heading 6' },
  { command: 'editor.blockquote', label: 'Quote' },
  { command: 'editor.codeBlock', label: 'Code Block' },
  { command: 'editor.strike', label: 'Strikethrough' },
  { command: 'editor.highlight', label: 'Highlight' },
];

/** The Block Actions menu (Android's, A482), Turn Into… aside. */
export const PHONE_BLOCK_ACTIONS: ReadonlyArray<{
  readonly command: string;
  readonly label: string;
  readonly can?: 'canMoveUp' | 'canMoveDown';
  readonly danger?: true;
}> = [
  { command: 'editor.moveBlockUp', label: 'Move Up', can: 'canMoveUp' },
  { command: 'editor.moveBlockDown', label: 'Move Down', can: 'canMoveDown' },
  { command: 'editor.duplicateBlock', label: 'Duplicate Block' },
  { command: 'editor.deleteBlock', label: 'Delete Block', danger: true },
];
