/**
 * Plugins' suggesters in a note (Plugin API 2, PEN-367): typing a plugin's trigger (`@`) at the
 * start of a line or after a space opens the editor's own suggestion list, filled with what the
 * plugin's service answers for the words typed after it. Picking an option replaces the trigger
 * and the words with the option's markdown, in one transaction. The plugin never sees the note:
 * only what was typed after its trigger.
 *
 * `name@example.com` never opens it (the trigger must follow a space or a line's start), and a
 * query that has gone a word past anything the plugin knows closes it, so typing goes on.
 */
import type {
  CodeBlockPicture,
  CodeBlockRenderers,
  CodeBlockTheme,
  EditorCodeBlock,
} from './code-preview';
import { Extension, type Editor, type Range } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { PluginKey, TextSelection } from '@tiptap/pm/state';
import { Suggestion, type SuggestionProps } from '@tiptap/suggestion';
import { isBindingTransaction } from '../collab/binding';
import { loadCodec, markdownToSlice, readyCodec } from '../clipboard/markdown';
import { createTriggerQueryFinder, inCode } from './editor-utils';
import { MENU_FLOATING_UI } from './slash-menu';
import { SuggestionListbox } from './suggestion-listbox';
import type { LinkServices } from './wikilink';

/** One option a plugin offers: its words, a detail, and the markdown it puts in the note. */
interface EditorSuggestion {
  readonly title: string;
  readonly detail?: string;
  readonly insert: string;
}

/** One plugin's suggester, as the app gives it to the editor. */
export interface EditorSuggester {
  /** Unique: `<plugin id>/<suggester id>`. */
  readonly key: string;
  /** The list's heading, `Dates`. */
  readonly title: string;
  readonly trigger: string;
  /** Options for what was typed after the trigger; rejects when the plugin fails. */
  suggest(query: string): Promise<readonly EditorSuggestion[]>;
}

/** What the editor needs from the app: the suggesters of the plugins on now. */
export interface PluginEditorServices {
  suggesters(): readonly EditorSuggester[];
  /** The code blocks the plugins on now draw (PEN-389); none without. */
  codeBlocks?(): readonly EditorCodeBlock[];
  /** Asks the plugin that draws `language` for its picture of `source` (PEN-389). */
  renderCodeBlock?(
    language: string,
    source: string,
    theme: CodeBlockTheme,
  ): Promise<CodeBlockPicture>;
  /** Called when plugins are turned on or off. */
  subscribe(listener: () => void): () => void;
}

/** The code blocks plugins draw, as the code block's view asks for them; none without. */
export function codeBlockRenderers(
  plugins: PluginEditorServices | undefined,
): CodeBlockRenderers | undefined {
  if (!plugins?.codeBlocks || !plugins.renderCodeBlock) return undefined;
  return {
    codeBlocks: () => plugins.codeBlocks?.() ?? [],
    render: (language, source, theme) =>
      plugins.renderCodeBlock?.(language, source, theme) ??
      Promise.resolve({ error: 'Its plugin is off' }),
    subscribe: (listener) => plugins.subscribe(listener),
  };
}

/** Every character a suggester may start on (the manifest's `SUGGEST_TRIGGERS`). */
const TRIGGERS = ['@', '!', ';', '~', ':'] as const;
const MAX_QUERY = 60;

interface Option {
  readonly suggester: EditorSuggester;
  readonly suggestion: EditorSuggestion;
}

let menus = 0;

class PluginSuggestMenu {
  private readonly listbox: SuggestionListbox<Option>;
  private unmount: (() => void) | null = null;
  private range: Range | null = null;
  private asked = 0;
  private hidden = false;

  constructor(
    private readonly editor: Editor,
    private readonly trigger: string,
    private readonly services: PluginEditorServices,
    private readonly links: LinkServices | undefined,
  ) {
    this.listbox = new SuggestionListbox(editor, {
      id: `pm-plugin-suggest-${(menus += 1)}`,
      className: 'pm-slash-menu pm-plugin-suggest',
      testId: 'plugin-suggest-menu',
      label: 'Suggestions',
      event: 'editor.plugin-suggest.pick',
      pick: (option) => this.pick(option),
    });
  }

  get isOpen(): boolean {
    return this.unmount !== null;
  }

  open(props: SuggestionProps<Option, Option>, mount: () => void): void {
    this.hidden = false;
    mount();
    this.update(props);
  }

  attach(props: SuggestionProps<Option, Option>): void {
    this.unmount ??= props.mount(this.listbox.element);
    this.listbox.attach();
  }

  update(props: SuggestionProps<Option, Option>): void {
    this.range = props.range;
    const query = props.query;
    const suggesters = this.services.suggesters().filter((s) => s.trigger === this.trigger);
    const asked = (this.asked += 1);
    void Promise.allSettled(suggesters.map((s) => s.suggest(query))).then((answers) => {
      if (asked !== this.asked || !this.range) return;
      const options: Option[] = [];
      answers.forEach((answer, i) => {
        if (answer.status !== 'fulfilled') return;
        for (const suggestion of answer.value)
          options.push({ suggester: suggesters[i]!, suggestion });
      });
      // Nothing for a query that has words in it: it was typing, not a suggestion. Close quietly.
      if (options.length === 0 && /\s/.test(query)) {
        this.hide();
        return;
      }
      if (!this.unmount) this.attach(props);
      this.render(options, suggesters);
    });
  }

