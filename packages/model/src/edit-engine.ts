/**
 * The agent edit engine (T24, A3, A120–A126): operations an agent (or the
 * app, for tag renames) asks for on one note. Each operation
 * is planned against the note as it is now, then applied as the smallest
 * change: the target body is built from the live blocks (untouched blocks
 * are the live blocks themselves, `reuseBlocks` keeps unchanged ones the
 * agent sent back), turned into a Yjs delta and diffed against the live body
 * (`setBody`). Only what the operation changed gets new Yjs items, so a
 * human typing elsewhere in the note at the same moment loses nothing.
 *
 * Pure functions over Yjs documents: the NoteDoc runs them inside one
 * transaction under the agent's own client id, then versions the result.
 */
import {
  frontmatterKeys,
  parseMarkdown,
  readNoteMeta,
  readFrontmatterProperties,
  serializeMarkdown,
  type LinkResolver,
} from '@penmoss/core';
import { schema } from '@penmoss/core/schema';
import { DESCRIPTION_MAX_CHARS } from '@penmoss/core/ai-description';
import { readDescription, setHandDescription } from './description';
import {
  blocksOf,
  findSection,
  isEmptyBody,
  markdownOccurrences,
  replaceBlocks,
  reuseBlocks,
  sectionMarkdown,
  sectionsOf,
  type SectionLookup,
} from '@penmoss/core/diff-apply';
import { cleanTags, normaliseTag } from '@penmoss/core/tags';
import { withCapture, withMarkdown } from './capture';
import { reanchorAcrossEdit } from './comments';
import { setBody } from './history';
import { readTitle, setTitle } from './note';
import { changeTagInDoc, frontmatterTags, renameTagInDoc, setFrontmatterTag } from './tags';
import type * as Y from '@y/y';
import type { Node as PMNode } from 'prosemirror-model';
import { bodyDelta, noteBody, noteBodyForDisplay, unfitBody, unsupportedTypes } from './markdown';
import { failure, type ApiFailure } from './failure';
import {
  PROPERTY_LIMITS,
  propertiesObject,
  propertyNameProblem,
  propertyValueProblem,
  type Property,
  type PropertyValue,
} from '@penmoss/core/properties';
import { readProperty, removeProperty, setProperty } from './properties';

/** What find-and-replace may match: prose only (the default), or the whole markdown. */
type ReplaceScope = 'text' | 'markdown';

/** Where `section` content goes: in place of the section's body, or at its start or end. */
export type SectionMode = 'replace' | 'prepend' | 'append';

/** One operation on an existing note (create is separate: it has no live note). */
export type EditOp =
  | { readonly op: 'append'; readonly markdown: string; readonly heading?: string | undefined }
  | {
      readonly op: 'section';
      readonly heading: string;
      readonly markdown: string;
      readonly mode: SectionMode;
    }
  | {
      readonly op: 'replace';
      readonly find: string;
      readonly replace: string;
      readonly all: boolean;
      /**
       * `text`: only prose, never a link's address or title, a wikilink or embed, an image or a
       * link definition; `markdown`: anywhere. Unset: prose first, and when find is only in the
       * markdown (it holds a [[link]] or [text](address), as read_note gives it), there (PEN-282).
       */
      readonly scope?: ReplaceScope;
    }
  | {
      readonly op: 'properties';
      readonly title?: string | undefined;
      readonly tags?: readonly string[] | undefined;
      /** The note's description (A1656); an empty one clears it. */
      readonly description?: string | undefined;
      /** Custom properties to set (PEN-208), each name to its value; `null` removes one. */
      readonly properties?: Readonly<Record<string, PropertyValue>> | undefined;
    }
  | {
      readonly op: 'tag';
      readonly add: readonly string[];
      readonly remove: readonly string[];
    }
  | { readonly op: 'rename-tag'; readonly from: string; readonly to: string }
  /** Removes a tag and those nested under it; an inline tag keeps its word, without its `#`. */
  | { readonly op: 'delete-tag'; readonly tag: string }
  | {
      /**
       * A quick capture from a client that never reads Yjs (the Android app, T34, A335): added
       * as the apps add one (`./capture`, T30), at the end of `## Captures` led
       * by its time, or, with no time, at the end of the note (a new Inbox note's text).
       */
      readonly op: 'capture';
      readonly markdown: string;
      readonly time: string | null;
    };

/** A refusal, with the HTTP status the API answers with. */
export type EditFailure = ApiFailure;

