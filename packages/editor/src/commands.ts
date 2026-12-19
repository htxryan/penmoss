/**
 * The editor's user-visible actions as commands (T20, FR-NAV-1): an id, a
 * title, default key combinations (the `Mod+Shift+E` format, see ./keys.ts)
 * and what it does to an editor. The app's command registry, and Android's
 * editor page, list them, let them be rebound and dispatch their keys; the
 * extensions' own keymaps (the same defaults) stay for editors outside an app
 * (tests). `editor-commands.test.ts` checks that every modified key the
 * extensions bind is one of these defaults.
 */
import type { Editor } from '@tiptap/core';
import { redoCommand, undoCommand } from '@y/prosemirror';
import { asOwnChange } from './collab/binding';
import { insertFootnote } from './extensions/footnotes';
import { toggleHiddenComment } from './extensions/hidden-comment';
import { blockTypeKey, codeBlockKey } from './block-keys';
import { indentCode } from './extensions/code-block';
import { openBlockMenu } from './extensions/slash-menu';
import { CLIPBOARD_COMMANDS, defaultKeys } from './clipboard/commands';
import { BLOCK_ITEMS, blockItem, drawsCodeBlock, type BlockItem } from './extensions/block-items';
import { blockTypesOf, type BlockType } from './extensions/drawing';
import {
  deleteSelectedBlock,
  duplicateSelectedBlock,
  moveSelectedBlock,
} from './extensions/block-move';
import type { SelectionToolbarStorage } from './extensions/bubble-toolbar';
import { selectionToolbarKey, wantsToolbar } from './extensions/bubble-toolbar';
import type { ImageServices } from './extensions/image';
import type { FileServices } from './extensions/attachment';
import { commentsEnabled, requestComment } from './extensions/comments';
import { openSymbolPicker, readDOMSelection, toggleSymbolIn } from './extensions/line-symbols';
import { comboFromKeymapName, formatCombo } from './keys';
import type { LineSymbol } from '@penmoss/core/line-symbols';
import { isApplePlatform } from './keys';
import { codeBlockInListItem, inListItemLine } from './extensions/code-block';
import { foldAtSelection, setAllFolded, unfoldAtSelection } from './extensions/fold';

export interface EditorCommandContext {
  readonly editor: Editor;
  /** Image storage for the Image block (absent: that command is unavailable). */
  readonly images?: ImageServices | undefined;
  /** File storage for the File block (absent: that command is unavailable). */
  readonly files?: FileServices | undefined;
  /** What ran it: a key reads the browser's selection first (T44, line symbols). */
  readonly source?: 'key' | 'palette' | 'button' | 'menu' | undefined;
}

export interface EditorCommand {
  readonly id: string;
  readonly title: string;
  /** Default key combinations, e.g. `Mod+B`. */
  readonly keys: readonly string[];
  /** Palette group. */
  readonly area: 'Editor' | 'Insert' | 'Symbols';
  /**
   * The command acts only in a narrow situation (Link: text selected) and
   * otherwise leaves its keys to the next command bound to them (A42: Mod-K
   * opens the palette when no text is selected).
   */
  readonly yields?: boolean;
  /** Runs the command; false when it does not apply here (the key then falls through). */
  readonly run: (context: EditorCommandContext) => boolean;
}

/** Commands that act on the editor through a TipTap chain (one transaction, one undo step). */
const chain = (editor: Editor) => {
  if (!editor.view.hasFocus()) editor.view.focus();
  return editor.chain();
};

/** Shows the selection toolbar and runs `then` on it; false without a text selection. */
function withToolbar(editor: Editor, then: (storage: SelectionToolbarStorage) => void): boolean {
  if (!wantsToolbar(editor)) return false;
  editor.view.dispatch(editor.state.tr.setMeta(selectionToolbarKey, 'show'));
  const storage = editor.storage as unknown as { selectionToolbar?: SelectionToolbarStorage };
  if (storage.selectionToolbar) then(storage.selectionToolbar);
  return true;
}

const headings = [1, 2, 3, 4, 5, 6].map((level): EditorCommand => ({
  id: `editor.heading${level}`,
  title: `Heading ${level}`,
  keys: [comboFromKeymapName(blockTypeKey(level))],
  area: 'Editor',
  run: ({ editor }) =>
    chain(editor)
      .toggleHeading({ level: level as 1 | 2 | 3 | 4 | 5 | 6 })
      .run(),
}));

