/**
 * Plugin blocks (PEN-296 T10, P10), first made for drawings (PEN-28): a block a plugin adds is a
 * picture linked to its source file, made and edited in the plugin's own full-window editor.
 *
 * A block is not a node of its own: it is core's `image` of a rendered picture, linked to the
 * source it was made from, alone in its paragraph. An Excalidraw drawing is one:
 *
 *     [![Excalidraw Diagram](attachments/<sha256>.svg)](attachments/<sha256>.excalidraw)
 *
 * so the repository and GitHub show the picture, agents read an image link, and every client of
 * any age keeps it as a linked picture: no schema change and no new notebook format. Both files
 * are content-addressed attachments; an edit writes a new pair and points the picture at it.
 *
 * The editor shows such a picture as a block when a plugin that is on here declares its pair of
 * extensions (`PluginBlock`): the picture as wide as a picture. A click selects it, as it does a
 * picture; Edit and Delete buttons in its top-right corner (on hover, or while it is selected)
 * open it in the plugin's editor, through `PluginBlockServices`, or remove it, as Enter and Backspace
 * do on the selected block. Without the services, in a read-only note, or with its plugin off,
 * a block is a picture you can look at, with no buttons.
 */
import { parseAttachmentPath } from '@penmoss/core/attachments';
import { isBlockPlaceholder } from '@penmoss/core/block-picture';
import { Extension, type Editor } from '@tiptap/core';
import type { Mark, Node as PMNode, Schema } from '@tiptap/pm/model';
import { NodeSelection, Plugin, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import type { ImageServices } from './image';
import { lineIcon, type EditorIconName } from '../icons';

/** A kind of block a plugin adds (its manifest's `blocks`), as the editor needs it. */
export interface PluginBlock {
  /** `<plugin id>/<block id>`. */
  readonly id: string;
  /** Its name, and a new block's alt text: `Excalidraw Diagram`. */
  readonly name: string;
  /** The source attachment's extension: `excalidraw`. */
  readonly source: string;
  /** The picture's: `svg`, `png` or `webp`. */
  readonly picture: string;
  /** Its entry in the slash menu, the block menu and the palette. */
  readonly insert: {
    readonly title: string;
    readonly command?: string;
    readonly keywords: readonly string[];
  };
  /**
   * Its slash-menu item's id: derived from `insert.command` (`editor.insert.<slug>` -> `<slug>`)
   * when declared by a built-in plugin (such as `drawing` for Excalidraw), else `plugin-...`.
   */
  readonly item: string;
}

/** The pair of files one version of a block is: its picture and its source. */
export interface PluginBlockFiles {
  /** `attachments/<sha256>.svg`, what the note shows. */
  readonly picture: string;
  /** `attachments/<sha256>.excalidraw`, what the editor opens. */
  readonly source: string;
  /** A new block's alt text, if its editor gave one (else the type's name). */
  readonly alt?: string;
}

/** The plugin blocks on here and their editors, from the app; without them, blocks are pictures. */
export interface PluginBlockServices {
  /** The block types whose plugins are on here, read each time a block is shown or offered. */
  types(): readonly PluginBlock[];
  /**
   * Opens `type`'s editor on the source at `source` (an attachment path), or on nothing for a
   * new block. Resolves with the files Done stored, or null when it was cancelled (or a new
   * block was left empty).
   */
  edit(type: PluginBlock, source: string | null): Promise<PluginBlockFiles | null>;
  /**
   * Draws a block an agent made or changed (PEN-296 T5), whose picture is the placeholder, with
   * its plugin's editor in a frame no one sees: the new picture's path, or null when it couldn't.
   */
  render?(type: PluginBlock, source: string): Promise<string | null>;
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const PICTURES = new Set(['svg', 'png', 'webp', 'jpg', 'jpeg', 'gif', 'avif']);

/** The attachment extension a path inside the notebook names, or null (web addresses too). */
function attachmentExt(path: unknown): string | null {
  if (typeof path !== 'string' || SCHEME.test(path) || path.startsWith('/')) return null;
  return parseAttachmentPath(path)?.ext ?? null;
}

/** The link mark on a picture to an attachment that isn't a picture: a block's source. */
function sourceLink(marks: readonly Mark[]): Mark | null {
  return (
    marks.find((mark) => {
      if (mark.type.name !== 'link') return false;
      const ext = attachmentExt(mark.attrs['href']);
      return ext !== null && !PICTURES.has(ext);
    }) ?? null
  );
}

/**
 * Whether `node` is a block of some plugin, on here or not: a picture attachment linked to a
 * source attachment (usage analytics counts it as a drawing).
 */
export function isBlockPicture(node: PMNode): boolean {
  return (
    node.type.name === 'image' &&
    attachmentExt(node.attrs['src']) !== null &&
    sourceLink(node.marks) !== null
  );
}

/** The block `node` is, of one of `types`, with its files; else null. */
export function pluginBlockOf(
  node: PMNode,
  types: readonly PluginBlock[],
): { readonly type: PluginBlock; readonly files: PluginBlockFiles } | null {
  if (node.type.name !== 'image') return null;
  const pictureExt = attachmentExt(node.attrs['src']);
  const link = sourceLink(node.marks);
  if (!pictureExt || !link) return null;
  const sourceExt = attachmentExt(link.attrs['href']);
  // An agent's block shows the placeholder (an SVG) until it is drawn, whatever its type's picture.
  const placeholder = isBlockPlaceholder(node.attrs['src'] as string);
  const type = types.find(
    (each) => each.source === sourceExt && (placeholder || each.picture === pictureExt),
  );
  if (!type) return null;
  return {
    type,
    files: { picture: node.attrs['src'] as string, source: link.attrs['href'] as string },
  };
}

/** A block's picture, linked to its source: what goes in the note. */
export function pluginBlockNode(
  schema: Schema,
  type: PluginBlock,
  files: PluginBlockFiles,
  attrs: Record<string, unknown> = {},
) {
  const link = schema.marks['link']!.create({ href: files.source, title: null });
  const alt = files.alt ?? type.name;
  return schema.nodes['image']!.create({ alt, ...attrs, src: files.picture }, null, [link]);
}

/**
 * Points the block at `pos` at a new pair of files, keeping its alt text and width, and selects
 * it. False when `pos` no longer holds a block of `types`.
 *
 * Two transactions: the picture, then the link. The Yjs binding (`@y/prosemirror`) writes a
 * change of both an inline node's attributes and its link in one transaction to its own document
 * but leaves the editor's with the old link, which would open the old source (PEN-28,
 * plugin-block.test.ts). The note is a block at every step, and Undo takes both back together (the
 * undo manager merges changes this close).
 */
export function replacePluginBlock(
  view: EditorView,
  pos: number,
  files: PluginBlockFiles,
  types: readonly PluginBlock[],
): boolean {
  const node = view.state.doc.nodeAt(pos);
  if (!node || !pluginBlockOf(node, types)) return false;
  const link = view.state.schema.marks['link']!;
  view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: files.picture }));
  const tr = view.state.tr
    .removeMark(pos, pos + 1, link)
    .addMark(pos, pos + 1, link.create({ href: files.source, title: null }));
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/**
 * Puts a new block at `at`: in the paragraph there when it is empty, else in a paragraph of its
 * own after the textblock holding `at` (a block is never beside text). Selects it.
 */