/** At most this much of each text a 409 shows (review): the agent reads the note again anyway. */
const MAX_CONFLICT_TEXT = 4000;

function clip(text: string): string {
  return text.length > MAX_CONFLICT_TEXT ? `${text.slice(0, MAX_CONFLICT_TEXT)}…` : text;
}

/** A note's headings as edits name them (`## Plans`), in order. */
export function headingRefs(body: PMNode): string[] {
  return sectionsOf(body).map((section) => `${'#'.repeat(section.level)} ${section.text}`);
}

/** Penmoss's own fields an agent may set on create, besides custom properties (A16, A73). */
const NOTE_PROPERTIES: readonly string[] = ['title', 'tags'];

/** What set_properties sets: title, tags, the description (A1656) and custom properties. */
export const SETTABLE_PROPERTIES: readonly string[] = [
  ...NOTE_PROPERTIES,
  'description',
  'properties',
];

/**
 * 422 for Penmoss's own fields an agent can't set (`id`, `created`, …), on create (frontmatter)
 * and in `properties` alike; any other name is a custom property (PEN-208).
 */
export function unknownProperties(keys: readonly string[]): EditFailure {
  return failure(
    422,
    'unknown_properties',
    `${keys.join(', ')} ${keys.length === 1 ? 'is' : 'are'} Penmoss's own and can't be set; set title, tags, description or custom properties`,
    { keys: [...keys] },
  );
}

/** Checks custom properties an agent sets (`null` removes one), or the refusal. */
function validProperties(
  properties: Readonly<Record<string, unknown>>,
): Array<{ name: string; value: PropertyValue | null }> | EditFailure {
  const out: Array<{ name: string; value: PropertyValue | null }> = [];
  for (const [name, value] of Object.entries(properties)) {
    const problem =
      propertyNameProblem(name) ?? (value === null ? null : propertyValueProblem(value));
    if (problem) return failure(422, 'invalid_property', `${name}: ${problem}`, { keys: [name] });
    out.push({ name, value: value as PropertyValue | null });
  }
  return out;
}

/** What an operation will do, computed before anything is written. */
export interface EditPlan {
  readonly ok: true;
  /** The body to diff in, when the body changes. */
  readonly body?: PMNode;
  readonly title?: string;
  readonly addTags?: readonly string[];
  readonly removeTags?: readonly string[];
  /** Replaces the frontmatter tags with exactly these. */
  readonly setTags?: readonly string[];
  /** The note's description, written by hand (A1656); empty clears it. */
  readonly description?: string;
  /** Custom properties to set, in order; a `null` value removes one (PEN-208). */
  readonly setProperties?: ReadonlyArray<{
    readonly name: string;
    readonly value: PropertyValue | null;
  }>;
  readonly renameTag?: { readonly from: string; readonly to: string };
  readonly deleteTag?: string;
  /** For the version's summary, e.g. `Replaced section “Plans”`. */
  readonly label: string;
}

/** The markdown an operation brings in (its links need resolving before planning). */
export function incomingMarkdown(op: EditOp): string {
  switch (op.op) {
    case 'append':
    case 'section':
      return op.markdown;
    case 'replace':
      return op.replace;
    default:
      return '';
  }
}

/** Parses an agent's markdown body; frontmatter belongs in `properties`. */
function parseBody(markdown: string, links: LinkResolver): PMNode[] | EditFailure {
  const parsed = parseMarkdown(markdown, { links });
  if (parsed.frontmatter) {
    return failure(
      400,
      'invalid_request',
      'Frontmatter is only accepted when creating a note; set the title and tags with properties',
    );
  }
  return isEmptyBody(parsed.doc) ? [] : blocksOf(parsed.doc);
}

function sectionFailure(lookup: Extract<SectionLookup, { ok: false }>, heading: string) {
  const headings = lookup.matches.map((match) => `${'#'.repeat(match.level)} ${match.text}`);
  return lookup.reason === 'ambiguous'
    ? failure(
        422,
        'heading_ambiguous',
        `More than one heading reads “${heading}”; add its level (e.g. “## ${heading}”)`,
        { headings },
      )
    : failure(422, 'heading_not_found', `No heading reads “${heading}”`, { headings });
}

/** The body markdown of a document, links written as the resolver says. */
export function bodyText(body: PMNode, links: LinkResolver): string {
  return serializeMarkdown({ frontmatter: null, doc: body }, { links });
}