  private hide(): void {
    this.hidden = true;
    this.unmount?.();
    this.unmount = null;
    this.listbox.detach();
  }

  close(): void {
    this.asked += 1;
    this.range = null;
    this.hide();
  }

  keydown(event: KeyboardEvent): boolean {
    if (!this.isOpen || this.hidden) return false;
    if (event.key === 'Escape') {
      this.close();
      return true;
    }
    return this.listbox.keydown(event);
  }

  private render(options: readonly Option[], suggesters: readonly EditorSuggester[]): void {
    this.listbox.heading.textContent = suggesters.map((s) => s.title).join(', ');
    this.listbox.show(options, {
      index: 0,
      empty: 'No suggestions',
      key: (_option, at) => String(at),
      fill: (element, option, doc) => {
        const label = doc.createElement('span');
        label.className = 'pm-slash-label';
        label.textContent = option.suggestion.title;
        element.append(label);
        if (option.suggestion.detail) {
          const hint = doc.createElement('span');
          hint.className = 'pm-slash-hint pm-link-detail';
          hint.textContent = option.suggestion.detail;
          element.append(hint);
        }
      },
    });
  }

  private pick(option: Option): void {
    const range = this.range;
    if (!range) return;
    insertMarkdown(this.editor, range, option.suggestion.insert, this.links);
    this.close();
  }
}

/**
 * Replaces `range` with inline markdown (a plugin's suggestion or answer): parsed by the codec
 * when it has loaded, its wikilinks pointed at the notes their titles name; plain text otherwise.
 */
function insertMarkdown(
  editor: Editor,
  range: Range,
  markdown: string,
  links: LinkServices | undefined,
): void {
  const { state } = editor.view;
  const codec = readyCodec();
  if (!codec) void loadCodec().catch(() => undefined);
  let content: Fragment = markdown ? Fragment.from(state.schema.text(markdown)) : Fragment.empty;
  if (codec && markdown) {
    const slice = markdownToSlice(markdown, state.schema, codec);
    const first = slice.content.firstChild;
    if (slice.content.childCount === 1 && first?.isTextblock) content = first.content;
  }
  content = resolveLinks(content, links);
  const tr = state.tr.replaceRange(range.from, range.to, new Slice(content, 0, 0));
  let after = range.from + content.size;
  // A space after it, so typing goes on as text.
  if (tr.doc.textBetween(after, Math.min(after + 1, tr.doc.content.size)) !== ' ') {
    tr.insertText(' ', after);
  }
  after += 1;
  tr.setSelection(TextSelection.create(tr.doc, Math.min(after, tr.doc.content.size)));
  editor.view.dispatch(tr.scrollIntoView());
  if (!editor.view.hasFocus()) editor.view.focus();
}

/** Wikilinks in parsed markdown, each pointed at the note its title names, when there is one. */
function resolveLinks(content: Fragment, links: LinkServices | undefined): Fragment {
  if (!links) return content;
  const nodes: import('@tiptap/pm/model').Node[] = [];
  content.forEach((node) => {
    if (node.type.name === 'wikilink' && !node.attrs['noteId']) {
      const id = links.resolve(String(node.attrs['target'] ?? ''));
      nodes.push(id ? node.type.create({ ...node.attrs, noteId: id }, null, node.marks) : node);
    } else {
      nodes.push(node);
    }
  });
  return Fragment.from(nodes);
}

const findPluginSuggestQuery = createTriggerQueryFinder({
  kind: 'char',
  allowSpaces: true,
  // After a space or an opening bracket, or at a line's start: never inside a word.
  allowedPrefixes: [' ', '(', '[', '\u00a0'],
  maxQuery: MAX_QUERY,
});

export interface PluginSuggestOptions {
  readonly services: PluginEditorServices | undefined;
  readonly links: LinkServices | undefined;
}

/** One TipTap Suggestion per trigger, each live only while a plugin that is on uses it. */
export const PluginSuggest = Extension.create<PluginSuggestOptions>({
  name: 'pluginSuggest',

  addOptions() {
    return { services: undefined, links: undefined };
  },

  addProseMirrorPlugins() {
    const services = this.options.services;
    if (!services) return [];
    const editor = this.editor;
    return TRIGGERS.map((trigger) => {
      let menu: PluginSuggestMenu | null = null;
      editor.on('destroy', () => menu?.close());
      return Suggestion<Option, Option>({
        pluginKey: new PluginKey(`penmossPluginSuggest${TRIGGERS.indexOf(trigger)}`),
        editor,
        floatingUi: MENU_FLOATING_UI,
        char: trigger,
        allowSpaces: true,
        // After a space or an opening bracket, or at a line's start: never inside a word.
        allowedPrefixes: [' ', '(', '[', '\u00a0'],
        findSuggestionMatch: findPluginSuggestQuery,
        decorationClass: 'pm-plugin-query',
        allow: ({ state }) =>
          !inCode(state) && services.suggesters().some((s) => s.trigger === trigger),
        shouldShow: ({ transaction }) =>
          menu?.isOpen === true || !isBindingTransaction(transaction),
        command: () => undefined,
        render: () => ({
          onStart: (props) => {
            menu ??= new PluginSuggestMenu(editor, trigger, services, this.options.links);
            menu.open(props, () => undefined);
          },
          onUpdate: (props) => menu?.update(props),
          onKeyDown: ({ event }) => menu?.keydown(event) ?? false,
          onExit: () => menu?.close(),
        }),
      });
    });
  },
});
