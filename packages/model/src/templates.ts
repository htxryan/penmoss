/**
 * Templates (PEN-363) on a note's Yjs document: what a template note holds, and how it goes into
 * another note. The text is filled in by `@penmoss/core/templates` (and the Templater plugin) as
 * markdown, then parsed with the notebook's links, so a template's `[[links]]` stay links.
 *
 * A template's tags and properties merge into the note: the note's own values win and tags are
 * the union (the plan's decision 4). Its `Template Folder` property is the Templater plugin's
 * and never copied.
 */
import { parseMarkdown, type LinkResolver } from '@penmoss/core';
import { isEmptyBody } from '@penmoss/core/diff-apply';
import { schema } from '@penmoss/core/schema';
import { TEMPLATE_FOLDER_PROPERTY } from '@penmoss/core/templates';
import { pmnodeToDelta } from '@y/prosemirror';
import type * as Y from '@y/y';
import { Slice, type Node as PMNode } from 'prosemirror-model';
import { setBody } from './history';
import { bodyMarkdown, noteBody } from './markdown';
import { readTitle } from './note';
import type { Property } from '@penmoss/core/properties';
import { readProperties, readProperty, setProperty } from './properties';
import { frontmatterTags, setFrontmatterTag } from './tags';

/** What a template note gives a note made from it or inserted into. */
export interface TemplateContent {
  readonly title: string;
  /** Its body as markdown, placeholders unfilled. */
  readonly markdown: string;
  readonly tags: readonly string[];
  readonly properties: readonly Property[];
}

/** A template note's content, read from its document. */
export function readTemplate(doc: Y.Doc): TemplateContent {
  return {
    title: readTitle(doc),
    markdown: bodyMarkdown(doc),
    tags: frontmatterTags(doc),
    properties: readProperties(doc).filter(
      (property) => property.name !== TEMPLATE_FOLDER_PROPERTY,
    ),
  };
}

/**
 * Where the caret goes after a template is put in (Templater's `{{cursor}}`): the plugin writes
 * this private-use character in its place, and the apps take it out again.
 */
export const CURSOR_MARK = '';

/** Filled markdown as a body, its links resolved; null when it has no content. */
export function templateBody(markdown: string, links: LinkResolver): PMNode | null {
  const parsed = parseMarkdown(markdown, { links });
  return isEmptyBody(parsed.doc) ? null : parsed.doc;
}

/**
 * The body without the cursor mark, and the position the first one stood at (null when none).
 * Every other mark goes too, so none is ever written into a note.
 */
export function takeCursorMark(body: PMNode): {
  readonly body: PMNode;
  readonly at: number | null;
} {
  const found: number[] = [];
  body.descendants((node, pos) => {
    if (!node.isText) return true;
    const text = node.text ?? '';
    for (
      let index = text.indexOf(CURSOR_MARK);
      index >= 0;
      index = text.indexOf(CURSOR_MARK, index + 1)
    ) {
      found.push(pos + index);
    }
    return false;
  });
  let next = body;
  // From the end, so each earlier position still holds.
  for (const pos of [...found].reverse()) next = next.replace(pos, pos + 1, Slice.empty);
  return { body: next, at: found[0] ?? null };
}

/**
 * Merges a template's tags and properties into a note (decision 4): tags are added, and a
 * property the note lacks takes the template's value. Returns whether anything changed.
 */
export function mergeTemplateMeta(
  doc: Y.Doc,
  content: Pick<TemplateContent, 'tags' | 'properties'>,
  origin: unknown = null,
): boolean {
  let changed = false;
  doc.transact(() => {
    const has = new Set(frontmatterTags(doc));
    for (const tag of content.tags) {
      if (has.has(tag)) continue;
      if (setFrontmatterTag(doc, tag, true, origin)) changed = true;
    }
    for (const property of content.properties) {
      if (readProperty(doc, property.name) !== undefined) continue;
      if (setProperty(doc, property.name, property.value, origin)) changed = true;
    }
  }, origin);
  return changed;
}

/** Writes `body` as a note's whole body, checked against the schema first (A159). */
export function writeBody(doc: Y.Doc, body: PMNode, origin: unknown = null): boolean {
  body.check();
  let changed = false;
  doc.transact(() => {
    changed = setBody(doc, pmnodeToDelta(body));
  }, origin);
  return changed;
}

/**
 * A new note's body from a filled template, and its tags and properties: what New Note from
 * Template, `create_note`'s `template` and the Android page do. Returns where `{{cursor}}` was.
 */
export function applyTemplateToNote(
  doc: Y.Doc,
  filled: string,
  content: Pick<TemplateContent, 'tags' | 'properties'>,
  links: LinkResolver,
  origin: unknown = null,
): { readonly cursor: number | null } {
  const parsed = templateBody(filled, links);
  let cursor: number | null = null;
  if (parsed) {
    const taken = takeCursorMark(parsed);
    cursor = taken.at;
    const current = noteBody(doc);
    const body =
      current && !isEmptyBody(current)
        ? schema.node('doc', null, [...nodes(taken.body), ...nodes(current)])
        : taken.body;
    writeBody(doc, body, origin);
  }
  mergeTemplateMeta(doc, content, origin);
  return { cursor };
}

function nodes(body: PMNode): PMNode[] {
  const out: PMNode[] = [];
  body.forEach((child) => out.push(child));
  return out;
}