/**
 * 422 when a planned body would not open in the apps (A159). The codec only
 * builds bodies that fit (its property tests), so this is a backstop: the
 * agent hears why, and nothing is written.
 */
function unopenableBody(body: PMNode): EditFailure | null {
  const problem = unfitBody(body);
  return problem === null
    ? null
    : failure(
        422,
        'unsupported_markdown',
        'The markdown would make a note the apps cannot open; nothing was changed. Write it more plainly',
        { problem },
      );
}

/**
 * 409 for an edit to the body of a note this build cannot read (A1493): content from a newer
 * Penmoss. Planned on what this build can read, the edit would write that over the note, so it
 * is refused and nothing changes. Its title and tags can still be set.
 */
export function unsupportedContent(live: Y.Doc): EditFailure {
  return failure(
    409,
    'unsupported_content',
    'This note holds content from a newer Penmoss; update Penmoss to edit it. Nothing was changed.',
    { nodeTypes: unsupportedTypes(live) },
  );
}

/**
 * What a read of such a note tells an agent (A1493): the text it is given is only the text, so
 * it is never mistaken for the note and written back.
 */
export function unsupportedNotice(nodeTypes: readonly string[]): string {
  const types = nodeTypes.length > 0 ? ` (${nodeTypes.join(', ')})` : '';
  return `This note holds content from a newer Penmoss${types}, so only its text is shown. Update Penmoss to edit it; until then edits to its body are refused, and its title and tags can still be set.`;
}

/**
 * Works out what `op` does to `live` (nothing is written). `links` resolves
 * wikilinks in the incoming markdown and writes the live ones the way agents
 * read them, so find-and-replace matches the markdown an agent was shown.
 */
export function planEdit(live: Y.Doc, op: EditOp, links: LinkResolver): EditPlan | EditFailure {
  const plan = planOp(live, op, links);
  return (plan.ok && plan.body && unopenableBody(plan.body)) || plan;
}

