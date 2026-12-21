/**
 * Line symbols extension (T44, D36, A740–A746, A1632, A1678–A1680): wires decorations,
 * toggles, margin click handlers, and picker lifecycle into one TipTap extension.
 */
import { DEFAULT_SYMBOLS, type LineSymbol } from '@penmoss/core/line-symbols';
import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { Decoration, EditorView } from '@tiptap/pm/view';
import {
  atTextStart,
  backwardKey,
  caretLineOf,
  changedLines,
  countGutters,
  decorateAll,
  decorateLine,
  gutterOf,
  isCell,
  isRaw,
  lineBefore,
  lineSymbolsKey,
  lineSymbolsOf,
  outsideRun,
  readDOMSelection,
  removeLastSymbol,
  symbolGutterSlots,
  type Drawing,
  type Meta,
  type PluginState,
} from './decorations';
import {
  openSymbolPicker,
  storageOf,
  type LineSymbolsOptions,
  type LineSymbolsStorage,
} from './picker';
import { tickMarginCheckbox } from './toggles';

export {
  lineSymbolsKey,
  lineSymbolsOf,
  readDOMSelection,
  runAt,
  symbolGutterSlots,
} from './decorations';
export {
  closeSymbolPicker,
  fixedSymbols,
  openSymbolPicker,
  symbolPickerOpen,
  type LineSymbolsOptions,
  type LineSymbolsStorage,
  type SymbolSource,
} from './picker';
export { activeSymbols, canHaveSymbols, toggleSymbolIn } from './toggles';

/** Hands an editor a new list of symbols (Settings or sync changed it): every line redraws. */
export function setLineSymbols(editor: Editor, symbols: readonly LineSymbol[]): void {
  if (editor.isDestroyed) return;
  const meta: Meta = { symbols };
  editor.view.dispatch(editor.state.tr.setMeta(lineSymbolsKey, meta));
}

