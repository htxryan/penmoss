/**
 * Wikilinks (T16). The model is core's `wikilink` atom (A9): the target
 * note's id, the target as written, and an optional heading and alias. The
 * id is what the link means, so a rename never breaks it: the view shows the
 * note's current title from `LinkServices`, and re-renders when titles change
 * (DOM only; rendering never writes to the document). A link whose note is
 * unknown or deleted shows as broken, and comes back when the note does.
 *
 * Typing `[[` opens note completion (`link-menu.ts`); typing a whole
 * `[[Title]]` makes a link to the note with that title. A click on a link,
 * or Enter on a selected one, opens its note; an unresolved link creates the
 * note first.
 */
import { formatWikiReference, parseWikiReference } from '@penmoss/core/wikilinks';
import { linkLabel, linkRefOf, type DocJson, type LinkRef } from '@penmoss/core/links';
import { parsePlainDate } from '@penmoss/core/periodic';
import { InputRule, Node, type Attributes } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { linkMenuPlugin } from './link-menu';

/** A note offered by `[[` completion. */
export interface NoteCandidate {
  readonly id: string;
  readonly title: string;
  /** Sequential key (e.g. PEN-342), when the note has one. */
  readonly key?: string;
  /** Shown after the title, such as the note's folder. */
  readonly detail?: string;
  /** The alias the query matched (PEN-365): the link shows it, `[[Title|Alias]]`. */
  readonly alias?: string;
}

/** A note resolved from a bare sequential key (e.g. `PEN-342`) in prose. */
export interface KeyMatch {
  readonly id: string;
  readonly title: string;
  /** True when more than one live note shares this key (offline conflict). */
  readonly conflict?: boolean;
}

/** What links need from the app: the note registry, offline included. */
export interface LinkServices {
  /** The note's current title (non-empty), or null when it is unknown or deleted. */
  title(noteId: string): string | null;
  /** Notes matching a query, best first (fuzzy, from the local registry). */
  search(query: string, limit: number): readonly NoteCandidate[];
  /** The note titled `title` (ignoring case), or null. */
  resolve(title: string): string | null;
  /** Resolves a bare sequential key (e.g. `PEN-342`) to a live note, or null. */
  resolveKey?(key: string): KeyMatch | null;
  /** Whether the notebook holds any keyed notes (fast-path skip when false). */
  hasKeys?(): boolean;
  /** Creates a note titled `title` and returns its id, or null when it cannot. */
  create(title: string): string | null;
  /**
   * Opens the journal's daily note for a calendar day (`2026-12-18`), making it from the
   * template when it doesn't exist (PEN-367): a link to a day no note has yet is followed there,
   * rather than to a new note of that title. False when the app can't.
   */
  openDay?(date: string, where: OpenWhere): boolean;
  /**
   * Opens a note, at a heading when given: here, in a new tab (a ⌘- or Ctrl-click, a middle
   * click) or in a new window (an ⌥- or Alt-click, T45).
   */
  open(noteId: string, heading: string | null, where?: OpenWhere): void;
  /** The note's headings, for `[[Title#` completion. */
  headings?(noteId: string): Promise<readonly string[]>;
  /** Called whenever a title may have changed. */
  subscribe(listener: () => void): () => void;
  /** The note this editor shows: an embed of it (or of a note embedding it) is a cycle (T13). */
  readonly noteId?: string | null;
  /** A note's body as ProseMirror JSON, for embeds (T13); null when this device lacks it. */
  body?(noteId: string): Promise<DocJson | null>;
  /** Follows a note's changes while an embed shows it (T13); returns the unsubscribe. */
  watch?(noteId: string, listener: () => void): () => void;
  /**
   * Bases matching a query, for `![[` (PEN-375): each with the target an embed names it by,
   * `Books.base`, or its path where two bases share a name.
   */
  searchBases?(query: string, limit: number): readonly BaseCandidate[];
}

/** A base `![[` offers (PEN-375). */
export interface BaseCandidate {
  readonly target: string;
  readonly title: string;
  readonly detail?: string;
}

/** Where a followed link opens its note (T45): here, in a new tab, or in a new window. */
export type OpenWhere = 'here' | 'tab' | 'window';

/**
 * Where a click opens a link: ⌥ (Alt) a new window, ⌘ or Ctrl a new tab, else here (T45). The
 * caller calls `preventDefault`, as a browser's own ⌥-click on a link downloads it.
 */
