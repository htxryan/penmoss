/**
 * A note's blocks where they are only read: an embed, a link's preview, a version in History
 * (A2031). The schema's own HTML holds the words and nothing of how the editor's views draw them,
 * so a callout was an unmarked paragraph and a formula its LaTeX. This dresses that HTML with the
 * views' own classes, so the note's stylesheet draws it as the note itself: callouts, code with
 * its colours and language, tables, formulas, `#tags`, keys and links. `live` adds what works in
 * place: a toggle opens, code copies, and a plugin's diagram or a base draws.
 */
import { keyMentionRanges } from '@penmoss/core/keys';
import { linkLabel, linkRefOf } from '@penmoss/core/links';
import type { PlainDate } from '@penmoss/core/periodic';
import { inlineTagRanges } from '@penmoss/core/tags';
import { dueIn } from '@penmoss/core/task-due';
import { findCheckboxSymbol } from '@penmoss/core/tasks';
import { copyText, type NativeClipboardWriter } from '../clipboard/copy';
import { BaseEmbedPanel, isBaseEmbedTarget, type BaseEmbedServices } from './base-embed';
import { calloutLabel, calloutStyle, memoryFoldState, type FoldState } from './callout';
import { codeLanguageLabel, copyCodeButton, isBaseBlock } from './code-block';
import { deviceToday } from './due-date';
import { codeBlockFor, CodePreview, type CodeBlockRenderers } from './code-preview';
import { codeHighlighter, resolveLanguage, type CodeToken } from './highlight';
import type { ImageServices } from './image';
import { showFormula } from './math';
import { notePath, shownLink, type LinkServices } from './wikilink';

/** What works in place, for as long as the blocks are shown. */
export interface LiveBlocks {
  /** Plugins that draw a code block, such as Mermaid's diagrams (PEN-389). */
  readonly codeBlocks?: CodeBlockRenderers | undefined;
  /** Bases, for `![[Name.base]]` and ```` ```base ```` blocks (PEN-375). */
  readonly bases?: BaseEmbedServices | undefined;
  readonly images?: ImageServices | undefined;
  readonly nativeClipboard?: NativeClipboardWriter | undefined;
  /** Which toggles were opened or closed here; each starts as its note has it. */
  readonly folds?: FoldState | undefined;
  /** Given each thing to stop once the blocks go. */
  readonly onCleanup: (cleanup: () => void) => void;
}

export interface ReadOnlyOptions {
  /** The note registry: whether a link's note exists, and its title now. */
  readonly links?: Pick<LinkServices, 'title' | 'resolve' | 'resolveKey' | 'hasKeys'> | undefined;
  /** Today, which a task's due date is late or not by (PEN-434); this device's without. */
  readonly today?: (() => PlainDate) | undefined;
  readonly live?: LiveBlocks | undefined;
  /** Another note's embed shows as a link to it, where it isn't drawn (a preview, a version). */
  readonly embedsAsLinks?: boolean;
}

/** On every block dressed here: the stylesheet gives it no pointer, hover or room for a field. */
const READ_ONLY = 'pm-read-only';

export function dressReadOnly(container: HTMLElement, options: ReadOnlyOptions = {}): void {
  for (const link of container.querySelectorAll<HTMLAnchorElement>('a[data-wikilink]')) {
    dressLink(link, options.links);
  }
  for (const line of container.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, h6, th, td')) {
    markWords(line, options);
  }
  for (const formula of container.querySelectorAll<HTMLElement>('[data-type$="-math"]')) {
    dressFormula(formula);
  }
  for (const table of container.querySelectorAll('table')) dressTable(table);
  for (const pre of container.querySelectorAll<HTMLPreElement>('pre:not([class])')) {
    dressCode(pre, options.live);
  }
  dressCallouts(container, options.live);
  if (options.embedsAsLinks) {
    for (const box of container.querySelectorAll<HTMLElement>('div[data-embed]'))
      linkEmbed(box, options.links);
    return;
  }
  const { live } = options;
  if (!live?.bases) return;
  for (const box of container.querySelectorAll<HTMLElement>('div[data-embed]')) {
    if (!isBaseEmbedTarget(box.dataset['target'])) continue;
    const ask = { target: box.dataset['target']!, view: box.dataset['heading'] ?? null };
    const panel = new BaseEmbedPanel(box.ownerDocument, live.bases, ask, live.images);
    live.onCleanup(() => panel.destroy());
    panel.element.classList.add('pm-embed', 'pm-embed-nested');
    box.replaceWith(panel.element);
  }
}