export function placePluginBlock(
  tr: Transaction,
  at: number,
  type: PluginBlock,
  files: PluginBlockFiles,
): void {
  const { schema } = tr.doc.type;
  const node = pluginBlockNode(schema, type, files);
  const $at = tr.doc.resolve(Math.min(Math.max(at, 0), tr.doc.content.size));
  const block = $at.parent;
  let pos: number;
  if (block.type.name === 'paragraph' && block.content.size === 0 && $at.depth > 0) {
    pos = $at.start();
    tr.insert(pos, node);
  } else if (block.isTextblock && $at.depth > 0) {
    const after = $at.after();
    tr.insert(after, schema.nodes['paragraph']!.create(null, node));
    pos = after + 1;
  } else {
    tr.insert($at.pos, schema.nodes['paragraph']!.create(null, node));
    pos = $at.pos + 1;
  }
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  tr.scrollIntoView();
}

/** The block services an editor was made with (the PluginBlock extension's), if any. */
export function pluginBlockServicesOf(editor: Editor): PluginBlockServices | undefined {
  const storage = editor.storage as unknown as { pluginBlock?: PluginBlockStorage };
  return storage.pluginBlock?.services;
}

/** The block types on here, for an editor's menus: none without services. */
export function blockTypesOf(editor: Editor): readonly PluginBlock[] {
  return pluginBlockServicesOf(editor)?.types() ?? [];
}

