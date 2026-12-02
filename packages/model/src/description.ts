/**
 * A note's description and its AI Descriptions value in the Yjs document (PEN-161), in `meta`:
 *
 * - `description`: the text, rendered as frontmatter `description`. Absent: none.
 * - `aiDescription`: the note's own value, `on` or `off` (absent is Inherit), rendered as
 *   frontmatter `ai-description`.
 * - `descriptionOf`: the stamp of the text the description describes (`describedTextHash`), or
 *   `hand` when a person or an agent wrote it (AD6, AD12). Never rendered.
 * - `descriptionAsk`: set when a hand edit is waiting for Keep Mine or Let Claude Update It (AD12).
 *
 * Each is one attribute, so it merges on its own.
 */
import {
  HAND_WRITTEN,
  cutForPrompt,
  describedTextHash,
  folderLevels,
  renderPrompt,
  resolveAiDescription,
  type AiEffective,
  type AiSetting,
} from '@penmoss/core/ai-description';
import { displayTitle } from '@penmoss/core/titles';
import { folderPath } from '@penmoss/core/workspace';
import * as Y from '@y/y';
import {
  AI_DESCRIPTION_ATTR,
  META_DESCRIPTION,
  NOTE_META,
  readAiSetting,
  readDescription,
  readTitle,
} from './note';
import { frontmatterTags } from './tags';
import { bodyMarkdown, noteBodyForDisplay } from './markdown';
import { isDeleted } from './note';
import { readProperties } from './properties';
import { noteTags } from './tags';
import type { WorkspaceSnapshot } from './workspace';
import { serializeMarkdown } from '@penmoss/core';

const META_DESCRIPTION_OF = 'descriptionOf';
const META_DESCRIPTION_ASK = 'descriptionAsk';

export { readAiSetting, readDescription };

/** The stamp of the described text, `hand`, or null when the note has no stamp. */
export function readDescriptionOf(doc: Y.Doc): string | null {
  const value: unknown = doc.get(NOTE_META).getAttr(META_DESCRIPTION_OF);
  return typeof value === 'string' ? value : null;
}

/** Whether a hand edit waits for Keep Mine or Let Claude Update It. */
export function descriptionAsks(doc: Y.Doc): boolean {
  return doc.get(NOTE_META).getAttr(META_DESCRIPTION_ASK) === true;
}

/** Who wrote the description: AI Descriptions, a person or an agent, or nobody yet. */
export function descriptionAuthor(doc: Y.Doc): 'ai' | 'hand' | null {
  if (readDescription(doc) === null) return null;
  return readDescriptionOf(doc) === HAND_WRITTEN ? 'hand' : 'ai';
}

/** Sets the note's own value (Inherit removes it). */
export function setAiSetting(doc: Y.Doc, value: AiSetting, origin: unknown = null): void {
  const meta = doc.get(NOTE_META);
  if (readAiSetting(doc) === value) return;
  doc.transact(() => {
    if (value === 'inherit') meta.deleteAttr(AI_DESCRIPTION_ATTR);
    else meta.setAttr(AI_DESCRIPTION_ATTR, value);
  }, origin);
}

/**
 * Writes a description by hand (a person in the Metadata tab, or an agent): marked `hand`, so AI
 * Descriptions never overwrites it, and asking Keep Mine or Let Claude Update It when `ask` (the
 * note's effective value is On). An empty text clears the description.
 */
export function setHandDescription(
  doc: Y.Doc,
  text: string,
  options: { readonly ask?: boolean } = {},
  origin: unknown = null,
): void {
  const clean = text.replace(/\s+/g, ' ').trim();
  const meta = doc.get(NOTE_META);
  doc.transact(() => {
    if (clean === '') {
      meta.deleteAttr(META_DESCRIPTION);
      meta.deleteAttr(META_DESCRIPTION_OF);
      meta.deleteAttr(META_DESCRIPTION_ASK);
      return;
    }
    if (readDescription(doc) !== clean) meta.setAttr(META_DESCRIPTION, clean);
    meta.setAttr(META_DESCRIPTION_OF, HAND_WRITTEN);
    if (options.ask) meta.setAttr(META_DESCRIPTION_ASK, true);
  }, origin);
}

/** Writes AI Descriptions' answer, stamped with the hash of the text it describes (AD6). */
export function setAiDescription(
  doc: Y.Doc,
  text: string,
  hash: string,
  origin: unknown = null,
): void {
  const meta = doc.get(NOTE_META);
  doc.transact(() => {
    meta.setAttr(META_DESCRIPTION, text);
    meta.setAttr(META_DESCRIPTION_OF, hash);
    meta.deleteAttr(META_DESCRIPTION_ASK);
  }, origin);
}

