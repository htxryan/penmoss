/**
 * Picker lifecycle and storage accessors for the line symbols extension (A746, A747).
 */
import type { LineSymbol } from '@penmoss/core/line-symbols';
import type { Editor } from '@tiptap/core';
import { SymbolPicker } from '../symbol-picker';
import { lineSymbolsOf, readDOMSelection } from './decorations';
import { activeSymbols, canHaveSymbols, toggleSymbolIn } from './toggles';

/** Where the editor reads the person's symbols, and hears when they change (Settings, sync). */
export interface SymbolSource {
  get(): readonly LineSymbol[];
  subscribe(listener: () => void): () => void;
}

/** A fixed list as a source (tests, an editor outside the app). */
export const fixedSymbols = (symbols: readonly LineSymbol[]): SymbolSource => ({
  get: () => symbols,
  subscribe: () => () => {},
});

export interface LineSymbolsOptions {
  /** The person's symbols (default: the built-in list). */
  readonly symbols: SymbolSource | undefined;
  /** Opens Settings → Symbols ("Edit symbols…" in the picker); absent, the picker has no such item. */
  readonly onEditSymbols: (() => void) | undefined;
  /** A slot's shortcut as shown on keycaps (`⌃1`), for the picker; absent, none is shown. */
  readonly shortcutOf: ((index: number) => string | null) | undefined;
}

export interface LineSymbolsStorage {
  picker: SymbolPicker | null;
  /** Stops following the source. */
  off: (() => void) | null;
  readonly options: LineSymbolsOptions;
}

/** The storage of an editor's line symbols extension, if it has one. */
export const storageOf = (editor: Editor): LineSymbolsStorage | undefined =>
  (editor.storage as unknown as { lineSymbols?: LineSymbolsStorage }).lineSymbols;

/**
 * Opens the symbol picker at the caret's line (A746): every symbol, ticked when every line in
 * the selection has it, and "Edit symbols…". False when no line here may carry one.
 */
export function openSymbolPicker(editor: Editor, fromKey = false): boolean {
  const storage = storageOf(editor);
  if (fromKey && editor.view.hasFocus()) readDOMSelection(editor.view);
  if (!storage || !canHaveSymbols(editor.state)) return false;
  storage.picker ??= new SymbolPicker(editor, {
    symbols: () => lineSymbolsOf(editor.state),
    active: () => activeSymbols(editor.state),
    toggle: (index) => {
      if (!editor.view.hasFocus()) editor.view.focus();
      toggleSymbolIn(editor.view, index);
    },
    onEditSymbols: storage.options.onEditSymbols,
    shortcutOf: storage.options.shortcutOf,
  });
  storage.picker.open();
  return true;
}

/** Closes the symbol picker if it is open (Back on Android, A747); whether it was. */
export function closeSymbolPicker(editor: Editor): boolean {
  const picker = storageOf(editor)?.picker;
  if (!picker?.isOpen) return false;
  picker.close();
  return true;
}

/** Whether the editor's symbol picker is open. */
export const symbolPickerOpen = (editor: Editor): boolean =>
  storageOf(editor)?.picker?.isOpen ?? false;
