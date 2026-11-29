/**
 * What a phone's formatting bar shows (A301, A483): the formatting on at the selection, and which
 * of its buttons can run. The Android editor page sends it to the native bar; the web's phone bar
 * (apps/web/src/notes/PhoneFormatBar.tsx) reads it after each change. One reading for both, so
 * the two bars agree.
 */
import type { Editor } from '@tiptap/core';
import { redoCommand, undoCommand } from '@y/prosemirror';
import { canTurnInto } from './extensions/block-items';
import { moveSelectedBlock } from './extensions/block-move';
import { indentCode } from './extensions/code-block';
import { activeSymbols, canHaveSymbols } from './extensions/line-symbols';

/** Formatting a bar shows as on: the command, and the mark or node (with attributes) it sets. */
const FORMAT_ACTIVE_CHECKS: ReadonlyArray<
  readonly [command: string, name: string, attrs: Record<string, unknown> | undefined]
> = [
  ['editor.bold', 'bold', undefined],
  ['editor.italic', 'italic', undefined],
  ['editor.strike', 'strike', undefined],
  ['editor.code', 'code', undefined],
  ['editor.highlight', 'highlight', undefined],
  ['editor.link', 'link', undefined],
  ['editor.heading1', 'heading', { level: 1 }],
  ['editor.heading2', 'heading', { level: 2 }],
  ['editor.heading3', 'heading', { level: 3 }],
  ['editor.heading4', 'heading', { level: 4 }],
  ['editor.heading5', 'heading', { level: 5 }],
  ['editor.heading6', 'heading', { level: 6 }],
  ['editor.bulletList', 'bulletList', undefined],
  ['editor.orderedList', 'orderedList', undefined],
  ['editor.taskList', 'taskList', undefined],
  ['editor.blockquote', 'blockquote', undefined],
  ['editor.codeBlock', 'codeBlock', undefined],
];

export interface FormatBarState {
  /** The commands whose formatting is on at the selection (`FORMAT_ACTIVE_CHECKS`). */
  readonly active: readonly string[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canIndent: boolean;
  readonly canOutdent: boolean;
  readonly inTable: boolean;
  readonly inCode: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly canTurnInto: boolean;
  /** The line symbols (by slot) every selected line has. */
  readonly symbols: readonly number[];
  readonly canSymbol: boolean;
}

export function formatBarState(editor: Editor): FormatBarState {
  const { state } = editor;
  const inCode = editor.isActive('codeBlock');
  const can = (run: () => boolean) => {
    try {
      return editor.isEditable && run();
    } catch {
      return false;
    }
  };
  return {
    active: FORMAT_ACTIVE_CHECKS.filter(([, name, attrs]) => editor.isActive(name, attrs)).map(
      ([command]) => command,
    ),
    canUndo: can(() => undoCommand(state)),
    canRedo: can(() => redoCommand(state)),
    // In code, Tab is always on, as the key is.
    canIndent: can(
      () =>
        inCode || editor.can().sinkListItem('listItem') || editor.can().sinkListItem('taskItem'),
    ),
    canOutdent: can(
      () =>
        (inCode && indentCode('out')(state)) ||
        editor.can().liftListItem('listItem') ||
        editor.can().liftListItem('taskItem'),
    ),
    inTable: editor.isActive('table'),
    inCode,
    canMoveUp: can(() => moveSelectedBlock(-1)(state)),
    canMoveDown: can(() => moveSelectedBlock(1)(state)),
    canTurnInto: can(() => canTurnInto(editor)),
    symbols: activeSymbols(state),
    canSymbol: can(() => canHaveSymbols(state)),
  };
}
