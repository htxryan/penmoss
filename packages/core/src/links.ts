/**
 * Wikilinks and embeds as data (T16, T13): what a note links to, with the
 * text around each link, for the Backlinks panel, the graph and embeds.
 * DOM-free and Yjs-free: it reads ProseMirror JSON, from `PMNode.toJSON()` or
 * from the replica's delta (`@penmoss/model`'s `yjs14.ts`).
 *
 * A link's context keeps each wikilink in it as a reference, not as text, so
 * the Backlinks panel shows every link with its target's current title, even
 * after a rename (`contextText`).
 */

import { docInlineText, isInlineContainer, walkDoc, type DocJson } from './doc-json';
import { findHeading } from './line-symbols';
import { stringOrNull } from './guards';
import { keyMentionRanges } from './keys';

export type { DocJson };

/** A wikilink or embed as stored: `noteId` is null while the link is unresolved. */
export interface LinkRef {
  readonly noteId: string | null;
  /** The target as written (the title when it was linked); shown when the note is unknown. */
  readonly target: string;
  readonly heading: string | null;
  readonly alias: string | null;
}

/** Text, or a link shown by its target's current title. */
export type ContextPart = string | LinkRef;

export interface NoteLink extends LinkRef {
  /** `![[…]]`: the note (or section) is embedded, not linked. */
  readonly embed: boolean;
  /** The text of the block holding the link, trimmed around it. */
  readonly context: readonly ContextPart[];
}

/** A bare note key mention (e.g. `PEN-342`) in plain prose, resolved live against the notebook's keys. */
export interface KeyRef {
  readonly key: string;
  readonly context: readonly ContextPart[];
}

/** Characters of context kept on each side of a link in a long block. */
export const CONTEXT_RADIUS = 100;

/**
 * Links kept in a context on each side of its own (T37 review): links cost
 * no characters, so without a limit a paragraph of thousands of adjacent
 * links would store every one of them in every link's context, and the
 * index and the Backlinks panel would grow with its square.
 */
export const CONTEXT_LINKS = 10;

export function linkRefOf(attrs: Readonly<Record<string, unknown>> | undefined): LinkRef {
  return {
    noteId: stringOrNull(attrs?.['noteId']) || null,
    target: stringOrNull(attrs?.['target']) ?? '',
    heading: stringOrNull(attrs?.['heading']),
    alias: stringOrNull(attrs?.['alias']),
  };
}

/** Every wikilink and embed in a document, in document order. */
export function extractLinks(doc: DocJson): NoteLink[] {
  const links: NoteLink[] = [];
  walkDoc(doc, (node) => {
    if (node.type === 'embed') {
      const ref = linkRefOf(node.attrs);
      links.push({ ...ref, embed: true, context: [ref] });
      return false;
    }
    if (isInlineContainer(node)) {
      textblockLinks(node.content ?? [], links);
      return false;
    }
    return undefined;
  });
  return links;
}

/**
 * Every bare note key mention (e.g. `PEN-342`) in prose textblocks, skipping code blocks,
 * raw Markdown, inline code marks, link marks, and atom nodes. Resolved dynamically at query time.
 */
export function extractKeyRefs(doc: DocJson): KeyRef[] {
  const refs: KeyRef[] = [];
  walkDoc(doc, (node) => {
    if (node.type === 'codeBlock' || node.type === 'rawMarkdown' || node.type === 'embed') {
      return false;
    }
    if (isInlineContainer(node)) {
      textblockKeyRefs(node.content ?? [], refs);
      return false;
    }
    return undefined;
  });
  return refs;
}

function hasSkippedKeyMark(marks: DocJson['marks']): boolean {
  if (!marks) return false;
  return marks.some((mark) => mark.type === 'code' || mark.type === 'link');
}