export const LineSymbols = Extension.create<LineSymbolsOptions, LineSymbolsStorage>({
  name: 'lineSymbols',
  // Ahead of the keymaps (Backspace, Enter and ← at the start of a symbol line), behind the
  // slash menu, which takes Enter and the arrows while it is open.
  priority: 999,

  addOptions() {
    return { symbols: undefined, onEditSymbols: undefined, shortcutOf: undefined };
  },

  addStorage() {
    return { picker: null, off: null, options: this.options };
  },

  onBeforeCreate() {
    // A new list from Settings or another device redraws every line (A743). Once per editor,
    // here rather than in a plugin view, which can outlive a view the editor replaced (and
    // before `create`, which TipTap emits a task later).
    const { editor } = this;
    const source = this.options.symbols;
    const storage = storageOf(editor);
    if (storage && source)
      storage.off = source.subscribe(() => setLineSymbols(editor, source.get()));
  },

  onDestroy() {
    const storage = storageOf(this.editor);
    storage?.off?.();
    storage?.picker?.destroy();
    if (storage) {
      storage.picker = null;
      storage.off = null;
    }
  },

  addProseMirrorPlugins() {
    const { editor, options } = this;
    const source = options.symbols;
    /** Opens the picker for the line whose margin was clicked (the caret goes to its text). */
    const open = (view: EditorView, widgetPos: number) => {
      const { state } = view;
      const $pos = state.doc.resolve(Math.min(widgetPos, state.doc.content.size));
      if (
        !(state.selection instanceof TextSelection) ||
        state.selection.$head.parent !== $pos.parent
      )
        view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, widgetPos)));
      if (!view.hasFocus()) view.focus();
      openSymbolPicker(editor);
    };
    const draw: Drawing = { open, tick: tickMarginCheckbox };
    return [
      new Plugin<PluginState>({
        key: lineSymbolsKey,
        state: {
          init: (_config, state) => {
            const symbols = source?.get() ?? DEFAULT_SYMBOLS;
            const caretLine = caretLineOf(state);
            return { symbols, caretLine, ...decorateAll(state.doc, symbols, draw, caretLine) };
          },
          apply: (tr, previous, _old, state) => {
            const meta = tr.getMeta(lineSymbolsKey) as Meta | undefined;
            const caretLine = caretLineOf(state);
            if (meta && 'symbols' in meta) {
              return {
                symbols: meta.symbols,
                caretLine,
                ...decorateAll(state.doc, meta.symbols, draw, caretLine),
              };
            }
            if (!tr.docChanged && caretLine === previous.caretLine) return previous;
            const { symbols } = previous;
            // The gutter's counts follow every margin removed or drawn (A1680).
            const counts = [...previous.counts];
            let set = tr.docChanged
              ? previous.decorations.map(tr.mapping, state.doc, {
                  onRemove: (spec) => {
                    const slots = gutterOf(spec);
                    if (slots > 0) counts[slots]! -= 1;
                  },
                })
              : previous.decorations;
            if (symbols.length === 0) return { symbols, caretLine, decorations: set, counts };
            const lines = tr.docChanged ? changedLines(state.doc, tr) : new Map<number, PMNode>();
            // The caret's old and new lines: a bare last glyph shows or hides as it moves (A741).
            const before = previous.caretLine < 0 ? -1 : tr.mapping.map(previous.caretLine, 1);
            if (before !== caretLine) {
              for (const pos of [before, caretLine]) {
                const line = pos < 0 ? null : state.doc.nodeAt(pos);
                if (line?.isTextblock) lines.set(pos, line);
              }
            }
            const added: Decoration[] = [];
            for (const [pos, line] of lines) {
              // Only this line's own: `find` also returns a neighbour's that touches it.
              const end = pos + line.nodeSize;
              const stale = set.find(pos, end).filter((deco) => deco.from > pos && deco.to < end);
              if (stale.length) {
                countGutters(stale, counts, -1);
                set = set.remove(stale);
              }
              decorateLine(state.doc, line, pos, symbols, draw, added, caretLine);
            }
            if (added.length) {
              countGutters(added, counts);
              set = set.add(state.doc, added);
            }
            return { symbols, caretLine, decorations: set, counts };
          },
        },
        // The caret never rests inside a run (A745). Only the selection moves, so the binding's
        // repair guard leaves this plugin alone (yjs14.ts).
        selectionOnly: true,
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((tr) => tr.selectionSet || tr.docChanged)) return null;
          if (transactions.some(isRaw)) return null;
          const { selection } = state;
          if (!(selection instanceof TextSelection)) return null;
          const symbols = lineSymbolsOf(state);
          if (symbols.length === 0) return null;
          const caret = selection.empty;
          const anchor = outsideRun(state.doc, selection.anchor, symbols, caret);
          const head = caret ? anchor : outsideRun(state.doc, selection.head, symbols, false);
          if (anchor === selection.anchor && head === selection.head) return null;
          return state.tr.setSelection(TextSelection.create(state.doc, anchor, head));
        },
        props: {
          decorations: (state) => lineSymbolsKey.getState(state)?.decorations,
          // The gutter's width (A1680): the stylesheet keeps this many slots left of the text.
          attributes: (state): Record<string, string> => {
            const slots = symbolGutterSlots(state);
            return slots > 0
              ? { 'data-symbol-slots': String(slots), style: `--pm-symbol-slots: ${slots}` }
              : {};
          },
          handleDOMEvents: {
            // A soft keyboard's Backspace (Gboard sends keyCode 229 and then this): at the start
            // of a symbol line's text the browser would reach into the hidden run or do nothing
            // (ProseMirror then retries 50 ms later, closing and reopening the keyboard), so it
            // is handled here, as the key is (T44 review).
            beforeinput: (view, event) => {
              if (event.inputType !== 'deleteContentBackward' || view.composing) return false;
              const found = view.state.selection.empty ? atTextStart(view.state) : null;
              if (!found) return false;
              event.preventDefault();
              removeLastSymbol(view, found.$head.start(), found.run);
              return true;
            },
          },
          handleKeyDown: (view, event) => {
            if (event.isComposing || view.composing) return false;
            if (!['Backspace', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key))
              return false;
            readDOMSelection(view, event);
            const found = atTextStart(view.state);
            if (!found) return false;
            const { $head, run } = found;
            const { state } = view;
            const start = $head.start();
            if (event.key === 'Backspace' && state.selection.empty) {
              removeLastSymbol(view, start, run);
              return true;
            }
            if (event.key === backwardKey(view, $head) && !event.metaKey) {
              // A range collapses to its start, as ← always does (T44 review).
              if (!state.selection.empty && !event.shiftKey) return false;
              // Over the run, to the end of the line before (or nowhere, at the top).
              const target = lineBefore(state, $head);
              if (target === null) return true;
              const anchor = event.shiftKey ? state.selection.anchor : target;
              view.dispatch(
                state.tr
                  .setSelection(TextSelection.create(state.doc, anchor, target))
                  .scrollIntoView(),
              );
              return true;
            }
            if (
              event.key === 'Enter' &&
              state.selection.empty &&
              !event.shiftKey &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey &&
              $head.parentOffset < $head.parent.content.size &&
              !isCell($head.parent)
            ) {
              // The new line goes above and the symbols stay with the text: the line splits at
              // its very start, which the keymaps after this one do from here.
              const meta: Meta = { raw: true };
              view.dispatch(
                state.tr
                  .setSelection(TextSelection.create(state.doc, start))
                  .setMeta(lineSymbolsKey, meta),
              );
              return false;
            }
            return false;
          },
        },
      }),
    ];
  },
});
