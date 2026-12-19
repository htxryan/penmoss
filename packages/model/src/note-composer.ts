/**
 * Note Composer (PEN-373) on notes' Yjs documents: merging one note into another, and pointing
 * every link at the merged note to the note it went into. Pure functions over a Y.Doc, so the
 * apps, the CLI and the MCP tools merge the same way.
 */
import { isEmptyBody } from '@penmoss/core/diff-apply';
import { schema } from '@penmoss/core/schema';
import type * as Y from '@y/y';
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import { noteBody } from './markdown';
import { readProperties } from './properties';
import { frontmatterTags } from './tags';
import { mergeTemplateMeta, writeBody } from './templates';

/** Where Merge Into puts the merged note's text in the note it goes into. */
export type MergePlace = 'end' | 'start';

const LINK_NODES = new Set(['wikilink', 'embed']);

/**
 * The body with every wikilink and embed of `from` pointing at `to` (titled `title`) instead,
 * its heading and alias kept; null when none points at `from`.
 */
function retargetedBody(body: PMNode, from: string, to: string, title: string): PMNode | null {
  let changed = false;
  const walk = (node: PMNode): PMNode => {
    if (LINK_NODES.has(node.type.name) && node.attrs['noteId'] === from) {
      changed = true;
      return node.type.create(
        { ...node.attrs, noteId: to, target: title },
        node.content,
        node.marks,
      );
    }
    if (node.isLeaf) return node;
    const children: PMNode[] = [];
    let differs = false;
    node.forEach((child) => {
      const next = walk(child);
      if (next !== child) differs = true;
      children.push(next);
    });
    return differs ? node.copy(Fragment.from(children)) : node;
  };
  const next = walk(body);
  return changed ? next : null;
}

/** Points a note's links at `from` to `to` (Merge Into, PEN-373). Returns whether any changed. */
export function retargetLinks(
  doc: Y.Doc,
  from: string,
  to: string,
  title: string,
  origin: unknown = null,
): boolean {
  const body = noteBody(doc);
  if (!body) return false;
  const next = retargetedBody(body, from, to, title);
  return next !== null && writeBody(doc, next, origin);
}

function blocks(body: PMNode | null): PMNode[] {
  if (!body || isEmptyBody(body)) return [];
  const out: PMNode[] = [];
  body.forEach((child) => out.push(child));
  return out;
}

/**
 * Merges `source` into `target` (PEN-373): its body goes at the end or the start of the target's,
 * its tags join the target's and its properties fill those the target lacks (the target wins).
 * The source document is left as it is; the caller moves it to Trash and retargets links.
 * Throws when either body holds content this build can't read (A1493), so nothing is lost.
 */
export function mergeNoteInto(
  target: Y.Doc,
  source: Y.Doc,
  place: MergePlace = 'end',
  origin: unknown = null,
): void {
  const into = noteBody(target);
  const from = noteBody(source);
  if (!into || !from) throw new RangeError('A note holds content this version can’t read');
  const merged =
    place === 'end' ? [...blocks(into), ...blocks(from)] : [...blocks(from), ...blocks(into)];
  target.transact(() => {
    if (merged.length > 0) writeBody(target, schema.node('doc', null, merged), origin);
    mergeTemplateMeta(
      target,
      { tags: frontmatterTags(source), properties: readProperties(source) },
      origin,
    );
  }, origin);
}