function make<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  element.className = className;
  return element;
}

/** What an embed's head starts with. */
export function embedMark(doc: Document, base = false): HTMLElement {
  const mark = make(doc, 'span', 'pm-embed-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = base ? '▦' : '⧉';
  return mark;
}

/** An embed as its head alone: the mark and a link to the note. */
function linkEmbed(box: HTMLElement, links: ReadOnlyOptions['links']): void {
  const doc = box.ownerDocument;
  const base = isBaseEmbedTarget(box.dataset['target']);
  const link = make(doc, 'a', '');
  for (const name of ['noteId', 'target', 'heading']) {
    const value = box.dataset[name];
    if (value) link.dataset[name] = value;
  }
  link.textContent = linkLabel(refOf(box), null);
  dressLink(link, base ? undefined : links);
  if (link.dataset['state']) box.dataset['state'] = link.dataset['state'];
  link.className = 'pm-embed-title';
  link.dataset['event'] = 'editor.embed.open';
  const head = make(doc, 'div', 'pm-embed-head');
  head.append(embedMark(doc, base), link);
  box.classList.add('pm-embed', READ_ONLY);
  box.replaceChildren(head);
}

const refOf = (element: HTMLElement) =>
  linkRefOf({
    noteId: element.dataset['noteId'] ?? null,
    target: element.dataset['target'] ?? '',
    heading: element.dataset['heading'] ?? null,
    alias: element.dataset['alias'] ?? null,
  });

function dressLink(link: HTMLAnchorElement, links: ReadOnlyOptions['links']): void {
  link.classList.add('pm-wikilink');
  if (!links) return;
  const shown = shownLink(refOf(link), links);
  link.textContent = shown.label;
  link.dataset['state'] = shown.state;
  if (shown.tip) link.title = shown.tip;
  if (shown.noteId) {
    link.dataset['noteId'] = shown.noteId;
    link.href = notePath(shown.noteId);
  } else {
    link.removeAttribute('href');
  }
}

/** Marks of plain words; anything else in a line (code, a link to a note, a formula) is one thing. */
const WORD_MARKS = new Set(['STRONG', 'B', 'EM', 'I', 'S', 'DEL', 'MARK', 'A']);
const wordsInside = (element: Element) =>
  WORD_MARKS.has(element.tagName) &&
  !element.matches('[data-wikilink], [data-attachment], [data-key]');

interface Marked {
  readonly index: number;
  readonly length: number;
  readonly dress: (span: HTMLElement) => void;
}

/** Whether a line is a task's, by its item's box or its own ☐, and that task is done. */
function taskOf(line: HTMLElement): { readonly checked: boolean } | null {
  const item = line.matches('li[data-checked] > div > :first-child') ? line.closest('li') : null;
  if (item) return { checked: item.dataset['checked'] === 'true' };
  return line.matches('th, td') ? null : findCheckboxSymbol(line.textContent ?? '');
}

/** `#tags`, note keys and a task's due date in a line, as the editor's own decorations mark them. */
function markWords(line: HTMLElement, { links, today }: ReadOnlyOptions): void {
  const texts: { node: Text; at: number }[] = [];
  let words = '';
  /** The same, with links blanked: a key in one is the link's own. */
  let unlinked = '';
  const read = (parent: Node, linked: boolean) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) {
        const text = (child as Text).data;
        texts.push({ node: child as Text, at: words.length });
        words += text;
        unlinked += linked ? ' '.repeat(text.length) : text;
      } else if (child.nodeType === 1 && wordsInside(child as Element)) {
        read(child, linked || (child as Element).tagName === 'A');
      } else {
        words += ' ';
        unlinked += ' ';
      }
    }
  };
  read(line, false);
  const marks: Marked[] = [];
  if (words.includes('#')) {
    for (const { index, length, tag } of inlineTagRanges(words)) {
      const dress = (span: HTMLElement) => {
        span.className = 'pm-tag';
        span.dataset['tag'] = tag;
      };
      marks.push({ index, length, dress });
    }
  }
  const due = words.includes('📅') ? dueIn(words) : null;
  const task = due && taskOf(line);
  if (task) {
    const now = (today ?? deviceToday)().toString();
    const dress = (span: HTMLElement) => {
      span.className = `pm-due ${READ_ONLY}`;
      if (!task.checked && due.date <= now) {
        span.dataset['due'] = due.date === now ? 'today' : 'late';
      }
    };
    marks.push({ index: due.from, length: due.to - due.from, dress });
  }
  if (links?.resolveKey && links.hasKeys?.() !== false) {
    for (const { index, length, key } of keyMentionRanges(unlinked)) {
      const match = links.resolveKey(key);
      if (!match) continue;
      const dress = (span: HTMLElement) => {
        span.className = `pm-key-link${match.conflict ? ' pm-key-link-conflict' : ''}`;
        span.dataset['key'] = key;
        span.dataset['noteId'] = match.id;
        span.dataset['event'] = 'editor.keylink.open';
        span.title = `${key}: ${match.title}`;
      };
      marks.push({ index, length, dress });
    }
  }
  if (marks.length === 0) return;
  for (const { node, at } of texts) {
    const inside = marks
      .map(({ index, length, dress }) => ({
        from: Math.max(0, index - at),
        to: Math.min(node.data.length, index + length - at),
        dress,
      }))
      .filter(({ from, to }) => to > from)
      .sort((a, b) => b.from - a.from);
    // From the last, so the offsets before it stand.
    for (const { from, to, dress } of inside) {
      const range = line.ownerDocument.createRange();
      range.setStart(node, from);
      range.setEnd(node, to);
      const span = line.ownerDocument.createElement('span');
      dress(span);
      range.surroundContents(span);
    }
  }
}

