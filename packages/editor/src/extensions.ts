/**
 * The note editor's TipTap extensions, aligned with the core schema (A9).
 *
 * TipTap's extensions supply rendering, input rules, commands and keyboard
 * handling; the model (content expressions, groups, flags and attributes)
 * comes from `@penmoss/core/schema`, so a document the markdown codec or the
 * engine builds always fits the editor and the other way round. Attributes
 * TipTap adds that core does not model (an ordered list's `type`, a link's
 * `target`/`rel`/`class`) are dropped; attributes core adds (`tight`, a code
 * block's `meta`) are kept on the node but not rendered.
 *
 * The editor grew task by task (T6 text and lists; T9 code; T10 images; T11
 * tables and callouts; T12 math; T14 highlight; T16 wikilinks; T13 embeds and
 * attachments) and now has every core node (A157: raw markdown too).
 * `schema.test.ts` checks every node and mark against core.
 */
import { Templates } from './extensions/templates';
import { markSpecs, nodeSpecs, type MarkName, type NodeName } from '@penmoss/core/schema';
import { InputRule, type AnyExtension, type Attributes, type Mark, type Node } from '@tiptap/core';
import { Bold } from '@tiptap/extension-bold';
import { Code } from '@tiptap/extension-code';
import { Heading, type HeadingOptions, type Level } from '@tiptap/extension-heading';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Highlight } from '@tiptap/extension-highlight';
import { HorizontalRule } from '@tiptap/extension-horizontal-rule';
import { Italic } from '@tiptap/extension-italic';
import { Link } from '@tiptap/extension-link';
import {
  BulletList,
  ListItem,
  ListKeymap,
  OrderedList,
  TaskItem,
  TaskList,
} from '@tiptap/extension-list';
import { Strike } from '@tiptap/extension-strike';
import { TableCell, TableHeader } from '@tiptap/extension-table';
import { StarterKit } from '@tiptap/starter-kit';
import type { AttributeSpec, MarkSpec, NodeSpec } from '@tiptap/pm/model';
import { BlockMove } from './extensions/drag-handle';
import { Callout, memoryFoldState, type FoldState } from './extensions/callout';
import { ChecklistShortcut } from './extensions/checklist';
import { Folding } from './extensions/fold';
import { Find } from './extensions/find';
import { ListJoin } from './extensions/list-join';
import { BlockEdges } from './extensions/block-edges';
import { markRules } from './extensions/mark-rules';
import { TitleArrowUp, TitleHandoff } from './extensions/title-handoff';
import { blockTypeKey } from './block-keys';
import { CodeHighlight, PenmossCodeBlock } from './extensions/code-block';
import { HiddenContent } from './extensions/hidden-content';
import { HighlightTarget } from './extensions/highlight-target';
import { BlockMath, InlineMath } from './extensions/math';
import { PenmossTable, PenmossTableRow, TableShortcuts } from './extensions/table';
import { memoryTableWidths, type TableWidths } from './extensions/table-widths';
import { imageExtension, type ImageServices } from './extensions/image';
import type { LightboxHooks } from './lightbox';
import { PluginBlockExtension, type PluginBlockServices } from './extensions/plugin-block';
import { LinkShortcut } from './extensions/link-shortcut';
import { SlashMenuExtension } from './extensions/slash-menu';
import { SelectionToolbarExtension } from './extensions/bubble-toolbar';
import { Clipboard, type ClipboardOptions } from './clipboard';
import { wikilinkExtension, type LinkServices } from './extensions/wikilink';
import { attachmentExtension, type FileServices } from './extensions/attachment';
import { embedExtension } from './extensions/embed';
import type { BaseEmbedServices } from './extensions/base-embed';
import { TagHighlight } from './extensions/tag-highlight';
import { TextDirection } from './extensions/text-direction';
import { keyLinkExtension } from './extensions/key-link';
import { AgentHighlight } from './extensions/agent-highlight';
import { Comments } from './extensions/comments';
import { RawInline, RawMarkdown } from './extensions/raw-markdown';
import { FootnoteDefinition, FootnoteReference, InlineFootnote } from './extensions/footnotes';
import { CommentBlock, HiddenComment } from './extensions/hidden-comment';
import { FocusSelection } from './extensions/focus-selection';
import { fixedSymbols, LineSymbols, type SymbolSource } from './extensions/line-symbols';
import { DueDate } from './extensions/due-date';
import {
  codeBlockRenderers,
  PluginSuggest,
  type PluginEditorServices,
} from './extensions/plugin-suggest';
import { ListZoom } from './extensions/list-zoom';
import type { LineSymbol } from '@penmoss/core/line-symbols';
import type { PlainDate } from '@penmoss/core/periodic';