const FORMATTING: readonly EditorCommand[] = [
  {
    id: 'editor.bold',
    title: 'Bold',
    keys: ['Mod+B'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleBold().run(),
  },
  {
    id: 'editor.italic',
    title: 'Italic',
    keys: ['Mod+I'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleItalic().run(),
  },
  {
    id: 'editor.strike',
    title: 'Strikethrough',
    keys: ['Mod+Shift+S'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleStrike().run(),
  },
  {
    // Mod-Shift-E, as in the prototype: Mod-E is the recent-notes switcher (A42).
    id: 'editor.code',
    title: 'Inline Code',
    keys: ['Mod+Shift+E'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleCode().run(),
  },
  {
    id: 'editor.highlight',
    title: 'Highlight',
    keys: ['Mod+Shift+H'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleHighlight().run(),
  },
  {
    id: 'editor.link',
    title: 'Link Selected Text',
    keys: ['Mod+K'],
    area: 'Editor',
    yields: true,
    run: ({ editor }) => withToolbar(editor, (storage) => storage.toolbar?.openLink()),
  },
  {
    id: 'editor.toolbar',
    title: 'Focus the Formatting Toolbar',
    keys: ['Alt+F10'],
    area: 'Editor',
    yields: true,
    run: ({ editor }) => withToolbar(editor, (storage) => storage.toolbar?.focus()),
  },
  {
    // T48: a thread on the selection, or at the caret. Not Google Docs' ⌘⌥M: on a Mac that is
    // Minimize All, which the Mac app's Window menu takes first, so ⌘⌥⇧M (beside the panel's
    // ⌘⌥⇧C). Elsewhere Ctrl+Alt is AltGr (A90), so Alt+Shift+M.
    id: 'editor.comment',
    title: 'Comment',
    keys: [isApplePlatform() ? 'Mod+Alt+Shift+M' : 'Alt+Shift+M'],
    area: 'Editor',
    run: ({ editor, source }) => {
      if (!commentsEnabled(editor)) return false;
      // A key is read before the browser says where the caret went (T44): read it now.
      if (source === 'key') readDOMSelection(editor.view);
      requestComment(editor);
      return true;
    },
  },
  {
    id: 'editor.paragraph',
    title: 'Turn into Text',
    keys: [comboFromKeymapName(blockTypeKey(0))],
    area: 'Editor',
    run: ({ editor }) => chain(editor).setParagraph().run(),
  },
  ...headings,
  {
    id: 'editor.bulletList',
    title: 'Bulleted List',
    keys: ['Mod+Shift+8'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleBulletList().run(),
  },
  {
    id: 'editor.orderedList',
    title: 'Numbered List',
    keys: ['Mod+Shift+7'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleOrderedList().run(),
  },
  {
    id: 'editor.taskList',
    title: 'Checklist',
    keys: ['Mod+Shift+9'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleTaskList().run(),
  },
  {
    id: 'editor.blockquote',
    title: 'Quote',
    keys: ['Mod+Shift+B'],
    area: 'Editor',
    run: ({ editor }) => chain(editor).toggleBlockquote().run(),
  },
  {
    id: 'editor.codeBlock',
    title: 'Code Block',
    keys: [comboFromKeymapName(codeBlockKey())],
    area: 'Editor',
    // On a list item's line, the code block goes in the item, after its text (PEN-336).
    run: ({ editor }) =>
      inListItemLine(editor.state)
        ? chain(editor)
            .command(({ tr }) =>
              codeBlockInListItem(tr, editor.schema.nodes['codeBlock']!, { language: null }),
            )
            .run()
        : chain(editor).toggleCodeBlock().run(),
  },
  {
    // PEN-366: `%%…%%`. Obsidian's ⌘/ is Keyboard Shortcuts here, so ⌘⌥/ (⌘⇧/ is the Mac's
    // Help); elsewhere Ctrl+Alt is AltGr (A90), so Ctrl+Shift+/. With a selection ⌘K is Link and
    // the palette can't be reached, so the key is a browser's way to it.
    id: 'editor.hiddenComment',
    title: 'Toggle Hidden Comment',
    keys: [isApplePlatform() ? 'Mod+Alt+/' : 'Mod+Shift+/'],
    area: 'Editor',
    run: ({ editor, source }) => {
      // A key is read before the browser says where the caret went (T44): read it now.
      if (source === 'key') readDOMSelection(editor.view);
      return toggleHiddenComment(editor);
    },
  },
  {
    // PEN-362: the next number at the caret, its definition at the end of the note.
    id: 'editor.footnote',
    title: 'Insert Footnote',
    keys: [],
    area: 'Insert',
    run: ({ editor }) => insertFootnote(editor),
  },
  {
    id: 'editor.undo',
    title: 'Undo',
    keys: ['Mod+Z'],
    area: 'Editor',
    run: ({ editor }) => asOwnChange(() => undoCommand(editor.state, editor.view.dispatch)),
  },
  {
    id: 'editor.redo',
    title: 'Redo',
    keys: ['Mod+Shift+Z', 'Mod+Y'],
    area: 'Editor',
    run: ({ editor }) => asOwnChange(() => redoCommand(editor.state, editor.view.dispatch)),
  },
  {
    // False at the first block, so the browser's own Alt-Shift-↑ (extend selection) still works.
    id: 'editor.moveBlockUp',
    title: 'Move Block Up',
    keys: ['Alt+Shift+Up'],
    area: 'Editor',
    yields: true,
    run: ({ editor }) => moveSelectedBlock(-1)(editor.state, editor.view.dispatch, editor.view),
  },
  {
    id: 'editor.moveBlockDown',
    title: 'Move Block Down',
    keys: ['Alt+Shift+Down'],
    area: 'Editor',
    yields: true,
    run: ({ editor }) => moveSelectedBlock(1)(editor.state, editor.view.dispatch, editor.view),
  },
  {
    // No default keys: the phone's Block menu (T40 P8, ED5) and the palette run it.
    id: 'editor.duplicateBlock',
    title: 'Duplicate Block',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => duplicateSelectedBlock()(editor.state, editor.view.dispatch, editor.view),
  },
  {
    id: 'editor.deleteBlock',
    title: 'Delete Block',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => deleteSelectedBlock()(editor.state, editor.view.dispatch, editor.view),
  },
  // The phones' formatting bars (A301, A483): what Tab, Shift+Tab and the table's keys do, for a
  // soft keyboard that has none of them. No default keys: Tab stays text editing.
  {
    id: 'editor.indent',
    title: 'Indent',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => indent(editor, 'in'),
  },
  {
    id: 'editor.outdent',
    title: 'Outdent',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => indent(editor, 'out'),
  },
  {
    id: 'editor.previousCell',
    title: 'Previous Cell',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => editor.isActive('table') && chain(editor).goToPreviousCell().run(),
  },
  {
    // In the last cell it adds a row first, as Tab does.
    id: 'editor.nextCell',
    title: 'Next Cell',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => {
      if (!editor.isActive('table')) return false;
      if (!editor.can().goToNextCell()) return chain(editor).addRowAfter().goToNextCell().run();
      return chain(editor).goToNextCell().run();
    },
  },
  {
    id: 'editor.addRow',
    title: 'Add Row',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => editor.isActive('table') && chain(editor).addRowAfter().run(),
  },
  {
    id: 'editor.addColumn',
    title: 'Add Column',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => editor.isActive('table') && chain(editor).addColumnAfter().run(),
  },
];

/**
 * Folding (PEN-361, A1924): the heading or list item around the caret, or every one in the note.
 * ⌘⌥[ and ⌘⌥], as VS Code's; elsewhere Ctrl+Alt is AltGr (A90), so Ctrl+Shift+[ and ].
 */
const FOLDING: readonly EditorCommand[] = [
  {
    id: 'editor.fold',
    title: 'Fold',
    keys: [isApplePlatform() ? 'Mod+Alt+[' : 'Mod+Shift+['],
    area: 'Editor',
    run: ({ editor }) => foldAtSelection(editor),
  },
  {
    id: 'editor.unfold',
    title: 'Unfold',
    keys: [isApplePlatform() ? 'Mod+Alt+]' : 'Mod+Shift+]'],
    area: 'Editor',
    run: ({ editor }) => unfoldAtSelection(editor),
  },
  {
    id: 'editor.foldAll',
    title: 'Fold All',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => setAllFolded(editor, true),
  },
  {
    id: 'editor.unfoldAll',
    title: 'Unfold All',
    keys: [],
    area: 'Editor',
    run: ({ editor }) => setAllFolded(editor, false),
  },
];

/**
 * Indent or outdent (A301, A483): in code, Tab's and Shift+Tab's two spaces; in a list, the item
 * sinks into the one above or lifts out of its list.
 */
function indent(editor: Editor, direction: 'in' | 'out'): boolean {
  if (editor.isActive('codeBlock')) {
    if (!editor.view.hasFocus()) editor.view.focus();
    return indentCode(direction)(editor.state, editor.view.dispatch);
  }
  const item = (type: string) =>
    direction === 'in'
      ? chain(editor).sinkListItem(type).run()
      : chain(editor).liftListItem(type).run();
  return item('listItem') || item('taskItem');
}

/**
 * Line symbols (T44, A744): one command per slot of the person's list, toggling that symbol on
 * every line in the selection, and the picker. ⌃1–9 and ⌃0 on Apple platforms (⌘⌥1–6 are
 * headings, A90); Alt+Shift+1–9 and Alt+Shift+0 elsewhere, where Ctrl+Shift+digits are headings
 * and lists and Ctrl+Alt is AltGr (Ryan, 25 Oct 2026). A slot the list does not fill declines,
 * so its key keeps its usual meaning.
 */
const symbolKey = (digit: number) => (isApplePlatform() ? `Ctrl+${digit}` : `Alt+Shift+${digit}`);

const SYMBOL_COMMAND = /^editor\.symbol([1-9])$/;

/**
 * A symbol command's title for the person's list (T51 item 12, A940): "Toggle Symbol ★" for
 * the glyph in its slot; undefined for any other command, and for a slot the list does not
 * fill (its own title, "Toggle Symbol 4", stands).
 */
export function symbolCommandTitle(id: string, symbols: readonly LineSymbol[]): string | undefined {
  const slot = SYMBOL_COMMAND.exec(id)?.[1];
  const symbol = slot === undefined ? undefined : symbols[Number(slot) - 1];
  if (!symbol) return undefined;
  // A list item slot is named by what it is: "Toggle Checkbox" (A1632).
  return symbol.kind ? `Toggle ${symbol.name}` : `Toggle Symbol ${symbol.glyph}`;
}

/** The command that toggles the symbol in slot `index` (0 to 8): `editor.symbol1`–`editor.symbol9`. */
export const symbolCommandId = (index: number): string => `editor.symbol${index + 1}`;

/** A slot's shortcut as a keycap shows it (its first combination), or null: for the symbol picker. */
export const symbolShortcutOf =
  (keysOf: (id: string) => readonly string[]) =>
  (index: number): string | null => {
    const combo = keysOf(symbolCommandId(index))[0];
    return combo ? formatCombo(combo) : null;
  };

const SYMBOL_COMMANDS: readonly EditorCommand[] = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((slot): EditorCommand => ({
    id: symbolCommandId(slot - 1),
    // The slot's own title; in use its glyph names it (symbolCommandTitle, A940).
    title: `Toggle Symbol ${slot}`,
    keys: [symbolKey(slot)],
    area: 'Symbols',
    run: ({ editor, source }) => {
      if (!editor.view.hasFocus()) editor.view.focus();
      return toggleSymbolIn(editor.view, slot - 1, source === 'key');
    },
  })),
  {
    id: 'editor.symbolPicker',
    title: 'Symbols…',
    keys: [symbolKey(0)],
    area: 'Symbols',
    run: ({ editor, source }) => openSymbolPicker(editor, source === 'key'),
  },
];

/** The id of the palette command that inserts a slash-menu block. */
const insertCommandId = (item: Pick<BlockItem, 'id'>) => `editor.insert.${item.id}`;

/** One "Insert …" command per slash-menu block (callout types included). */
const INSERTS: readonly EditorCommand[] = BLOCK_ITEMS.map((item) => ({
  id: insertCommandId(item),
  title: `Insert: ${item.label}`,
  keys: [],
  area: 'Insert',
  run: ({ editor, images, files }) => {
    if ((item.needsImages && !images) || (item.needsFiles && !files)) return false;
    // Mermaid's diagram: only while its plugin is on here (PEN-389).
    if (item.codeBlock && !drawsCodeBlock(editor, item.codeBlock)) return false;
    const { from } = editor.state.selection;
    return item.insert({ editor, range: { from, to: from }, images, files });
  },
}));

/**
 * Insert: Diagram: Excalidraw (A1444), the drawing plugin's block (PEN-296 T11): a command of
 * its own, under the name analytics and the shortcut settings have always had; it does nothing
 * while that plugin is off here. Other plugins' blocks are in the palette as their commands.
 */
const INSERT_DRAWING: EditorCommand = {
  id: 'editor.insert.drawing',
  title: 'Insert: Diagram: Excalidraw',
  keys: [],
  area: 'Insert',
  run: ({ editor, images, files }) => {
    const type = blockTypesOf(editor).find((each) => each.item === 'drawing');
    if (!type) return false;
    const { from } = editor.state.selection;
    return blockItem(type).insert({ editor, range: { from, to: from }, images, files });
  },
};

/**
 * The palette's Insert: … for another plugin's block (PEN-296 T10): the block types on in
 * `editor`, but Excalidraw's, which is a command of its own (`editor.insert.drawing`).
 */
export function paletteBlockTypes(editor: Editor): readonly BlockType[] {
  return blockTypesOf(editor).filter((type) => type.item !== 'drawing');
}

/** Inserts a new block of the type `id` (`<plugin id>/<block id>`) at the caret, in its editor. */
export function insertBlockOfType(context: EditorCommandContext, id: string): boolean {
  const type = blockTypesOf(context.editor).find((each) => each.id === id);
  if (!type) return false;
  const { from } = context.editor.state.selection;
  return blockItem(type).insert({ ...context, range: { from, to: from } });
}

/** The slash menu's blocks, opened from a button or the palette (the phone's +, A482). */
const INSERT_BLOCK: EditorCommand = {
  id: 'editor.insertBlock',
  title: 'Insert a Block…',
  keys: [],
  area: 'Insert',
  run: ({ editor }) => openBlockMenu(editor),
};

/**
 * T15's Copy as Markdown and Copy as rich text, registered under T15's own ids
 * (`copy-markdown`, `copy-rich-text`) with its per-platform defaults: ⌘⇧C and
 * ⌘⌥⇧C on Apple devices; Ctrl+Shift+C elsewhere, and no default for rich
 * text there (Ctrl+Alt+Shift+C is AltGr+Shift+C, which types on some layouts).
 */
const CLIPBOARD: readonly EditorCommand[] = CLIPBOARD_COMMANDS.map((command) => {
  const keys = defaultKeys(command);
  return {
    id: command.id,
    title: command.label,
    keys: keys ? [comboFromKeymapName(keys)] : [],
    area: 'Editor',
    run: ({ editor }) => command.run(editor),
  };
});

export const EDITOR_COMMANDS: readonly EditorCommand[] = [
  ...FORMATTING,
  ...FOLDING,
  ...SYMBOL_COMMANDS,
  ...CLIPBOARD,
  INSERT_BLOCK,
  // In the slash menu's order: the drawing after Mermaid's diagram (A1444).
  ...INSERTS.flatMap((command) =>
    command.id === 'editor.insert.mermaid' ? [command, INSERT_DRAWING] : [command],
  ),
];

/**
 * Keys the extensions bind that are text editing, like typing, not commands:
 * Enter and Tab variants, Backspace and Delete variants, select all, and the
 * arrows code blocks and tables handle, and Escape. They are never rebound.
 */
export const EDITING_KEYS: ReadonlySet<string> = new Set([
  'Enter',
  'Shift+Enter',
  'Mod+Enter',
  'Tab',
  'Shift+Tab',
  'Backspace',
  'Mod+Backspace',
  'Shift+Backspace',
  'Delete',
  'Mod+Delete',
  'Mod+A',
  'Up',
  'Down',
  'Right',
  // Leaves a zoomed-in list item for the whole note (PEN-361), as Escape leaves any mode.
  'Escape',
]);