function textblockKeyRefs(children: readonly DocJson[], out: KeyRef[]): void {
  const parts: ContextPart[] = [];
  const hits: Array<{ readonly key: string; readonly partIndex: number }> = [];
  for (const child of children) {
    if (child.type === 'wikilink') {
      parts.push(linkRefOf(child.attrs));
    } else if (typeof child.text === 'string') {
      if (hasSkippedKeyMark(child.marks)) {
        const last = parts.at(-1);
        if (typeof last === 'string') parts[parts.length - 1] = last + child.text;
        else parts.push(child.text);
        continue;
      }
      const mentions = keyMentionRanges(child.text);
      if (mentions.length === 0) {
        const last = parts.at(-1);
        if (typeof last === 'string') parts[parts.length - 1] = last + child.text;
        else parts.push(child.text);
        continue;
      }
      let cursor = 0;
      for (const m of mentions) {
        if (m.index > cursor) {
          const before = child.text.slice(cursor, m.index);
          const last = parts.at(-1);
          if (typeof last === 'string') parts[parts.length - 1] = last + before;
          else parts.push(before);
        }
        hits.push({ key: m.key, partIndex: parts.length });
        parts.push(m.key);
        cursor = m.index + m.length;
      }
      if (cursor < child.text.length) {
        parts.push(child.text.slice(cursor));
      }
    } else if (child.type === 'hardBreak') {
      const last = parts.at(-1);
      if (typeof last === 'string') parts[parts.length - 1] = `${last} `;
      else parts.push(' ');
    }
  }
  for (const hit of hits) {
    out.push({ key: hit.key, context: trimContext(parts, hit.partIndex) });
  }
}