function planOp(live: Y.Doc, op: EditOp, links: LinkResolver): EditPlan | EditFailure {
  switch (op.op) {
    case 'append': {
      const body = noteBody(live);
      if (!body) return unsupportedContent(live);
      const blocks = parseBody(op.markdown, links);
      if (!Array.isArray(blocks)) return blocks;
      if (blocks.length === 0) return failure(400, 'invalid_request', 'Nothing to append');
      if (op.heading !== undefined) {
        const lookup = findSection(body, op.heading);
        if (!lookup.ok) return sectionFailure(lookup, op.heading);
        return {
          ok: true,
          body: insertBlocks(body, lookup.section.end, blocks),
          label: `Added to “${lookup.section.text}”`,
        };
      }
      // A new note's empty paragraph is replaced, not kept as a blank first line.
      return {
        ok: true,
        body: isEmptyBody(body)
          ? replaceBlocks(body, 0, body.childCount, blocks)
          : insertBlocks(body, body.childCount, blocks),
        label: 'Appended',
      };
    }
    case 'section': {
      const body = noteBody(live);
      if (!body) return unsupportedContent(live);
      const lookup = findSection(body, op.heading);
      if (!lookup.ok) return sectionFailure(lookup, op.heading);
      const blocks = parseBody(op.markdown, links);
      if (!Array.isArray(blocks)) return blocks;
      const { section } = lookup;
      if (op.mode === 'replace') {
        const current: PMNode[] = [];
        for (let i = section.start; i < section.end; i++) current.push(body.child(i));
        return {
          ok: true,
          body: replaceBlocks(
            body,
            section.start,
            section.end,
            reuseBlocks(blocks, current, links),
          ),
          label: `Replaced section “${section.text}”`,
        };
      }
      if (blocks.length === 0) return failure(400, 'invalid_request', 'Nothing to insert');
      const at = op.mode === 'prepend' ? section.start : section.end;
      return {
        ok: true,
        body: insertBlocks(body, at, blocks),
        label: `Added to “${section.text}”`,
      };
    }
    case 'replace': {
      if (!op.find) return failure(400, 'invalid_request', 'find must not be empty');
      const body = noteBody(live);
      if (!body) return unsupportedContent(live);
      const text = bodyText(body, links);
      const { found, inMarkdown } = replaceMatches(text, op);
      if (found.length === 0) {
        const inLinks = op.scope === 'text' && markdownOccurrences(text, op.find).length > 0;
        return failure(
          422,
          'text_not_found',
          inLinks
            ? 'The text is only in link addresses or [[targets]]; pass scope "markdown" to replace it there'
            : 'The text to replace is not in the note',
        );
      }
      if (found.length > 1 && !op.all) {
        return failure(
          422,
          'text_ambiguous',
          `The text appears ${found.length} times; make it unique or replace all`,
          { occurrences: found.length },
        );
      }
      const next = spliceAll(text, op.all ? found : found.slice(0, 1), op);
      const parsed = parseMarkdown(next, { links });
      if (parsed.frontmatter) {
        return failure(
          400,
          'invalid_request',
          'The replacement would start the note with frontmatter',
        );
      }
      return {
        ok: true,
        body: schema.node('doc', null, reuseBlocks(blocksOf(parsed.doc), blocksOf(body), links)),
        label: `Replaced ${found.length === 1 ? 'text' : `${found.length} matches`}${inMarkdown ? ' in the markdown' : ''}`,
      };
    }
    case 'properties': {
      if (
        op.title === undefined &&
        op.tags === undefined &&
        op.description === undefined &&
        (op.properties === undefined || Object.keys(op.properties).length === 0)
      ) {
        return failure(400, 'invalid_request', 'Set title, tags, description or properties');
      }
      const properties = op.properties === undefined ? undefined : validProperties(op.properties);
      if (properties && !Array.isArray(properties)) return properties;
      if (op.description !== undefined && op.description.length > DESCRIPTION_MAX_CHARS) {
        return failure(
          422,
          'description_too_long',
          `A description is at most ${DESCRIPTION_MAX_CHARS} characters: a sentence or two`,
        );
      }
      const tags = op.tags === undefined ? undefined : validTags(op.tags);
      if (tags && !Array.isArray(tags)) return tags;
      return {
        ok: true,
        ...(op.title !== undefined ? { title: op.title } : {}),
        ...(tags ? { setTags: tags } : {}),
        ...(op.description !== undefined ? { description: op.description } : {}),
        ...(properties ? { setProperties: properties } : {}),
        label: 'Set properties',
      };
    }
    case 'tag': {
      const add = validTags(op.add);
      if (!Array.isArray(add)) return add;
      const remove = validTags(op.remove);
      if (!Array.isArray(remove)) return remove;
      if (add.length + remove.length === 0) return failure(400, 'invalid_request', 'No tags given');
      return { ok: true, addTags: add, removeTags: remove, label: 'Tagged' };
    }
    case 'rename-tag': {
      const from = normaliseTag(op.from);
      const to = normaliseTag(op.to);
      if (!from || !to) return failure(400, 'invalid_request', 'Invalid tag');
      return { ok: true, renameTag: { from, to }, label: `Renamed #${from} to #${to}` };
    }
    case 'delete-tag': {
      const tag = normaliseTag(op.tag);
      if (!tag) return failure(400, 'invalid_request', 'Invalid tag');
      return { ok: true, deleteTag: tag, label: `Deleted #${tag}` };
    }
    case 'capture': {
      const current = noteBody(live);
      if (!current) return unsupportedContent(live);
      const body =
        op.time === null
          ? withMarkdown(current, op.markdown)
          : withCapture(current, op.markdown, op.time);
      if (!body) return failure(400, 'invalid_request', 'Nothing to capture');
      return { ok: true, body, label: 'Captured' };
    }
  }
}

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

/** Whether two lists side by side are one list: the same kind (a checklist is its own). */
function joins(a: PMNode | undefined, b: PMNode | undefined): a is PMNode {
  return !!a && !!b && a.type === b.type && LISTS.has(a.type.name);
}

/**
 * `blocks` put in at `at`, a list among them joining the list it lands beside (#347): an item
 * added to a section's list becomes one of its items, keeping the list's own markers, never a
 * second list beside it that markdown must mark with the other bullet to keep apart. The joined
 * list keeps the existing list's spacing and a numbered list's first number.
 */
function insertBlocks(body: PMNode, at: number, blocks: readonly PMNode[]): PMNode {
  const out = [...blocks];
  let from = at;
  let to = at;
  const before = at > 0 ? body.child(at - 1) : undefined;
  const after = at < body.childCount ? body.child(at) : undefined;
  if (joins(before, out[0])) {
    out[0] = before.type.create(before.attrs, before.content.append(out[0]!.content));
    from = at - 1;
  }
  const last = out[out.length - 1];
  if (after && joins(last, after)) {
    // Prepended: the new list's first number, the existing list's spacing.
    const attrs: Record<string, unknown> = { ...after.attrs };
    if ('start' in last.attrs) attrs['start'] = last.attrs['start'] as unknown;
    out[out.length - 1] = after.type.create(attrs, last.content.append(after.content));
    to = at + 1;
  }
  return replaceBlocks(body, from, to, out);
}