function dressFormula(formula: HTMLElement): void {
  const block = formula.dataset['type'] === 'block-math';
  const latex = formula.dataset['latex'] ?? '';
  const output = make(formula.ownerDocument, block ? 'div' : 'span', 'pm-math-output');
  formula.classList.add('pm-math', block ? 'pm-math-block' : 'pm-math-inline', READ_ONLY);
  formula.replaceChildren(output);
  void showFormula(output, latex, block);
}

function dressTable(table: HTMLTableElement): void {
  const doc = table.ownerDocument;
  const frame = make(doc, 'div', `pm-table ${READ_ONLY}`);
  const scroll = make(doc, 'div', 'pm-table-scroll');
  if (table.dir) frame.dir = table.dir;
  frame.classList.toggle('pm-bidi', table.classList.contains('pm-bidi'));
  table.replaceWith(frame);
  scroll.append(table);
  frame.append(scroll);
}

function dressCode(pre: HTMLPreElement, live: LiveBlocks | undefined): void {
  const doc = pre.ownerDocument;
  const code = pre.querySelector('code') ?? pre;
  const source = code.textContent ?? '';
  const language = pre.dataset['language'] ?? /language-(\S+)/.exec(code.className)?.[1] ?? null;
  const frame = make(doc, 'div', `pm-code-block ${READ_ONLY}`);
  frame.dataset['language'] = language ?? '';
  const toolbar = make(doc, 'div', 'pm-code-toolbar');
  const name = make(doc, 'span', 'pm-code-language');
  name.textContent = codeLanguageLabel(language, live?.codeBlocks);
  toolbar.append(name);
  pre.replaceWith(frame);
  frame.append(toolbar, pre);
  if (live) {
    const actions = make(doc, 'div', 'pm-code-actions');
    actions.append(copyCodeButton(doc, () => copyText(doc, source, live.nativeClipboard)));
    toolbar.append(actions);
    const drawn = codeBlockFor(live.codeBlocks, language);
    if (drawn && live.codeBlocks && source.trim()) {
      const picture = new CodePreview(frame, drawn, live.codeBlocks, source, null);
      frame.append(picture.element);
      live.onCleanup(() => picture.destroy());
    }
    if (live.bases && isBaseBlock(language) && source.trim()) {
      const panel = new BaseEmbedPanel(doc, live.bases, { yaml: source, view: null }, live.images);
      frame.dataset['mode'] = 'preview';
      frame.append(panel.element);
      live.onCleanup(() => panel.destroy());
    }
  }
  const known = resolveLanguage(language);
  code.classList.add('hljs');
  if (!known) return;
  const colour = () => {
    const tokens = codeHighlighter.tokens(known.id, source);
    if (tokens) code.replaceChildren(...colourCode(doc, source, tokens));
  };
  if (codeHighlighter.isLoaded(known.id)) colour();
  // Without its grammar (offline, before it was kept) the code is plain.
  else codeHighlighter.load(known.id).then(colour, () => undefined);
}

