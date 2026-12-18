/**
 * Templates and Note Composer on the phone (PEN-363, PEN-373): the messages between the app and
 * the note's page for a template put in at the caret (or into a new note), a plugin's questions
 * before it fills one, a folder's template, Extract to New Note… and the Links tab's Outgoing
 * Links. Kotlin's side is `ComposerBridge.kt`; `bridge-v1.json` holds an example of each.
 */
import { isRecord, isString } from './guards';
import type { NewNote } from './protocol-basics';

const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_TEMPLATE_CHARS = 200_000;
const MAX_TEXT = 2_000;
const MAX_TITLE = 500;
const MAX_LISTED = 500;

/** A template as the engine's `templateContent` gives it. */
export interface TemplatePayload {
  readonly title: string;
  readonly markdown: string;
  readonly tags: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
}

/** One template a folder template may be: its id, title and properties. */
interface FolderCandidate {
  readonly id: string;
  readonly title: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

type LeaveBehindWire = 'link' | 'embed' | 'nothing';

export type ComposerToEditor =
  /** Put this template in at the caret; `fresh`: the new note made from it (its title may name it). */
  | {
      readonly v: 1;
      readonly type: 'insertTemplate';
      readonly noteId: string;
      readonly template: TemplatePayload;
      readonly fresh: boolean;
    }
  /** A new note in `folder` (its path): the plugins that choose folder templates pick one. */
  | {
      readonly v: 1;
      readonly type: 'folderTemplate';
      readonly noteId: string;
      readonly folder: string;
      readonly templates: readonly FolderCandidate[];
    }
  /** The answers to `templateQuestions` `request`, by name; null: cancelled. */
  | {
      readonly v: 1;
      readonly type: 'templateAnswers';
      readonly noteId: string;
      readonly request: number;
      readonly answers: Readonly<Record<string, string>> | null;
    }
  /** Extract to New Note…: say what would be taken (`extract` back). */
  | { readonly v: 1; readonly type: 'extract'; readonly noteId: string }
  /** Take it, to a new note titled `title` in `folderId` (null: the top level), leaving `leave`. */
  | {
      readonly v: 1;
      readonly type: 'extractTo';
      readonly noteId: string;
      readonly request: number;
      readonly title: string;
      readonly folderId: string | null;
      readonly leave: LeaveBehindWire;
    }
  /** The Links tab: send the note's Outgoing Links, and again as it changes. */
  | { readonly v: 1; readonly type: 'outgoing'; readonly noteId: string }
  /** Outgoing Links' Link: every mention of `target` (a note id) becomes a link to it. */
  | {
      readonly v: 1;
      readonly type: 'linkMention';
      readonly noteId: string;
      readonly target: string;
    }
  /** Outgoing Links' Create: the note a link names is made, the links pointed at it, and opened. */
  | {
      readonly v: 1;
      readonly type: 'createLinked';
      readonly noteId: string;
      readonly title: string;
    };

export type ComposerFromEditor =
  /** Template… in the + sheet: the app shows its templates. */
  | { readonly v: 1; readonly type: 'pickTemplate'; readonly noteId: string }
  /** A plugin's questions before it fills a template (Templater's `{{prompt:…}}`). */
  | {
      readonly v: 1;
      readonly type: 'templateQuestions';
      readonly noteId: string;
      readonly request: number;
      readonly plugin: string;
      readonly questions: readonly {
        readonly name: string;
        readonly label: string;
        readonly value: string;
      }[];
    }
  /** The template a plugin chose for this new note (`folderTemplate`). */
  | {
      readonly v: 1;
      readonly type: 'templateWanted';
      readonly noteId: string;
      readonly templateId: string;
    }
  /** What Extract would take, titled `title`; both null when there is nothing to take. */
  | {
      readonly v: 1;
      readonly type: 'extract';
      readonly noteId: string;
      readonly request: number | null;
      readonly title: string | null;
    }
  /** The note Extract made, for the app to store in `folderId` (null: the top level). */
  | {
      readonly v: 1;
      readonly type: 'extracted';
      readonly noteId: string;
      readonly note: NewNote;
      readonly folderId: string | null;
    }
  /** The note's Outgoing Links: what it links to, and the notes it names without a link. */
  | {
      readonly v: 1;
      readonly type: 'outgoing';
      readonly noteId: string;
      readonly links: readonly { readonly noteId: string | null; readonly title: string }[];
      readonly mentions: readonly {
        readonly id: string;
        readonly title: string;
        readonly count: number;
      }[];
    };

export const COMPOSER_TO_EDITOR_TYPES: ReadonlySet<string> = new Set([
  'insertTemplate',
  'folderTemplate',
  'templateAnswers',
  'extract',
  'extractTo',
  'outgoing',
  'linkMention',
  'createLinked',
]);

const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;

const text = (value: unknown, most: number): string | null =>
  isString(value) && value.length <= most ? value : null;

function template(value: unknown): TemplatePayload | null {
  if (!isRecord(value)) return null;
  const title = text(value['title'], MAX_TITLE);
  const markdown = text(value['markdown'], MAX_TEMPLATE_CHARS);
  const tags = value['tags'];
  const properties = value['properties'];
  if (title === null || markdown === null || !isRecord(properties)) return null;
  if (!Array.isArray(tags) || !tags.every((tag) => isString(tag) && tag.length <= MAX_TITLE)) {
    return null;
  }
  return { title, markdown, tags: tags as string[], properties };
}

function candidates(value: unknown): FolderCandidate[] | null {
  if (!Array.isArray(value) || value.length > MAX_LISTED) return null;
  const out: FolderCandidate[] = [];
  for (const each of value) {
    if (!isRecord(each)) return null;
    const id = each['id'];
    const title = text(each['title'], MAX_TITLE);
    const properties = each['properties'] ?? {};
    if (!isString(id) || !NOTE_ID.test(id) || title === null || !isRecord(properties)) return null;
    out.push({ id, title, properties });
  }
  return out;
}

/** Reads one of these messages from the app (its type is one of COMPOSER_TO_EDITOR_TYPES). */
export function parseComposerMessage(
  value: Readonly<Record<string, unknown>>,
  noteId: string,
): ComposerToEditor | null {
  switch (value['type']) {
    case 'insertTemplate': {
      const read = template(value['template']);
      if (!read || typeof value['fresh'] !== 'boolean') return null;
      return { v: 1, type: 'insertTemplate', noteId, template: read, fresh: value['fresh'] };
    }
    case 'folderTemplate': {
      const folder = text(value['folder'], MAX_TEXT);
      const templates = candidates(value['templates']);
      if (folder === null || !templates) return null;
      return { v: 1, type: 'folderTemplate', noteId, folder, templates };
    }
    case 'templateAnswers': {
      const request = whole(value['request']);
      const raw = value['answers'];
      if (request === null) return null;
      if (raw === null) return { v: 1, type: 'templateAnswers', noteId, request, answers: null };
      if (!isRecord(raw)) return null;
      const answers: Record<string, string> = {};
      for (const [name, answer] of Object.entries(raw)) {
        const read = text(answer, MAX_TEXT);
        if (read === null) return null;
        answers[name] = read;
      }
      return { v: 1, type: 'templateAnswers', noteId, request, answers };
    }
    case 'extract':
      return { v: 1, type: 'extract', noteId };
    case 'extractTo': {
      const request = whole(value['request']);
      const title = text(value['title'], MAX_TITLE);
      const folderId = value['folderId'];
      const leave = value['leave'];
      if (request === null || title === null) return null;
      if (folderId !== null && !(isString(folderId) && folderId.length > 0)) return null;
      if (leave !== 'link' && leave !== 'embed' && leave !== 'nothing') return null;
      return { v: 1, type: 'extractTo', noteId, request, title, folderId, leave };
    }
    case 'outgoing':
      return { v: 1, type: 'outgoing', noteId };
    case 'linkMention': {
      const target = value['target'];
      if (!isString(target) || !NOTE_ID.test(target)) return null;
      return { v: 1, type: 'linkMention', noteId, target };
    }
    case 'createLinked': {
      const title = text(value['title'], MAX_TITLE);
      if (title === null || !title.trim()) return null;
      return { v: 1, type: 'createLinked', noteId, title };
    }
    default:
      return null;
  }
}
