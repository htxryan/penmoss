/**
 * Footnotes and hidden comments written before Penmoss modelled them (PEN-362, PEN-366): an
 * imported or agent-written note holds them as raw markdown (`[^1]` as a raw span, `[^1]: …` as
 * a raw block, A157) or as text (`%%…%%`). Reading such a block's markdown again turns them into
 * footnotes and comments. A block is upgraded only when its markdown stays byte for byte the
 * same, so the note's file never changes; the links in it keep the notes they point to.
 */
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import { parseMarkdown } from './parse';
import { serializeMarkdown } from './serialize';

/** Node types an upgrade can make. */
const MODELLED = new Set([
  'footnoteReference',
  'footnoteDefinition',
  'inlineFootnote',
  'hiddenComment',
  'commentBlock',
]);

/** Whether a block may hold something to upgrade: cheap, so most notes skip the parse. */
function mayUpgrade(block: PMNode): boolean {
  let found = false;
  block.descendants((node) => {
    if (found) return false;
    if (node.type.name === 'rawInline' && /\[\^|\^\[/.test(node.attrs['markdown'] as string)) {
      found = true;
    } else if (node.type.name === 'rawMarkdown' && /\[\^|%%/.test(node.textContent)) {
      found = true;
    } else if (node.isText && (node.text ?? '').includes('%%')) {
      found = true;
    }
    return !found;
  });
  return found;
}

function holdsModelled(node: PMNode): boolean {
  let found = MODELLED.has(node.type.name);
  node.descendants((child) => {
    if (MODELLED.has(child.type.name)) found = true;
    return !found;
  });
  return found;
}

/** The note ids of a block's links and embeds, in document order. */
function linkIds(block: PMNode): Array<string | null> {
  const ids: Array<string | null> = [];
  block.descendants((node) => {
    if (node.type.name === 'wikilink' || node.type.name === 'embed') {
      ids.push(node.attrs['noteId'] as string | null);
    }
    return true;
  });
  return ids;
}

/** `block` with its links' note ids set from `ids`, in order. */
function withLinkIds(block: PMNode, ids: ReadonlyArray<string | null>): PMNode {
  let next = 0;
  const visit = (node: PMNode): PMNode => {
    if (node.type.name === 'wikilink' || node.type.name === 'embed') {
      const noteId = ids[next++] ?? null;
      return node.type.create({ ...node.attrs, noteId }, node.content, node.marks);
    }
    if (node.isLeaf) return node;
    const children: PMNode[] = [];
    node.forEach((child) => children.push(visit(child)));
    return node.copy(Fragment.from(children));
  };
  return visit(block);
}

/** One top-level block to replace: its index in the document and its upgraded form. */
export interface BlockUpgrade {
  readonly index: number;
  readonly block: PMNode;
}

/**
 * The top-level blocks of `doc` that read as footnotes or comments once their markdown is read
 * again, with what they become. Empty when nothing changes (the usual case).
 */
export function legacySyntaxUpgrades(doc: PMNode): BlockUpgrade[] {
  let candidate = false;
  doc.forEach((block) => {
    if (!candidate && mayUpgrade(block)) candidate = true;
  });
  if (!candidate) return [];
  const markdown = serializeMarkdown({ frontmatter: null, doc });
  const parsed = parseMarkdown(markdown).doc;
  // Empty paragraphs write nothing, so they have no block in the parse: the rest pair up in order.
  const written: number[] = [];
  doc.forEach((block, _offset, index) => {
    const empty = block.type.name === 'paragraph' && block.childCount === 0;
    if (!empty) written.push(index);
  });
  // A block that splits or joins (a comment over a blank line) leaves everything as it is.
  if (parsed.childCount !== written.length) return [];
  if (serializeMarkdown({ frontmatter: null, doc: parsed }) !== markdown) return [];
  const upgrades: BlockUpgrade[] = [];
  written.forEach((index, at) => {
    const block = doc.child(index);
    const next = parsed.child(at);
    if (block.eq(next) || !holdsModelled(next)) return;
    const ids = linkIds(block);
    if (linkIds(next).length !== ids.length) return;
    upgrades.push({ index, block: withLinkIds(next, ids) });
  });
  return upgrades;
}