/** TipTap's task item, its checkbox carrying the click id Android's editor page records too. */
const TrackedTaskItem = TaskItem.extend({
  addNodeView() {
    const make = this.parent?.();
    if (!make) return null;
    return (props) => {
      const view = make(props);
      view.dom
        .querySelector?.('input[type="checkbox"]')
        ?.setAttribute('data-event', 'editor.task.toggle');
      return view;
    };
  },
});

/**
 * Node and mark names the editor supports: every node core has (A157), so
 * any document the codec or the engine builds opens here.
 */
export const NOTE_NODES = [
  'doc',
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'codeBlock',
  'blockMath',
  'callout',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
  'horizontalRule',
  'hardBreak',
  'inlineMath',
  'text',
  'image',
  'wikilink',
  'embed',
  'attachment',
  'rawMarkdown',
  'rawInline',
  'footnoteReference',
  'footnoteDefinition',
  'inlineFootnote',
  'hiddenComment',
  'commentBlock',
] as const satisfies readonly NodeName[];

export const NOTE_MARKS = [
  'bold',
  'italic',
  'strike',
  'highlight',
  'code',
  'link',
] as const satisfies readonly MarkName[];

const NODE_MODEL_FIELDS = [
  'content',
  'marks',
  'group',
  'inline',
  'atom',
  'code',
  'defining',
  'isolating',
  'selectable',
  'draggable',
  'whitespace',
  'tableRole',
] as const;

/**
 * TipTap attributes for a core attribute set: keeps the parent extension's
 * HTML parsing and rendering for attributes core shares, takes defaults and
 * validation from core, and drops attributes core does not model.
 */
function alignAttributes(
  parent: Attributes,
  core: Record<string, AttributeSpec> | undefined,
): Attributes {
  const out: Attributes = {};
  for (const [name, spec] of Object.entries(core ?? {})) {
    const inherited = parent[name];
    const required = !('default' in spec);
    out[name] = {
      ...(inherited ?? { rendered: false }),
      ...(required ? { isRequired: true } : { default: spec.default as unknown }),
      ...(spec.validate === undefined ? {} : { validate: spec.validate }),
    };
  }
  return out;
}

function coreNodeConfig(name: NodeName) {
  const spec: NodeSpec = nodeSpecs[name];
  const config: Record<string, unknown> = {};
  for (const field of NODE_MODEL_FIELDS) {
    if (spec[field] !== undefined) config[field] = spec[field];
  }
  return { config, attrs: spec.attrs };
}

/** `extension` with its model (content, group, flags, attributes) taken from core. */
export function alignNode<O, S>(extension: Node<O, S>, name: NodeName): Node<O, S> {
  const { config, attrs } = coreNodeConfig(name);
  return extension.extend({
    ...config,
    addAttributes() {
      return alignAttributes(this.parent?.() ?? {}, attrs);
    },
  });
}

/** `extension` with its model (inclusive, excludes, attributes) taken from core. */
export function alignMark<O, S>(extension: Mark<O, S>, name: MarkName): Mark<O, S> {
  const spec: MarkSpec = markSpecs[name];
  return extension.extend({
    // Functions, so an unset core field clears TipTap's value instead of inheriting it.
    inclusive: () => spec.inclusive,
    excludes: () => spec.excludes,
    addAttributes() {
      return alignAttributes(this.parent?.() ?? {}, spec.attrs);
    },
    addInputRules() {
      const fences = MARK_FENCES[name];
      return fences ? markRules(this.type, ...fences) : (this.parent?.() ?? []);
    },
  });
}