/** `text` with `op.find` at each of `at` (left to right, not overlapping) replaced. */
/**
 * Where a replace op's find is: in prose, unless the scope is `markdown`; with no scope, in the
 * raw markdown when it is in no prose (PEN-282), which `inMarkdown` says.
 */
function replaceMatches(
  text: string,
  op: { readonly find: string; readonly scope?: ReplaceScope | undefined },
): { found: ReturnType<typeof markdownOccurrences>; inMarkdown: boolean } {
  if (op.scope === 'markdown')
    return { found: markdownOccurrences(text, op.find), inMarkdown: false };
  const prose = markdownOccurrences(text, op.find, { textOnly: true });
  if (prose.length > 0 || op.scope === 'text') return { found: prose, inMarkdown: false };
  const raw = markdownOccurrences(text, op.find);
  return { found: raw, inMarkdown: raw.length > 0 };
}

function spliceAll(
  text: string,
  at: readonly { readonly index: number }[],
  op: Extract<EditOp, { op: 'replace' }>,
): string {
  let out = '';
  let from = 0;
  for (const { index } of at) {
    out += text.slice(from, index) + op.replace;
    from = index + op.find.length;
  }
  return out + text.slice(from);
}

function validTags(raw: readonly string[]): string[] | EditFailure {
  const out: string[] = [];
  for (const tag of raw) {
    const clean = normaliseTag(tag.replace(/^#/, ''));
    if (!clean) return failure(400, 'invalid_request', `Not a valid tag: “${tag}”`);
    out.push(clean);
  }
  return cleanTags(out);
}

/** Applies a plan to the live document. Call inside one transaction. */
export function applyPlan(live: Y.Doc, plan: EditPlan): void {
  // A thread on words the edit rewrote moves onto the new words (A1096).
  const body = plan.body;
  if (body) reanchorAcrossEdit(live, () => setBody(live, bodyDelta(body)));
  if (plan.title !== undefined) setTitle(live, plan.title);
  if (plan.setTags) {
    const wanted = new Set(plan.setTags);
    for (const tag of frontmatterTags(live))
      if (!wanted.has(tag)) setFrontmatterTag(live, tag, false);
    for (const tag of wanted) setFrontmatterTag(live, tag, true);
  }
  for (const tag of plan.removeTags ?? []) setFrontmatterTag(live, tag, false);
  for (const tag of plan.addTags ?? []) setFrontmatterTag(live, tag, true);
  // An agent's description is written by hand: AI Descriptions asks before rewriting it (A1656).
  if (plan.description !== undefined) setHandDescription(live, plan.description, { ask: true });
  for (const { name, value } of plan.setProperties ?? []) {
    if (value === null) removeProperty(live, name);
    else setProperty(live, name, value);
  }
  if (plan.renameTag) renameTagInDoc(live, plan.renameTag.from, plan.renameTag.to);
  if (plan.deleteTag) changeTagInDoc(live, { from: plan.deleteTag, to: null });
}

/**
 * Whether what `op` targets changed between the version the agent read
 * (`base`) and now (A121): the section it edits, the lines around the text it
 * replaces, the properties it sets. Appending to the end of a note and adding
 * or removing tags target nothing that can go stale. Null when the operation
 * may go ahead.
 */
export function baseConflict(
  base: Y.Doc,
  live: Y.Doc,
  op: EditOp,
  links: LinkResolver,
): EditFailure | null {
  const conflict = (target: string, was: string, now: string) =>
    failure(409, 'conflict', `${target} changed since the base version; read the note again`, {
      target,
      base: clip(was),
      current: clip(now),
      ...(was.length > MAX_CONFLICT_TEXT || now.length > MAX_CONFLICT_TEXT
        ? { truncated: true }
        : {}),
    });
  const heading = op.op === 'section' ? op.heading : op.op === 'append' ? op.heading : undefined;
  const touchesBody = heading !== undefined || op.op === 'replace';
  // Planning refuses an edit to a body this build cannot read (A1493); a base it cannot read
  // is compared by its text, so a change since then shows as one.
  if (touchesBody && !noteBody(live)) return null;
  if (heading !== undefined) {
    const now = noteBodyForDisplay(live);
    const was = noteBodyForDisplay(base);
    const current = findSection(now, heading);
    const before = findSection(was, heading);
    if (!current.ok) return null; // Planning reports the missing heading.
    const label = `The section “${current.section.text}”`;
    const nowText = sectionMarkdown(now, current.section);
    if (!before.ok) return conflict(label, '', nowText);
    const wasText = sectionMarkdown(was, before.section);
    return wasText === nowText ? null : conflict(label, wasText, nowText);
  }
  if (op.op === 'replace') {
    const lines = (doc: Y.Doc) =>
      replaceMatches(bodyText(noteBodyForDisplay(doc), links), op).found.map((o) => o.lines);
    const now = lines(live);
    const was = lines(base);
    return now.join('\n\u0000') === was.join('\n\u0000')
      ? null
      : conflict('The text around the match', was.join('\n'), now.join('\n'));
  }
  if (op.op === 'properties') {
    if (op.title !== undefined && readTitle(base) !== readTitle(live)) {
      return conflict('The title', readTitle(base), readTitle(live));
    }
    if (op.tags !== undefined) {
      const was = frontmatterTags(base).join(' ');
      const now = frontmatterTags(live).join(' ');
      if (was !== now) return conflict('The tags', was, now);
    }
    if (op.description !== undefined && readDescription(base) !== readDescription(live)) {
      return conflict('The description', readDescription(base) ?? '', readDescription(live) ?? '');
    }
    for (const name of Object.keys(op.properties ?? {})) {
      const was = JSON.stringify(readProperty(base, name) ?? null);
      const now = JSON.stringify(readProperty(live, name) ?? null);
      if (was !== now) return conflict(`The property “${name}”`, was, now);
    }
  }
  return null;
}

/** A new note's content from create's input: markdown (with optional frontmatter), title and tags. */
export function planCreate(
  input: {
    readonly title?: string | undefined;
    readonly markdown: string;
    readonly tags: readonly string[];
    /** Custom properties besides any in the frontmatter (PEN-208); these win on a name. */
    readonly properties?: Readonly<Record<string, unknown>> | undefined;
  },
  links: LinkResolver,
):
  | { ok: true; body: PMNode | null; title: string; tags: string[]; properties: Property[] }
  | EditFailure {
  const parsed = parseMarkdown(input.markdown, { links });
  let properties: Property[] = [];
  if (parsed.frontmatter) {
    // Title, tags and custom properties (PEN-208); Penmoss's other fields are refused, never
    // dropped (review #10).
    const keys = frontmatterKeys(parsed.frontmatter);
    const unknown =
      keys?.filter((key) => !NOTE_PROPERTIES.includes(key) && propertyNameProblem(key) !== null) ??
      null;
    if (unknown === null) {
      return failure(422, 'unknown_properties', 'Frontmatter must be a map of keys and values');
    }
    if (unknown.length > 0) return unknownProperties(unknown);
    properties = readFrontmatterProperties(parsed.frontmatter);
  }
  if (input.properties) {
    const named = new Set(Object.keys(input.properties));
    properties = [
      ...properties.filter((property) => !named.has(property.name)),
      ...Object.entries(input.properties)
        .filter(([, value]) => value !== null)
        .map(([name, value]) => ({ name, value: value as PropertyValue })),
    ];
  }
  if (properties.length > 0) {
    const checked = validProperties(propertiesObject(properties));
    if (!Array.isArray(checked)) return checked;
    if (properties.length > PROPERTY_LIMITS.count) {
      return failure(
        422,
        'invalid_property',
        `A note can have at most ${PROPERTY_LIMITS.count} properties`,
      );
    }
  }
  const meta = parsed.frontmatter ? readNoteMeta(parsed.frontmatter) : {};
  const tags = validTags([...(meta.tags ?? []), ...input.tags]);
  if (!Array.isArray(tags)) return tags;
  const title = (input.title ?? meta.title ?? '').replace(/[\r\n]+/g, ' ').trim();
  const unopenable = unopenableBody(parsed.doc);
  if (unopenable) return unopenable;
  return {
    ok: true,
    body: isEmptyBody(parsed.doc) ? null : parsed.doc,
    title,
    tags,
    properties,
  };
}