/** One block editor at a time per editor: a second open while one is up does nothing. */
const editing = new WeakSet<EditorView>();

/**
 * Opens a new block of `type` for the place `at` and, on Done, puts it there. The place is mapped
 * through every edit made while the block's editor is open (another device's, an agent's).
 */
export async function insertPluginBlock(
  editor: Editor,
  type: PluginBlock,
  at: number,
): Promise<boolean> {
  const services = pluginBlockServicesOf(editor);
  const { view } = editor;
  if (!services || editing.has(view)) return false;
  editing.add(view);
  let point = at;
  const follow = ({ transaction }: { transaction: Transaction }) => {
    point = transaction.mapping.map(point);
  };
  editor.on('transaction', follow);
  try {
    const files = await services.edit(type, null);
    if (editor.isDestroyed) return false;
    // Focus comes back to the note, where the menu was, whether or not a block was made.
    view.focus();
    if (!files) return false;
    const tr = editor.state.tr;
    placePluginBlock(tr, point, type, files);
    view.dispatch(tr);
    return true;
  } finally {
    editor.off('transaction', follow);
    editing.delete(view);
  }
}

/**
 * Opens the block at `getPos()` in its editor and, on Done, points it at the new files.
 * `getPos` is read again once the editor closes, so the block is found where it moved to.
 */
async function editPluginBlock(
  view: EditorView,
  services: PluginBlockServices,
  getPos: () => number | undefined,
): Promise<boolean> {
  const pos = getPos();
  const node = pos === undefined ? null : view.state.doc.nodeAt(pos);
  const types = services.types();
  const found = node ? pluginBlockOf(node, types) : null;
  if (!found || !view.editable || editing.has(view)) return false;
  editing.add(view);
  try {
    const saved = await services.edit(found.type, found.files.source);
    if (view.isDestroyed) return false;
    view.focus();
    if (!saved) return false;
    const now = getPos();
    const current = now === undefined ? null : view.state.doc.nodeAt(now);
    // Still the block that was opened (not one another device changed meanwhile).
    if (now === undefined || !current) return false;
    if (pluginBlockOf(current, types)?.files.source !== found.files.source) return false;
    return replacePluginBlock(view, now, saved, types);
  } finally {
    editing.delete(view);
  }
}

/** Each block's view by its element, so Enter on a selected block opens that view's. */
const views = new WeakMap<globalThis.Node, PluginBlockView>();

/** One of a block's corner buttons: a line icon, named by its label (and its tooltip). */
function toolButton(
  doc: Document,
  label: string,
  icon: EditorIconName,
  kind: string,
): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = `pm-drawing-tool pm-drawing-${kind}`;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.dataset['testid'] = `drawing-${kind}`;
  // The note keeps focus and its selection: Enter, Backspace and ⌘Z still act on the block.
  button.tabIndex = -1;
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.append(lineIcon(doc, icon, 14));
  return button;
}

/**
 * Shows one plugin block: its picture (or its alt text while it loads or when it cannot be
 * had). A click selects it. Where the note is editable and the app has block services, Edit
 * and Delete buttons show in its top-right corner on hover and while it is selected; Enter on the
 * selected block edits it too, and Backspace or Delete removes it, as they do a picture.
 */
export class PluginBlockView implements NodeView {
  readonly dom: HTMLSpanElement;
  private readonly img: HTMLImageElement;
  private readonly fallback: HTMLSpanElement;
  /** Edit and Delete, only where the app has block services. */
  private readonly tools: HTMLSpanElement | null = null;
  private loading: AbortController | null = null;
  /** The source whose URL this view holds (given back on change and on destroy). */
  private shown: string | null = null;