/** The marks typed between fences, by markdown's reading of them (mark-rules.ts). */
const MARK_FENCES: Partial<Record<MarkName, readonly string[]>> = {
  bold: ['**', '__'],
  italic: ['*', '_'],
  strike: ['~~'],
  highlight: ['=='],
};

export interface NoteExtensionsOptions {
  /** Storage and display for pasted and dropped images (T10). */
  readonly images?: ImageServices;
  /**
   * Where toggles, folded headings and folded list items remember being open or closed on this
   * device (T11, PEN-361); in memory by default.
   */
  readonly foldState?: FoldState;
  /** Where this device keeps the note's table column widths (PEN-364); in memory by default. */
  readonly tableWidths?: TableWidths;
  /** The note's frontmatter for whole-note copies, "Copied" notices, and native clipboard (T15, T29). */
  readonly clipboard?: Pick<ClipboardOptions, 'note' | 'onCopy' | 'nativeClipboard'>;
  /** Host hooks while a picture lightbox is open (T51 review, A948). */
  readonly lightbox?: LightboxHooks;
  /** The note registry for wikilinks (T16): titles, completion, creating and opening notes. */
  readonly links?: LinkServices;
  /** Storage for attached files (T13): PDFs and other files, their sizes and downloads. */
  readonly files?: FileServices;
  /** The person's line symbols (T44, A743): the synced list, live; the defaults without. */
  readonly symbols?: SymbolSource | readonly LineSymbol[];
  /** Opens Settings → Symbols, for the picker's "Edit symbols…" (T44). */
  readonly onEditSymbols?: () => void;
  /** A symbol slot's shortcut as shown on keycaps, for the picker (T44). */
  readonly symbolShortcut?: (index: number) => string | null;
  /** Today in the notebook's time zone, for due dates (PEN-434); this device's without. */
  readonly today?: () => PlainDate;
  /** Comment threads (T48): highlights, and the toolbar's Comment button. Off by default. */
  readonly comments?: boolean;
  /**
   * Plugin blocks (PEN-28, PEN-296 T10): the slash menu's plugin blocks, and blocks that open on a
   * click. Without it, plugin blocks show as pictures.
   */
  readonly pluginBlocks?: PluginBlockServices;
  /**
   * A right-click in the note with nothing selected (or the context-menu key, Shift+F10) opens
   * the slash menu's blocks there, with no `/` typed. The Mac app and the web; off on Android,
   * where a long-press selects. A function is given what opens it, to call or not once it knows
   * more: the Mac app offers a misspelled word's suggestions instead (A2050).
   */
  readonly blockContextMenu?: boolean | ((open: () => boolean) => void);
  /** Plugins' suggesters (Plugin API 2, PEN-367): typed triggers such as `@`. None without. */
  readonly plugins?: PluginEditorServices;
  /**
   * Bases in notes (PEN-375): `![[Name.base]]` and ```` ```base ```` blocks show the base's view.
   * Without it, a base embed shows as its reference and a base block as code.
   */
  readonly bases?: BaseEmbedServices;
  /** Opens the app's template picker (PEN-363): the slash menu's Template…. None without. */
  readonly pickTemplate?: () => void;
  /** The selection toolbar's Extract to New Note (PEN-373), sent as `EXTRACT_EVENT`. Off without. */
  readonly extract?: boolean;
}

/**
 * Attributes that markdown keeps but TipTap does not render, written to HTML
 * so a copy pasted into another note keeps them (T15): a loose list's
 * tightness, a cell's alignment (shown in the editor too) and a code fence's meta.
 */
const tightAttribute = {
  tight: {
    default: true,
    parseHTML: (element: HTMLElement) => element.getAttribute('data-tight') !== 'false',
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs['tight'] === false ? { 'data-tight': 'false' } : {},
  },
};

