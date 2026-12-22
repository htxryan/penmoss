/**
 * Templates and random-note selection for `LocalNotebook` (PEN-363, PEN-373).
 */
import type { TemplateQuestion } from '@penmoss/core/plugin-api';
import { folderAndBelow, pickRandomNote } from '@penmoss/core/random-note';
import { timeZoneOf } from '@penmoss/core/settings';
import {
  clockIn,
  fillNoteTemplate,
  findTemplate,
  hasPlaceholder,
  newNoteTitle,
  TEMPLATE_FOLDER_SETTING,
  templatesIn,
  type TemplateEntry,
} from '@penmoss/core/templates';
import { readProperties } from '@penmoss/model/properties';
import { mergeTemplateMeta, readTemplate } from '@penmoss/model/templates';
import { readWorkspace } from '@penmoss/model/workspace';
import { agentTemplateQuestions, fillForAgent } from '@penmoss/plugins/template-fills';
import type { NotebookOps } from '../ops';
import { LocalError, type NoteCatalog } from './catalog';
import type { CreateNoteInput, LocalEditReply, LocalNoteWrites } from './note-writes';
import type { LocalSettings } from './settings';

/** What can be a template, or a random note: a note, or a journal note; never a base or an item. */
const TEMPLATE_KINDS: ReadonlySet<string> = new Set(['note', 'daily', 'weekly']);

export class LocalTemplates {
  constructor(
    private readonly notes: NoteCatalog,
    private readonly ops: NotebookOps,
    private readonly settingsOf: LocalSettings,
    private readonly writes: LocalNoteWrites,
    private readonly clock: () => number,
  ) {}

  /** list_templates: the notes in the notebook's Templates folder and below, sorted. */
  templates(): { folderId: string | null; templates: TemplateEntry[] } {
    const setting = this.settingsOf.settings().settings[TEMPLATE_FOLDER_SETTING];
    const { folders, notes } = readWorkspace(this.ops.workspace);
    const folderId =
      typeof setting === 'string' && folders.some((folder) => folder.id === setting)
        ? setting
        : null;
    if (!folderId) return { folderId: null, templates: [] };
    const titles = new Map(
      this.notes
        .live()
        .filter((note) => TEMPLATE_KINDS.has(note.kind))
        .map((note) => [note.id, note.title.trim() || 'Untitled']),
    );
    return {
      folderId,
      templates: templatesIn(folderId, folders, notes, (id) => titles.get(id) ?? null),
    };
  }

  /**
   * A template as a phone fills it (PEN-363): its title, its text as markdown, its tags, and its
   * properties (by name).
   */
  templateContent(id: string): {
    id: string;
    title: string;
    markdown: string;
    tags: string[];
    properties: Record<string, unknown>;
  } {
    if (!this.templates().templates.some((template) => template.id === id)) {
      throw new LocalError(404, 'template_not_found', 'No such template');
    }
    const { doc } = this.notes.requireNote(id);
    const content = readTemplate(doc);
    const properties: Record<string, unknown> = {};
    for (const property of readProperties(doc)) properties[property.name] = property.value;
    return {
      id,
      title: content.title,
      markdown: content.markdown,
      tags: [...content.tags],
      properties,
    };
  }

  /** A template's questions (Templater's `{{prompt:…}}`), which create_note's `answers` answer. */
  templateQuestions(id: string): TemplateQuestion[] {
    return agentTemplateQuestions(readTemplate(this.notes.requireNote(id).doc).markdown);
  }

  /**
   * create_note's `template` (PEN-363): a new note from a template, filled as the apps fill it
   * ({{title}}, {{date}}, {{time}} and the rest, in the notebook's time zone, then Templater's,
   * its questions answered by `answers`), its tags and properties added (the call's own win), and
   * `markdown` after the template's text. `unanswered` names the questions left at their default.
   */
  createFromTemplate(
    template: string,
    input: CreateNoteInput,
    key: string | null = null,
    ttlMs: number | null = null,
    answers: Readonly<Record<string, string>> = {},
  ): { status: 200 | 201; reply: LocalEditReply; template: string; unanswered: string[] } {
    const found = findTemplate(this.templates().templates, template);
    if (!found) {
      throw new LocalError(
        404,
        'template_not_found',
        'No such template: list_templates gives the notebook\u2019s templates',
      );
    }
    const content = readTemplate(this.notes.requireNote(found.id).doc);
    const clock = clockIn(timeZoneOf(this.settingsOf.settings().settings), new Date(this.clock()));
    const title =
      input.title ??
      (hasPlaceholder(content.title)
        ? fillForAgent(newNoteTitle(content.title, { clock, title: '' }), clock, answers)
        : undefined);
    const filled = fillForAgent(
      fillNoteTemplate(content.markdown, { clock, title: title ?? '' }),
      clock,
      answers,
    );
    const unanswered = agentTemplateQuestions(`${content.title}\n${content.markdown}`)
      .map((question) => question.name)
      .filter((name) => answers[name] === undefined);
    const extra = input.markdown?.trim() ?? '';
    const made = this.writes.create(
      {
        ...input,
        title,
        markdown: extra ? (filled.trim() ? `${filled.trimEnd()}\n\n${extra}` : extra) : filled,
      },
      key,
      ttlMs,
    );
    if (made.status === 201) {
      const doc = this.ops.note(made.reply.id)!;
      mergeTemplateMeta(doc, { tags: content.tags, properties: content.properties });
      return {
        ...made,
        reply: { ...made.reply, baseVersion: this.notes.remember(made.reply.id, doc) },
        template: found.id,
        unanswered,
      };
    }
    return { ...made, template: found.id, unanswered };
  }

  /** random_note (PEN-373): any note, or one in a folder (and below) or with a tag (and below). */
  randomNote(
    input: {
      readonly folderId?: string | null;
      readonly tag?: string | null;
      /** The open note: another is picked while there is one (the apps' Open Random Note). */
      readonly except?: string | null;
    },
    random: () => number = Math.random,
  ): string | null {
    const { folders } = readWorkspace(this.ops.workspace);
    if (input.folderId && !this.notes.folder(input.folderId)) {
      throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    const candidates = this.notes
      .live()
      .filter((note) => TEMPLATE_KINDS.has(note.kind))
      .map((note) => ({ id: note.id, folderId: note.folderId, tags: note.tags }));
    return pickRandomNote(
      candidates,
      {
        folders: input.folderId ? folderAndBelow(input.folderId, folders) : null,
        tag: input.tag ?? null,
        except: input.except ?? null,
      },
      random,
    );
  }
}