  constructor(
    private node: PMNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly images: ImageServices | undefined,
    private readonly blocks: PluginBlockServices,
    private readonly type: PluginBlock,
  ) {
    const doc = view.dom.ownerDocument;
    // `pm-image` too: a plugin block sits on its own line exactly as a picture does (A506).
    this.dom = doc.createElement('span');
    this.dom.className = 'pm-image pm-drawing';
    this.dom.contentEditable = 'false';
    this.dom.dataset['testid'] = 'drawing';
    this.img = doc.createElement('img');
    this.img.draggable = false;
    this.fallback = doc.createElement('span');
    this.fallback.className = 'pm-image-fallback';
    const frame = doc.createElement('span');
    frame.className = 'pm-image-frame';
    frame.append(this.img, this.fallback);
    if (blocks) {
      // Laid over the picture in the frame's one grid cell, not positioned (A1283).
      const tools = doc.createElement('span');
      tools.className = 'pm-drawing-tools';
      const edit = toolButton(doc, `Edit ${type.name}`, 'pencil', 'edit');
      edit.dataset['event'] = 'editor.drawing.edit';
      edit.addEventListener('click', () => this.open());
      const remove = toolButton(doc, `Delete ${type.name}`, 'trash', 'delete');
      remove.dataset['event'] = 'editor.drawing.delete';
      remove.addEventListener('click', () => this.remove());
      tools.append(edit, remove);
      frame.append(tools);
      this.tools = tools;
    }
    this.dom.append(frame);
    views.set(this.dom, this);
    this.dom.addEventListener('click', (event) => {
      // The link around the picture is the source file, never followed from the note.
      event.preventDefault();
      if (event.button !== 0 || this.tools?.contains(event.target as globalThis.Node | null)) {
        return;
      }
      if (this.editable) this.select();
    });
    this.render(true);
  }

  /** Whether the block can be edited or deleted here. */
  private get editable(): boolean {
    return this.view.editable;
  }

  /** Opens this block in its plugin's editor (its Edit button, or Enter while it is selected). */
  open(): boolean {
    if (!this.editable) return false;
    void editPluginBlock(this.view, this.blocks, this.getPos);
    return true;
  }

  /** Selects the block, as a click selects a picture. */
  private select(): void {
    const pos = this.getPos();
    if (pos === undefined) return;
    const tr = this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos));
    this.view.dispatch(tr);
    this.view.focus();
  }

  /**
   * Takes the block out of the note (its Delete button), leaving the caret where it was, as
   * Backspace on the selected block does; ⌘Z brings it back. Its files stay in the notebook's
   * attachments, as a removed picture's do.
   */
  remove(): boolean {
    const pos = this.getPos();
    const node = pos === undefined ? null : this.view.state.doc.nodeAt(pos);
    if (!this.editable || pos === undefined || !node || !pluginBlockOf(node, this.blocks.types()))
      return false;
    const tr = this.view.state.tr.delete(pos, pos + node.nodeSize);
    tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(pos))));
    this.view.dispatch(tr.scrollIntoView());
    this.view.focus();
    return true;
  }

  update(node: PMNode): boolean {
    if (
      node.type !== this.node.type ||
      pluginBlockOf(node, this.blocks.types())?.type !== this.type
    )
      return false;
    const reload = node.attrs['src'] !== this.node.attrs['src'];
    this.node = node;
    this.render(reload);
    return true;
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
    // The note may have turned read-only since the block was drawn.
    if (this.tools) this.tools.hidden = !this.editable;
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
  }

  /** Shows the buttons and the label again for whether the note can be edited now. */
  refresh(): void {
    this.render(false);
  }

  /**
   * Clicks are the block's (they select it), not the editor's or the link's, which would open
   * the source file; so are the buttons' events.
   */
  stopEvent(event: Event): boolean {
    if (this.tools?.contains(event.target as globalThis.Node | null)) return true;
    return event.type === 'click' || (event.type === 'mousedown' && this.editable);
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.loading?.abort();
    if (this.shown !== null) this.images?.release?.(this.shown);
    this.shown = null;
  }

  private render(reload: boolean): void {
    const { alt, width } = this.node.attrs as { alt: string; width: number | null };
    const label = alt || this.type.name;
    this.img.alt = label;
    this.img.style.width = width === null ? '' : `${width}px`;
    this.fallback.textContent = label;
    if (this.editable) {
      this.dom.setAttribute('aria-label', `${label}: press Enter to edit`);
    } else {
      this.dom.removeAttribute('aria-label');
    }
    if (this.tools) this.tools.hidden = !this.editable;
    if (!reload) return;
    this.loading?.abort();
    if (this.shown !== null) this.images?.release?.(this.shown);
    this.shown = null;
    const src = this.node.attrs['src'] as string;
    const images = this.images;
    if (!images) {
      this.dom.dataset['state'] = 'missing';
      return;
    }
    const controller = new AbortController();
    this.loading = controller;
    this.dom.dataset['state'] = 'loading';
    this.img.removeAttribute('src');
    images.resolve(src, controller.signal).then(
      (url) => {
        if (controller.signal.aborted) {
          if (url) images.release?.(src);
          return;
        }
        if (!url) {
          this.dom.dataset['state'] = 'missing';
          return;
        }
        this.shown = src;
        this.img.onload = () => (this.dom.dataset['state'] = 'ready');
        this.img.onerror = () => (this.dom.dataset['state'] = 'missing');
        this.img.src = url;
      },
      () => {
        if (!controller.signal.aborted) this.dom.dataset['state'] = 'missing';
      },
    );
  }
}