function cellAlign(element: HTMLElement): string | null {
  const value = (element.getAttribute('align') ?? element.style.textAlign ?? '').toLowerCase();
  return value === 'left' || value === 'center' || value === 'right' ? value : null;
}

const alignAttribute = {
  align: {
    default: null,
    parseHTML: cellAlign,
    renderHTML: (attrs: Record<string, unknown>) =>
      typeof attrs['align'] === 'string' ? { style: `text-align: ${attrs['align']}` } : {},
  },
};

function withAttributes<O, S>(extension: Node<O, S>, attributes: Attributes): Node<O, S> {
  return extension.extend({
    addAttributes() {
      return { ...this.parent?.(), ...attributes };
    },
  });
}

const codeMetaAttribute = {
  meta: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute('data-meta'),
    renderHTML: (attrs: Record<string, unknown>) =>
      typeof attrs['meta'] === 'string' && attrs['meta'] ? { 'data-meta': attrs['meta'] } : {},
  },
};

/**
 * Extensions for real notes. Undo comes from the Yjs binding (createCollabEditor),
 * so StarterKit's history is off.
 *
 * Marks come first, in core's order: a schema ranks marks by definition order,
 * and the rank decides how marks nest (link outermost, code innermost).
 * Paragraph stays the first block (TipTap gives it a high priority).
 */