export function openWhere(event: {
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}): OpenWhere {
  if (event.altKey && !event.metaKey && !event.ctrlKey) return 'window';
  return event.metaKey || event.ctrlKey ? 'tab' : 'here';
}

/**
 * The page's base: `/` in the Mac app and on the phone, `/app/` on a relay (PEN-200), where Vite
 * builds the page with that base. Outside Vite (the editor's own tests) there is none.
 */
const BASE = ((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/').replace(
  /\/+$/,
  '',
);

/** The address a link's anchor points at (for a middle click or Copy link), under the base. */
export const notePath = (noteId: string) => `${BASE}/notes/${encodeURIComponent(noteId)}`;

const data = (name: string): Attributes[string] => ({
  parseHTML: (element: HTMLElement) => element.getAttribute(`data-${name}`) || null,
  renderHTML: (attrs: Record<string, unknown>) => {
    const value = attrs[name === 'note-id' ? 'noteId' : name];
    return typeof value === 'string' ? { [`data-${name}`]: value } : {};
  },
});

function wikilinkAttributes(): Attributes {
  return {
    noteId: data('note-id'),
    target: {
      ...data('target'),
      parseHTML: (element) =>
        element.getAttribute('data-target') ?? element.textContent?.trim() ?? '',
    },
    heading: data('heading'),
    alias: data('alias'),
  };
}

/** `[[target#heading|alias]]` as markdown (plain-text copy). */
export const referenceText = (ref: LinkRef, embed = false): string =>
  `${embed ? '!' : ''}[[${formatWikiReference(ref, false)}]]`;

/** The wikilink node; without services, links show what was written and do nothing on click. */
export function wikilinkExtension(services?: LinkServices) {
  return Node.create({
    name: 'wikilink',
    inline: true,
    group: 'inline',
    atom: true,
    addAttributes: wikilinkAttributes,
    // Clipboard HTML between notes keeps the id, so a pasted link still means the same note.
    // Ahead of the link mark's `a[href]` rule.
    parseHTML: () => [{ tag: 'a[data-wikilink]', priority: 60 }],
    renderHTML: ({ node, HTMLAttributes }) => {
      const ref = linkRefOf(node.attrs);
      return [
        'a',
        {
          ...HTMLAttributes,
          'data-wikilink': '',
          href: ref.noteId ? notePath(ref.noteId) : '#',
        },
        linkLabel(ref, ref.noteId ? (services?.title(ref.noteId) ?? null) : null),
      ];
    },
    renderText: ({ node }) => referenceText(linkRefOf(node.attrs)),
    addNodeView:
      () =>
      ({ node }) =>
        new WikilinkView(node, services),
    addInputRules() {
      return [
        new InputRule({
          // `[[Title]]` typed in full (not `![[…]]`, an embed).
          find: /(^|[^!])\[\[([^[\]\n]+)\]\]$/,
          handler: ({ state, range, match }) => {
            const ref = parseWikiReference(match[2]!);
            const target = ref.target.trim();
            if (!target) return;
            const node = state.schema.nodes['wikilink']!.create({
              noteId: services?.resolve(target) ?? null,
              target,
              heading: ref.heading?.trim() || null,
              alias: ref.alias?.trim() || null,
            });
            state.tr.replaceWith(range.from + match[1]!.length, range.to, node);
          },
        }),
      ];
    },
    addKeyboardShortcuts() {
      return {
        Enter: ({ editor }) => {
          const { selection } = editor.state;
          if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'wikilink') {
            return false;
          }
          return followLink(editor.view, selection.from, 'here', services);
        },
      };
    },
    addProseMirrorPlugins() {
      if (!services) return [];
      return [linkClickPlugin(services), linkMenuPlugin(this.editor, services)];
    },
  });
}

/**
 * Opens the link at `pos`. An unresolved link creates its note first and
 * points the link at it (a user action, so it may write).
 */