/** A block's code as text and coloured spans. */
function colourCode(doc: Document, source: string, tokens: readonly CodeToken[]): Node[] {
  const out: Node[] = [];
  let at = 0;
  const plain = (to: number) => {
    if (to > at) out.push(doc.createTextNode(source.slice(at, to)));
  };
  for (const token of tokens) {
    plain(token.from);
    const span = make(doc, 'span', token.className);
    span.textContent = source.slice(token.from, token.to);
    out.push(span);
    at = token.to;
  }
  plain(source.length);
  return out;
}

function dressCallouts(container: HTMLElement, live: LiveBlocks | undefined): void {
  const doc = container.ownerDocument;
  const folds = live?.folds ?? memoryFoldState();
  const seen = new Map<string, number>();
  for (const box of container.querySelectorAll<HTMLElement>('div[data-callout]')) {
    const type = box.dataset['callout'] || 'note';
    const title = box.dataset['calloutTitle'] ?? '';
    const fold = box.dataset['calloutFold'];
    const body = make(doc, 'div', 'pm-callout-body');
    body.append(...box.childNodes);
    const header = make(doc, 'div', 'pm-callout-header');
    const icon = make(doc, 'span', 'pm-callout-icon');
    icon.setAttribute('aria-hidden', 'true');
    const kind = make(doc, 'span', 'pm-callout-type');
    kind.textContent = calloutLabel(type);
    header.append(icon, kind);
    if (title) {
      const words = make(doc, 'span', 'pm-callout-title');
      words.textContent = title;
      header.append(words);
    }
    box.classList.add('pm-callout', READ_ONLY);
    box.dataset['calloutType'] = calloutStyle(type);
    box.dataset['open'] = 'true';
    box.append(header, body);
    if (fold === undefined || !live) continue;
    const named = `${type}|${title}`;
    const key = `${named}|${seen.get(named) ?? 0}`;
    seen.set(named, (seen.get(named) ?? 0) + 1);
    const button = make(doc, 'button', 'pm-callout-fold');
    button.type = 'button';
    button.dataset['event'] = 'editor.callout.fold';
    const show = (open: boolean) => {
      box.dataset['open'] = String(open);
      button.setAttribute('aria-expanded', String(open));
      button.setAttribute('aria-label', open ? 'Collapse Toggle' : 'Expand Toggle');
    };
    show(folds.isOpen(key) ?? fold !== '-');
    button.addEventListener('click', () => {
      const open = box.dataset['open'] !== 'true';
      folds.setOpen(key, open);
      show(open);
    });
    header.prepend(button);
  }
}