export function noteExtensions(options: NoteExtensionsOptions = {}): AnyExtension[] {
  // One device fold state for toggles, headings and list items (T11, PEN-361).
  const foldState = options.foldState ?? memoryFoldState();
  return [
    alignMark(
      Link.configure({
        openOnClick: true,
        autolink: true,
        // A link in the note records its click (PEN-175); a copy's HTML leaves the id out (copy.ts).
        HTMLAttributes: { 'data-event': 'editor.link.open' },
      }),
      'link',
    ),
    alignMark(Italic, 'italic'),
    alignMark(Bold, 'bold'),
    alignMark(Strike, 'strike'),
    alignMark(Highlight, 'highlight'),
    alignMark(
      // Mod-Shift-E rather than TipTap's Mod-E, which T20 gives to the recent-notes switcher.
      Code.extend({
        addKeyboardShortcuts() {
          return { 'Mod-Shift-e': () => this.editor.commands.toggleCode() };
        },
      }),
      'code',
    ),
    // Turn into text and headings with the platform's keys (block-keys.ts, A90).
    Paragraph.extend({
      addKeyboardShortcuts() {
        return { [blockTypeKey(0)]: () => this.editor.commands.setParagraph() };
      },
    }),
    StarterKit.configure({
      paragraph: false,
      undoRedo: false,
      underline: false,
      bold: false,
      italic: false,
      strike: false,
      code: false,
      link: false,
      heading: false,
      codeBlock: false,
      bulletList: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      horizontalRule: false,
    }),
    // Not in a table's cell, where it cut the table in two.
    HorizontalRule.extend({
      addCommands() {
        const parent = this.parent?.();
        return {
          setHorizontalRule: () => (props) =>
            !props.editor.isActive('table') && (parent?.setHorizontalRule?.()(props) ?? false),
        };
      },
      addInputRules() {
        return (this.parent?.() ?? []).map(
          (rule) =>
            new InputRule({
              find: rule.find,
              handler: (props) => (this.editor.isActive('table') ? null : rule.handler(props)),
            }),
        );
      },
    }),
    alignNode(
      Heading.extend({
        addKeyboardShortcuts() {
          return Object.fromEntries(
            (this.options as HeadingOptions).levels.map((level: Level) => [
              blockTypeKey(level),
              () => this.editor.commands.toggleHeading({ level }),
            ]),
          );
        },
      }),
      'heading',
    ),
    alignNode(withAttributes(BulletList, tightAttribute), 'bulletList'),
    alignNode(
      withAttributes(
        OrderedList.extend({
          addInputRules() {
            // `1) ` numbers a list too, as markdown reads it.
            return (this.parent?.() ?? []).map(
              ({ handler }) => new InputRule({ find: /^(\d+)[.)]\s$/, handler }),
            );
          },
        }),
        tightAttribute,
      ),
      'orderedList',
    ),
    alignNode(ListItem, 'listItem'),
    alignNode(withAttributes(TaskList, tightAttribute), 'taskList'),
    alignNode(TrackedTaskItem.configure({ nested: true }), 'taskItem'),
    alignNode(
      withAttributes(
        PenmossCodeBlock.configure({
          bases: options.bases,
          plugins: options.plugins,
          nativeClipboard: options.clipboard?.nativeClipboard,
        }),
        codeMetaAttribute,
      ),
      'codeBlock',
    ),
    CodeHighlight,
    // Ahead of images: a paste or drop with any non-image file is handled here, all of it.
    alignNode(attachmentExtension(options.files), 'attachment'),
    imageExtension(options.images, options.pluginBlocks, options.lightbox),
    PluginBlockExtension.configure({ services: options.pluginBlocks }),
    alignNode(Callout.configure({ foldState }), 'callout'),
    Folding.configure({ foldState }),
    // PEN-360: Find and Replace's matches.
    Find.configure({ titles: options.links }),
    alignNode(PenmossTable, 'table').configure({
      widths: options.tableWidths ?? memoryTableWidths(),
    }),
    alignNode(PenmossTableRow, 'tableRow'),
    alignNode(withAttributes(TableHeader, alignAttribute), 'tableHeader'),
    alignNode(withAttributes(TableCell, alignAttribute), 'tableCell'),
    TableShortcuts,
    ChecklistShortcut,
    ListJoin,
    BlockEdges,
    TitleHandoff,
    TitleArrowUp,
    alignNode(InlineMath, 'inlineMath'),
    alignNode(BlockMath, 'blockMath'),
    alignNode(wikilinkExtension(options.links), 'wikilink'),
    alignNode(
      embedExtension(
        options.links,
        options.images ?? options.files,
        options.files,
        options.bases,
        codeBlockRenderers(options.plugins),
        options.clipboard?.nativeClipboard,
        options.today,
      ),
      'embed',
    ),
    // Markdown kept as written (A157): agents, imports and old versions can hold it.
    alignNode(RawMarkdown, 'rawMarkdown'),
    alignNode(RawInline, 'rawInline'),
    // PEN-362: footnotes, numbered as they are drawn. PEN-366: hidden comments.
    alignNode(FootnoteReference, 'footnoteReference'),
    alignNode(InlineFootnote, 'inlineFootnote'),
    alignNode(FootnoteDefinition, 'footnoteDefinition'),
    alignNode(HiddenComment, 'hiddenComment'),
    alignNode(CommentBlock, 'commentBlock'),
    LinkShortcut,
    BlockMove,
    SlashMenuExtension.configure({
      images: options.images,
      links: options.links,
      files: options.files,
      contextMenu: options.blockContextMenu ?? false,
    }),
    SelectionToolbarExtension,
    // A key pressed as the note takes focus keeps its selection (#224, A1141).
    FocusSelection,
    ListKeymap,
    HiddenContent,
    HighlightTarget,
    Clipboard.configure({ images: options.images, ...options.clipboard }),
    TagHighlight,
    TextDirection,
    keyLinkExtension(options.links),
    AgentHighlight,
    Comments.configure({ enabled: options.comments === true }),
    LineSymbols.configure({
      symbols: Array.isArray(options.symbols)
        ? fixedSymbols(options.symbols)
        : (options.symbols as SymbolSource | undefined),
      onEditSymbols: options.onEditSymbols,
      shortcutOf: options.symbolShortcut,
    }),
    DueDate.configure({ today: options.today }),
    PluginSuggest.configure({ services: options.plugins, links: options.links }),
    ListZoom,
    Templates.configure({ pick: options.pickTemplate, extract: options.extract === true }),
  ];
}