/** A calendar day as a link names it: `2026-12-18`. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function followLink(
  view: EditorView,
  pos: number,
  where: OpenWhere,
  services: LinkServices | undefined,
): boolean {
  const node = view.state.doc.nodeAt(pos);
  if (!services || node?.type.name !== 'wikilink') return false;
  const ref = linkRefOf(node.attrs);
  let noteId = ref.noteId;
  if (!noteId) {
    const resolved = services.resolve(ref.target);
    const day = ref.target.trim();
    if (!resolved && services.openDay && DAY.test(day) && parsePlainDate(day)) {
      if (services.openDay(day, where)) return true;
    }
    noteId = resolved ?? services.create(ref.target.trim());
    if (!noteId) return false;
    if (view.editable) {
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, noteId }));
    }
  }
  services.open(noteId, ref.heading, where);
  return true;
}

function linkClickPlugin(services: LinkServices): Plugin {
  return new Plugin({
    key: new PluginKey('penmossWikilinkClick'),
    props: {
      handleClickOn(view, _pos, node, nodePos, event, direct) {
        if (!direct || node.type.name !== 'wikilink' || event.button !== 0) return false;
        event.preventDefault();
        return followLink(view, nodePos, openWhere(event), services);
      },
      handleDOMEvents: {
        // The link opens on the press's release (handleClickOn); the anchor's own click must
        // do nothing after it: an ⌥-click would download it, a ⌘-click open a second tab (T45).
        click(_view, event) {
          const anchor = (event.target as Element | null)?.closest?.('a.pm-wikilink');
          if (anchor && event.button === 0) event.preventDefault();
          return false;
        },
        // A middle click would open the anchor's href as a page; open the note instead.
        auxclick(view, event) {
          const anchor = (event.target as Element | null)?.closest?.('a.pm-wikilink');
          if (!anchor || event.button !== 1) return false;
          const pos = view.posAtDOM(anchor, 0);
          event.preventDefault();
          return followLink(view, pos, 'tab', services);
        },
      },
    },
  });
}

/** What a link shows: its note, whether there is one, its label and its tooltip. */
export interface ShownLink {
  readonly noteId: string | null;
  readonly state: 'resolved' | 'unresolved' | 'broken';
  readonly label: string;
  readonly tip: string;
}

export function shownLink(
  ref: LinkRef,
  services: Pick<LinkServices, 'title' | 'resolve'> | undefined,
): ShownLink {
  // A link written outside Penmoss names its note only by title until it is followed: the note
  // it names, when there is one, so its tooltip and hover preview are right (PEN-369).
  const noteId = ref.noteId ?? services?.resolve(ref.target.trim()) ?? null;
  const title = noteId ? (services?.title(noteId) ?? null) : null;
  const state = !noteId ? 'unresolved' : title === null ? 'broken' : 'resolved';
  const tip =
    state === 'broken'
      ? `“${ref.target}” was deleted or is not on this device yet`
      : state === 'unresolved'
        ? `No note called “${ref.target}” yet`
        : ref.alias || ref.heading
          ? `${title}${ref.heading ? ` › ${ref.heading}` : ''}`
          : '';
  // Its label stays as written until then.
  return { noteId, state, label: linkLabel(ref, ref.noteId ? title : null), tip };
}

/** One link: its current label, and whether its note exists. */
class WikilinkView implements NodeView {
  readonly dom: HTMLAnchorElement;
  private readonly off: (() => void) | undefined;

  constructor(
    private node: PMNode,
    private readonly services: LinkServices | undefined,
  ) {
    this.dom = document.createElement('a');
    this.dom.className = 'pm-wikilink';
    this.dom.contentEditable = 'false';
    this.dom.draggable = false;
    this.dom.dataset['testid'] = 'wikilink';
    this.dom.dataset['event'] = 'editor.wikilink.open';
    this.render();
    this.off = services?.subscribe(() => this.render());
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.render();
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.off?.();
  }

  private render(): void {
    const ref = linkRefOf(this.node.attrs);
    const { noteId, state, label, tip } = shownLink(ref, this.services);
    if (this.dom.textContent !== label) this.dom.textContent = label;
    this.dom.dataset['state'] = state;
    if (noteId) {
      this.dom.dataset['noteId'] = noteId;
      this.dom.href = notePath(noteId);
    } else {
      delete this.dom.dataset['noteId'];
      this.dom.removeAttribute('href');
    }
    // The section the app's hover preview shows (PEN-369).
    if (noteId && ref.heading) this.dom.dataset['heading'] = ref.heading;
    else delete this.dom.dataset['heading'];
    this.dom.title = state === 'unresolved' ? `${tip}: click to create it` : tip;
  }
}