/** Removes the description and its stamp (Clear). The note's value is kept. */
export function clearDescription(doc: Y.Doc, origin: unknown = null): void {
  const meta = doc.get(NOTE_META);
  doc.transact(() => {
    meta.deleteAttr(META_DESCRIPTION);
    meta.deleteAttr(META_DESCRIPTION_OF);
    meta.deleteAttr(META_DESCRIPTION_ASK);
  }, origin);
}

/**
 * Answers the hand-edit question (AD12): Keep Mine turns the note Off and keeps the text; Let
 * Claude Update It drops the `hand` mark so the next change (or Describe Now) describes it.
 */
export function answerDescriptionAsk(
  doc: Y.Doc,
  answer: 'keep' | 'update',
  origin: unknown = null,
): void {
  const meta = doc.get(NOTE_META);
  doc.transact(() => {
    meta.deleteAttr(META_DESCRIPTION_ASK);
    if (answer === 'keep') meta.setAttr(AI_DESCRIPTION_ATTR, 'off');
    else meta.deleteAttr(META_DESCRIPTION_OF);
  }, origin);
}

/**
 * The stamp of the note's text now: its title, frontmatter tags, body as markdown and, when it
 * has any, its properties (PEN-208; a note without them stamps as it did before them).
 */
export function noteTextHash(doc: Y.Doc): string {
  const body = serializeMarkdown({ frontmatter: null, doc: noteBodyForDisplay(doc) });
  const properties = readProperties(doc);
  const text = properties.length > 0 ? `${body}\n\u0000${JSON.stringify(properties)}` : body;
  return describedTextHash(readTitle(doc), frontmatterTags(doc), text);
}

/**
 * Whether the note's text differs from what its description describes: true when it has no
 * stamp; never for a description written by hand, which AI Descriptions leaves alone.
 */
export function needsDescription(doc: Y.Doc): boolean {
  const of = readDescriptionOf(doc);
  if (of === HAND_WRITTEN) return false;
  return of !== noteTextHash(doc);
}

// --- what the Mac's and Android's describers share (PEN-161) ---

/** What a describer reads of a notebook's tree. */
export type DescribeTree = Pick<WorkspaceSnapshot, 'notes' | 'folders'>;

/** What a describer says when the provider answers with nothing. */
export const NO_DESCRIPTION_ANSWER = 'The AI provider answered with no description.';

const folderOf = (tree: DescribeTree, noteId: string): string | null =>
  tree.notes.find((note) => note.id === noteId)?.folderId ?? null;

/** How a note's setting resolves (AD5): the note, its folders, the notebook, then the global one. */
export function noteAiEffective(
  tree: DescribeTree,
  noteId: string,
  doc: Y.Doc | null,
  notebook: { readonly name: string; readonly value: AiSetting },
  global: boolean,
): AiEffective {
  return resolveAiDescription({
    note: doc ? readAiSetting(doc) : 'inherit',
    folders: folderLevels(tree.folders, folderOf(tree, noteId)),
    notebook,
    global,
  });
}

/**
 * Why a note is not described now, or null when it is: in Trash, its setting Off, no text, a
 * description someone wrote (AD12), or one for the text as it is; `force` (Describe Now) only
 * passes the last two.
 */
export function describeSkip(
  doc: Y.Doc,
  on: boolean,
  force: boolean,
): 'deleted' | 'off' | 'empty' | 'hand' | 'described' | null {
  if (isDeleted(doc)) return 'deleted';
  if (!on) return 'off';
  if (bodyMarkdown(doc).trim() === '') return 'empty';
  if (!force && readDescriptionOf(doc) === HAND_WRITTEN) return 'hand';
  if (!force && !needsDescription(doc)) return 'described';
  return null;
}

/** The prompt `template` filled for a note: its title, text, tags, folder, notebook and today. */
export function descriptionPrompt(
  template: string,
  doc: Y.Doc,
  tree: DescribeTree,
  noteId: string,
  notebook: string,
  date: string,
): string {
  const folderId = folderOf(tree, noteId);
  const folder = folderId ? (folderPath(tree.folders, folderId) ?? '') : '';
  return renderPrompt(template, {
    title: displayTitle(readTitle(doc)),
    body: cutForPrompt(bodyMarkdown(doc)),
    tags: noteTags(doc)
      .map((tag) => `#${tag}`)
      .join(' '),
    folder: folder || 'the top level',
    notebook,
    description: readDescription(doc) ?? '',
    date,
  });
}