/** The first picture in a note's body, as its `src` (Cards' "The Note's First Picture", PEN-270). */
export function firstPicture(doc: DocJson): string | undefined {
  if (doc.type === 'image') {
    const src = (doc.attrs as { src?: unknown } | undefined)?.src;
    if (typeof src === 'string' && src !== '') return src;
  }
  for (const child of doc.content ?? []) {
    const found = firstPicture(child);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Links in one textblock, each with the block's text as context. */
function textblockLinks(children: readonly DocJson[], out: NoteLink[]): void {
  const parts: ContextPart[] = [];
  const at: number[] = [];
  for (const child of children) {
    if (child.type === 'wikilink') {
      at.push(parts.length);
      parts.push(linkRefOf(child.attrs));
    } else if (typeof child.text === 'string') {
      const last = parts.at(-1);
      if (typeof last === 'string') parts[parts.length - 1] = last + child.text;
      else parts.push(child.text);
    } else if (child.type === 'hardBreak') {
      const last = parts.at(-1);
      if (typeof last === 'string') parts[parts.length - 1] = `${last} `;
      else parts.push(' ');
    }
  }
  for (const index of at) {
    const ref = parts[index] as LinkRef;
    out.push({ ...ref, embed: false, context: trimContext(parts, index) });
  }
}

/**
 * The parts around `index`, with the text runs at either end cut to
 * CONTEXT_RADIUS and at most CONTEXT_LINKS links on each side.
 */
function trimContext(parts: readonly ContextPart[], index: number): ContextPart[] {
  const before: ContextPart[] = [];
  let budget = CONTEXT_RADIUS;
  let links = 0;
  for (let i = index - 1; i >= 0 && budget > 0; i--) {
    const part = parts[i]!;
    if (typeof part !== 'string') {
      if (links === CONTEXT_LINKS) {
        before.push('…');
        break;
      }
      links++;
      before.push(part);
      continue;
    }
    if (part.length <= budget) {
      before.push(part);
      budget -= part.length;
    } else {
      before.push(`…${cutWord(part.slice(part.length - budget), 'start')}`);
      budget = 0;
    }
  }
  const out: ContextPart[] = before.reverse();
  out.push(parts[index]!);
  budget = CONTEXT_RADIUS;
  links = 0;
  for (let i = index + 1; i < parts.length && budget > 0; i++) {
    const part = parts[i]!;
    if (typeof part !== 'string') {
      if (links === CONTEXT_LINKS) {
        out.push('…');
        break;
      }
      links++;
      out.push(part);
      continue;
    }
    if (part.length <= budget) {
      out.push(part);
      budget -= part.length;
    } else {
      out.push(`${cutWord(part.slice(0, budget), 'end')}…`);
      budget = 0;
    }
  }
  return out;
}

/** Drops a partial word at the cut end of a trimmed run. */
function cutWord(text: string, side: 'start' | 'end'): string {
  if (side === 'start') {
    const space = text.search(/\s/);
    return space > 0 && space < 20 ? text.slice(space + 1) : text;
  }
  const space = text.search(/\s\S*$/);
  return space > text.length - 20 && space > 0 ? text.slice(0, space) : text;
}

/** The most titles kept of a note's links with no note, and the longest one kept (A2007). */
export const MAX_TITLE_LINKS = 200;
export const MAX_TITLE_LINK_CHARS = 300;

/** A title as links with no note match it: whatever its case, without the space around it (A303). */
export const titleKey = (title: string): string => title.trim().toLowerCase();

/** The titles of the links that hold no note, as written, each once whatever its case, in order. */
export function titleLinks(links: Iterable<Pick<LinkRef, 'noteId' | 'target'>>): string[] {
  const titles = new Map<string, string>();
  for (const link of links) {
    if (titles.size >= MAX_TITLE_LINKS) break;
    const title = link.noteId ? '' : link.target.trim();
    if (!title || title.length > MAX_TITLE_LINK_CHARS || titles.has(titleKey(title))) continue;
    titles.set(titleKey(title), title);
  }
  return [...titles.values()];
}

/**
 * Whether a link is to the note `id`: it holds the note, or it was written before a note had its
 * title and `id` is the note that title names now, the most recently edited with it, as the editor
 * opens it (A303).
 */
export function linksTo(
  id: string,
  notes: readonly { readonly id: string; readonly title: string; readonly updatedAt: number }[],
): (link: Pick<LinkRef, 'noteId' | 'target'>) => boolean {
  const self = notes.find((note) => note.id === id);
  const key = self ? titleKey(self.title) : '';
  // Asked only of a link that names the title, once: most notes have none.
  let named: boolean | null = null;
  const isNamed = () =>
    (named ??= !notes.some(
      (note) => note.id !== id && note.updatedAt > self!.updatedAt && titleKey(note.title) === key,
    ));
  return (link) =>
    link.noteId ? link.noteId === id : key !== '' && titleKey(link.target) === key && isNamed();
}

/** How a link reads: its alias, else the target's title (or the written target) and heading. */
export function linkLabel(ref: LinkRef, title: string | null): string {
  if (ref.alias) return ref.alias;
  const name = title ?? ref.target;
  return ref.heading ? `${name} › ${ref.heading}` : name;
}

/**
 * `text` (`noteText`) with the words its links show blanked, every other character where it was:
 * for finding what a note says outside its links (an unlinked mention).
 */
export function outsideLinks(text: string, links: readonly NoteLink[]): string {
  let out = text;
  let from = 0;
  for (const link of links) {
    if (link.embed) continue;
    const label = linkLabel(link, null);
    const at = label ? out.indexOf(label, from) : -1;
    if (at === -1) continue;
    from = at + label.length;
    out = out.slice(0, at) + '\uFFFC'.repeat(label.length) + out.slice(from);
  }
  return out;
}

/** A context as plain text, each link shown with `title` (its current title, or null when unknown). */
export function contextText(
  context: readonly ContextPart[],
  title: (noteId: string) => string | null,
): string {
  return context
    .map((part) =>
      typeof part === 'string' ? part : linkLabel(part, part.noteId ? title(part.noteId) : null),
    )
    .join('');
}

/** The headings of a document, in order (`[[Title#Heading]]` completion). */
export function headingsOf(doc: DocJson): { level: number; text: string }[] {
  const out: { level: number; text: string }[] = [];
  for (const node of doc.content ?? []) {
    if (node.type !== 'heading') continue;
    const level = Number(node.attrs?.['level'] ?? 1);
    out.push({ level, text: inlineText(node) });
  }
  return out;
}

function inlineText(node: DocJson): string {
  return docInlineText(node, { wikilink: (child) => linkLabel(linkRefOf(child.attrs), null) });
}

/**
 * The top-level blocks of `doc` that `heading` names (with or without its leading symbols): the heading and what
 * follows it up to the next heading of the same or a higher level. The whole
 * body when `heading` is null; null when no heading matches.
 */
export function sectionOf(doc: DocJson, heading: string | null): DocJson[] | null {
  const blocks = doc.content ?? [];
  if (heading === null || heading.trim() === '') return [...blocks];
  // With or without its leading symbols (T44, A748): `## ? Open questions` is "Open questions".
  const headings = blocks.flatMap((block, index) =>
    block.type === 'heading' ? [{ index, text: inlineText(block) }] : [],
  );
  const found = findHeading(
    headings.map((entry) => entry.text),
    heading,
  );
  if (found === -1) return null;
  const start = headings[found]!.index;
  const level = Number(blocks[start]!.attrs?.['level'] ?? 1);
  let end = start + 1;
  while (end < blocks.length) {
    const block = blocks[end]!;
    if (block.type === 'heading' && Number(block.attrs?.['level'] ?? 1) <= level) break;
    end++;
  }
  return blocks.slice(start, end);
}

/** A picture or file a note shows from its notebook (`attachments/<hash>.<ext>`). */
export interface NoteAttachment {
  readonly path: string;
  /** Its file name or the picture's alt text; empty when it has none. */
  readonly name: string;
}

/**
 * The notebook's pictures and files a note shows, each once, in order: the graph's Attachments
 * nodes (PEN-379). Pictures and files from the web are left out.
 */
export function extractAttachments(doc: DocJson): NoteAttachment[] {
  const out = new Map<string, NoteAttachment>();
  walkDoc(doc, (node) => {
    const attrs = (node.attrs ?? {}) as {
      src?: unknown;
      href?: unknown;
      name?: unknown;
      alt?: unknown;
    };
    const path = node.type === 'image' ? attrs.src : node.type === 'attachment' ? attrs.href : null;
    if (typeof path === 'string' && /^attachments\//.test(path) && !out.has(path)) {
      const name =
        typeof attrs.name === 'string'
          ? attrs.name
          : typeof attrs.alt === 'string'
            ? attrs.alt
            : '';
      out.set(path, { path, name });
    }
  });
  return [...out.values()];
}

/** A base as a host lists it for `![[` (PEN-375): its title, its folder's name, and its path. */
export interface ListedBase {
  readonly title: string;
  /** The name of the folder it is filed in, shown beside it. */
  readonly folder?: string | null;
  /** Its path from the notebook's top, title included, without `.base`. */
  readonly path?: string | null;
}

/**
 * `![[`'s base candidates (PEN-375), the same on every client: each named `Title.base`, or by its
 * path where two of `all` share its title, as an embed finds a base.
 */
export function baseCandidates(
  all: readonly ListedBase[],
  matched: readonly ListedBase[],
): { target: string; title: string; detail?: string }[] {
  const counts = new Map<string, number>();
  for (const base of all) {
    const name = base.title.toLowerCase();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return matched.map((base) => {
    const shared = (counts.get(base.title.toLowerCase()) ?? 0) > 1;
    const target =
      shared && base.path ? `${base.path.replace(/\.base$/i, '')}.base` : `${base.title}.base`;
    return { target, title: base.title, ...(base.folder ? { detail: base.folder } : {}) };
  });
}
