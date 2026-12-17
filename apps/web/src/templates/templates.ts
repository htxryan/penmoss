/**
 * Templates in the Mac app and the web (PEN-363): a notebook's templates, what one holds, and the
 * two things a person does with one: New Note from Template and Insert Template. Core fills the
 * placeholders; the Templater plugin, when it is on, fills its own after (`plugin-templates.ts`).
 */
import type { LinkResolver } from '@penmoss/core';
import { timeZoneOf } from '@penmoss/core/settings';
import {
  clockIn,
  fillNoteTemplate,
  folderPathOf,
  newNoteTitle,
  TEMPLATE_FOLDER_SETTING,
  templatesIn,
  type TemplateEntry,
} from '@penmoss/core/templates';
import type { TemplateContent } from '@penmoss/model/templates';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import type { AskQuestions } from '@penmoss/plugins';
import type { Source } from '../sources/registry';
import {
  choosesFolderTemplates,
  fillWithPlugins,
  folderTemplate,
  type FilledTemplate,
} from './plugin-templates';

export type { TemplateEntry };

/** The notebook's Templates folder (a folder id), or null when none is chosen or it has gone. */
export function templateFolderOf(source: Source): string | null {
  const id = source.workspace.settings()[TEMPLATE_FOLDER_SETTING];
  if (typeof id !== 'string' || !id) return null;
  const folders = source.workspace.getState().snapshot.folders;
  return folders.some((folder) => folder.id === id) ? id : null;
}

/** The notebook's templates, sorted; empty without a Templates folder. */
export function listTemplates(source: Source): TemplateEntry[] {
  const folderId = templateFolderOf(source);
  if (!folderId) return [];
  const { folders, notes } = source.workspace.getState().snapshot;
  const titles = new Map<string, string>();
  for (const entry of source.notes.list()) {
    // A base or a plugin's item is no template; a daily note can be one.
    if (entry.kind === undefined || entry.kind === 'note' || entry.kind === 'daily' || entry.kind === 'weekly') {
      titles.set(entry.id, entry.title.trim() || 'Untitled');
    }
  }
  return templatesIn(folderId, folders, notes, (id) => titles.get(id) ?? null);
}

/** What a template note holds now (its open copy's, else this device's). */
export async function readTemplateOf(source: Source, id: string): Promise<TemplateContent> {
  const state = await source.notes.stateOf(id);
  if (!state) throw new Error('That template isn’t on this device yet');
  const { readTemplate } = await import('@penmoss/model/templates');
  const replica = createYjs14Replica();
  try {
    replica.applyUpdate(state);
    return readTemplate(replica.doc);
  } finally {
    replica.destroy();
  }
}

/** Resolves links as the note's editor does: by title, alias or key, written by title. */
export function linkResolverOf(source: Source): LinkResolver {
  const titles = new Map<string, string>();
  const byName = new Map<string, string | null>();
  for (const entry of source.notes.list()) {
    if (entry.kind === 'base') continue;
    const title = entry.title.trim();
    titles.set(entry.id, title);
    const name = title.toLocaleLowerCase('en');
    // Two notes of one title: neither is meant.
    byName.set(name, byName.has(name) ? null : entry.id);
    if (entry.key) byName.set(entry.key.toLocaleLowerCase('en'), entry.id);
  }
  return {
    resolve: (target) => byName.get(target.trim().toLocaleLowerCase('en')) ?? null,
    linkText: (id) => titles.get(id) ?? null,
  };
}

/** The moment and title a template is filled with, in the notebook's time zone. */
function contextOf(source: Source, title: string) {
  return { clock: clockIn(timeZoneOf(source.workspace.settings())), title };
}

/**
 * A template filled for a note titled `title`: core's placeholders, then the plugins'. Null when
 * a plugin asked a question the person cancelled.
 */
export async function fillTemplateFor(
  source: Source,
  content: TemplateContent,
  title: string,
  folderId: string | null,
  ask: AskAnswers,
): Promise<FilledTemplate | null> {
  const context = contextOf(source, title);
  const core = fillNoteTemplate(content.markdown, context);
  const folder = folderId
    ? folderPathOf(folderId, source.workspace.getState().snapshot.folders)
    : '';
  return fillWithPlugins(source, { markdown: core, title, folder }, ask);
}

/** Asks the person a plugin's questions (Templater's `{{prompt:…}}`); null when cancelled. */
export type AskAnswers = AskQuestions;

/**
 * Makes a note from a template in `folderId` (PEN-363) and returns its id, or null when a
 * question was cancelled. It is titled from the template's title when that has a placeholder.
 */
export async function newNoteFromTemplate(
  source: Source,
  template: TemplateEntry,
  folderId: string | null,
  ask: AskAnswers,
): Promise<{ readonly id: string; readonly cursor: number | null } | null> {
  const content = await readTemplateOf(source, template.id);
  const title = newNoteTitle(content.title, contextOf(source, ''));
  const filled = await fillTemplateFor(source, content, title, folderId, ask);
  if (!filled) return null;
  // A `{{cursor}}` (Templater) takes the focus to the body; else an untitled note's title has it.
  const cursorAsked = filled.markdown.includes('\uE000');
  const id = source.notes.create(new Date(), {
    folderId,
    title,
    focus: title === '' && !cursorAsked,
  });
  source.workspace.registerNote(id, folderId);
  const { applyTemplateToNote } = await import('@penmoss/model/templates');
  let cursor: number | null = null;
  await source.notes.editNote(id, (doc) => {
    cursor = applyTemplateToNote(doc, filled.markdown, content, linkResolverOf(source)).cursor;
  });
  return { id, cursor };
}

/**
 * The body (a document's JSON) to put in at the caret of the note `noteId` (PEN-363), with the
 * template's tags and properties merged into that note (`body` null: it has no text). Null when a
 * question was cancelled.
 */
export async function templateToInsert(
  source: Source,
  template: TemplateEntry,
  noteId: string,
  ask: AskAnswers,
): Promise<{ readonly body: unknown } | null> {
  const content = await readTemplateOf(source, template.id);
  const title = source.notes.list().find((entry) => entry.id === noteId)?.title ?? '';
  const folderId =
    source.workspace.getState().snapshot.notes.find((entry) => entry.id === noteId)?.folderId ??
    null;
  const filled = await fillTemplateFor(source, content, title, folderId, ask);
  if (!filled) return null;
  const { mergeTemplateMeta, templateBody } = await import('@penmoss/model/templates');
  await source.notes.editNote(noteId, (doc) => {
    mergeTemplateMeta(doc, content);
  });
  return { body: templateBody(filled.markdown, linkResolverOf(source))?.toJSON() ?? null };
}

/**
 * The template a new note in `folderId` starts from, as a plugin that chooses folder templates
 * (Templater) answers; null when no plugin on does, there are no templates, or none is that
 * folder's (PEN-363).
 */
export async function folderTemplateFor(
  source: Source,
  folderId: string | null,
): Promise<string | null> {
  if (!choosesFolderTemplates(source)) return null;
  const templates = listTemplates(source);
  if (templates.length === 0) return null;
  const { folders } = source.workspace.getState().snapshot;
  const path = folderId ? (folderPathOf(folderId, folders) ?? '') : '';
  const properties = new Map(source.notes.list().map((entry) => [entry.id, entry.properties]));
  return folderTemplate(
    source,
    path,
    templates.map((template) => ({
      id: template.id,
      title: template.title,
      properties: (properties.get(template.id) ?? {}) as Readonly<Record<string, unknown>>,
    })),
  );
}