export interface PluginBlockOptions {
  services: PluginBlockServices | undefined;
}

export interface PluginBlockStorage {
  services: PluginBlockServices | undefined;
}

/**
 * Holds the plugin block services for the slash menu and palette, and opens a selected block with
 * Enter, ahead of the lists' and paragraphs' Enter.
 */
export const PluginBlockExtension = Extension.create<PluginBlockOptions, PluginBlockStorage>({
  name: 'pluginBlock',
  priority: 1000,

  addOptions() {
    return { services: undefined };
  },

  addStorage() {
    return { services: this.options.services };
  },

  addProseMirrorPlugins() {
    const services = this.options.services;
    // A note turning read-only (or editable again) re-renders no node view, so the blocks
    // shown are told: a selected one keeps no Edit or Delete, and no "press Enter to edit".
    return [
      ...(services?.render ? [redrawPlugin(services)] : []),
      new Plugin({
        view(view) {
          let editable = view.editable;
          return {
            update(view) {
              if (view.editable === editable) return;
              editable = view.editable;
              for (const dom of view.dom.querySelectorAll('.pm-drawing')) views.get(dom)?.refresh();
            },
          };
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const services = this.options.services;
        const { selection } = editor.state;
        if (!services || !editor.isEditable || !(selection instanceof NodeSelection)) return false;
        if (!pluginBlockOf(selection.node, services.types())) return false;
        const dom = editor.view.nodeDOM(selection.from);
        const view = dom ? views.get(dom) : undefined;
        if (view) return view.open();
        const from = selection.from;
        void editPluginBlock(editor.view, services, () => from);
        return true;
      },
    };
  },
});

/**
 * Draws each block an agent made or changed (PEN-296 T5) once the note shows it: a block whose
 * picture is the placeholder, of a type on here, in an editable note. Its plugin draws it in a
 * hidden frame and the picture replaces the placeholder (not an edit Undo takes back); a source
 * that couldn't be drawn isn't tried again in this editor.
 */
function redrawPlugin(services: PluginBlockServices): Plugin {
  const tried = new Set<string>();
  return new Plugin({
    view(view) {
      let destroyed = false;
      let queued = false;
      const look = () => {
        queued = false;
        if (destroyed || !view.editable) return;
        const types = services.types();
        view.state.doc.descendants((node) => {
          if (node.type.name !== 'image' || !isBlockPlaceholder(String(node.attrs['src'] ?? '')))
            return;
          const found = pluginBlockOf(node, types);
          if (!found || tried.has(found.files.source)) return;
          const source = found.files.source;
          tried.add(source);
          void services.render!(found.type, source).then((picture) => {
            if (!picture || destroyed) return;
            const tr = view.state.tr;
            view.state.doc.descendants((each, pos) => {
              const block = pluginBlockOf(each, types);
              if (block?.files.source === source && isBlockPlaceholder(block.files.picture)) {
                tr.setNodeMarkup(pos, undefined, { ...each.attrs, src: picture });
              }
            });
            if (tr.docChanged) view.dispatch(tr.setMeta('addToHistory', false));
          });
        });
      };
      const later = () => {
        if (queued) return;
        queued = true;
        setTimeout(look, 0);
      };
      later();
      return {
        update: later,
        destroy: () => {
          destroyed = true;
        },
      };
    },
  });
}
