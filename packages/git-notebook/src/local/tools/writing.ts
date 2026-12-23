/**
 * Note-writing MCP tool specs: create, append, update section, replace text, properties, keys,
 * move, duplicate, copy, merge, trash, restore and attach file.
 */
import { MAX_ATTACHMENT_BYTES, sha256HexText } from '@penmoss/core/attachments';
import { isRecord } from '@penmoss/core/guards';
import { formatBytes } from '@penmoss/core/words';
import type { SectionMode } from '@penmoss/model/edit-engine';
import { LocalError } from '../catalog';
import { CREATE_RETRY_WINDOW_MS } from '../note-writes';
import { propertiesOp } from '../tool-args';
import { BASE_HINT } from './refusals';
import {
  BASE_VERSION,
  ID,
  MARKDOWN,
  TAGS,
  WRITE,
  edit,
  edited,
  object,
  pick,
  type Args,
  type ToolSpec,
} from './shared';

/** create_note's idempotency key: the agent's own, or one derived from the arguments (A135). */
async function createKey(args: Args): Promise<{ key: string; ttlMs: number | null }> {
  if (typeof args['idempotencyKey'] === 'string')
    return { key: args['idempotencyKey'], ttlMs: null };
  const canonical = JSON.stringify([
    args['title'] ?? null,
    args['markdown'] ?? '',
    args['tags'] ?? [],
    args['folderId'] ?? null,
    // Only when given, so a key made before properties (PEN-208) stays the same.
    ...(args['properties'] !== undefined ? [args['properties']] : []),
    ...(args['key'] !== undefined ? [{ key: args['key'] }] : []),
    ...(args['template'] !== undefined ? [{ template: args['template'] }] : []),
    ...(args['answers'] !== undefined ? [{ answers: args['answers'] }] : []),
  ]);
  const hex = (await sha256HexText(canonical)).slice(0, 32);
  return { key: `mcp-auto:${hex}`, ttlMs: CREATE_RETRY_WINDOW_MS };
}

/** The most answers create_note takes, and the longest answer (PEN-363). */
const MAX_ANSWERS = 20;
const MAX_ANSWER_CHARS = 2_000;

/** create_note's `answers`: each label to its text; refused when it is anything else. */
function answersOf(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  const entries = isRecord(value) ? Object.entries(value) : null;
  if (
    !entries ||
    entries.length > MAX_ANSWERS ||
    !entries.every(([, answer]) => typeof answer === 'string' && answer.length <= MAX_ANSWER_CHARS)
  ) {
    throw new LocalError(
      400,
      'invalid_request',
      `answers maps each question to its answer as text: at most ${MAX_ANSWERS}, each up to ${MAX_ANSWER_CHARS} characters`,
    );
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

export const WRITING_TOOLS: readonly ToolSpec[] = [
  {
    name: 'create_note',
    title: 'Create a note',
    description:
      'Create a note with a title, a markdown body, tags and custom properties, at the top level or in folderId. ' +
      'Returns its id and baseVersion. For today’s journal use get_daily_note instead. ' +
      'A call identical to one that made a note less than 10 minutes ago returns that note (created: false) rather than a copy, and leaves it where it is, so retrying after an error is safe; pass a different idempotencyKey to make a deliberate duplicate.',
    inputSchema: object({
      title: { type: 'string', maxLength: 500, description: 'The title.' },
      markdown: { ...MARKDOWN, description: `The body. ${MARKDOWN.description}` },
      tags: TAGS,
      properties: {
        type: 'object',
        description:
          'Custom properties, each name to its value (text, a number, true or false, a date as YYYY-MM-DD, or a list of text), as frontmatter fields such as status or rating.',
      },
      folderId: { type: 'string', maxLength: 80, description: 'A folder id from list_folder.' },
      template: {
        type: 'string',
        maxLength: 500,
        description:
          'Start from this template (an id or title from list_templates): its text filled in ({{title}}, {{date}}, {{time}} and the rest, and Templater\u2019s), tags and properties. markdown goes after its text; your title, tags and properties win. Without title, a template titled with placeholders names the note.',
      },
      answers: {
        type: 'object',
        description:
          'With template: the answers to its questions (the questions list_templates gives), each label to its answer as text (at most 20, each up to 2,000 characters). A question left out is its default, and the reply\u2019s unanswered names it.',
      },
      key: {
        type: 'string',
        maxLength: 32,
        description:
          'Explicit sequential key (e.g. PEN-342), overriding the folder counter; omit to auto-assign when the folder or an ancestor has a key counter.',
      },
      idempotencyKey: {
        type: 'string',
        maxLength: 200,
        description: 'Any unique text; a retry with the same key returns the same note.',
      },
    }),
    write: true,
    annotations: { ...WRITE, title: 'Create a note' },
    route: { folder: 'folderId' },
    handler: async (notebook, args) => {
      const { key, ttlMs } = await createKey(args);
      const input = {
        title: args['title'] as string | undefined,
        ...(args['key'] !== undefined ? { key: args['key'] as string | null } : {}),
        markdown: (args['markdown'] as string | undefined) ?? '',
        tags: (args['tags'] as string[] | undefined) ?? [],
        folderId: (args['folderId'] as string | undefined) ?? null,
        properties: args['properties'] as Record<string, unknown> | undefined,
      };
      // From a template (PEN-363): filled, its tags and properties added.
      if (typeof args['template'] === 'string') {
        const made = notebook.createFromTemplate(
          args['template'],
          input,
          key,
          ttlMs,
          answersOf(args['answers']),
        );
        return {
          data: {
            ...edited(made.reply).data,
            created: made.status === 201,
            templateId: made.template,
            ...(made.unanswered.length > 0 ? { unanswered: made.unanswered } : {}),
          },
        };
      }
      const made = notebook.create(input, key, ttlMs);
      return { data: { ...edited(made.reply).data, created: made.status === 201 } };
    },
  },
  {
    name: 'append_to_note',
    title: 'Append to a note',
    description:
      'Add markdown at the end of a note, or at the end of the section under heading (e.g. "Notes" or "## Notes"). ' +
      'Nothing already there is changed, so baseVersion is optional; pass it when you have it. Returns the new baseVersion.',
    inputSchema: object(
      {
        id: ID,
        markdown: MARKDOWN,
        heading: {
          type: 'string',
          maxLength: 500,
          description: 'Add at the end of this heading’s section instead of the end of the note.',
        },
        baseVersion: BASE_VERSION,
      },
      ['id', 'markdown'],
    ),
    write: true,
    annotations: { ...WRITE, title: 'Append to a note' },
    route: { note: true },
    handler: edit((args) => ({
      op: 'append',
      markdown: args['markdown'] as string,
      ...(args['heading'] !== undefined ? { heading: args['heading'] as string } : {}),
    })),
  },
  {
    name: 'update_section',
    title: 'Update a section',
    description:
      'Replace the content under a heading (the heading itself stays; subsections are part of the section), or insert at its start (mode "prepend") or end (mode "append"). ' +
      'Requires baseVersion from read_note: if a person changed that section since, the edit is refused with a conflict and the current text; ' +
      'then call read_note again and redo the edit on the current text. Edits elsewhere in the note never conflict. Returns the new baseVersion.',
    inputSchema: object(
      {
        id: ID,
        heading: {
          type: 'string',
          maxLength: 500,
          description:
            'The heading as read_note lists it, e.g. "Plans" or "## Plans"; its leading symbols (★, ?, …) may be left out.',
        },
        markdown: MARKDOWN,
        mode: {
          type: 'string',
          enum: ['replace', 'prepend', 'append'],
          description: 'replace (default), prepend or append.',
        },
        baseVersion: BASE_VERSION,
      },
      ['id', 'heading', 'markdown', 'baseVersion'],
    ),
    write: true,
    annotations: { ...WRITE, destructiveHint: true, title: 'Update a section' },
    hint: BASE_HINT,
    route: { note: true },
    handler: edit(
      (args) => ({
        op: 'section',
        heading: args['heading'] as string,
        markdown: args['markdown'] as string,
        mode: (args['mode'] as SectionMode | undefined) ?? 'replace',
      }),
      true,
    ),
  },
  {
    name: 'replace_text',
    title: 'Find and replace',
    description:
      'Replace text in a note’s body. find must occur exactly once unless all is true. ' +
      'By default find matches prose, or the raw markdown when it is only there (it holds a [[link]] or [text](address), as read_note gives them); scope "text" matches prose only, never link targets; "markdown" matches the raw markdown. ' +
      'Without baseVersion, find occurring exactly once is the check, so no read_note is needed first. With the baseVersion of read_note, search_notes, list_recent or list_folder, it is refused with a conflict if the lines around a match changed since; then call read_note again and retry. Returns the new baseVersion.',
    inputSchema: object(
      {
        id: ID,
        find: { type: 'string', description: 'The exact text to find.' },
        replace: { type: 'string', description: 'What to put in its place (markdown).' },
        all: { type: 'boolean', description: 'Replace every occurrence (default false).' },
        scope: {
          type: 'string',
          enum: ['text', 'markdown'],
          description: 'text (prose only) or markdown. Default: prose, else the markdown.',
        },
        baseVersion: BASE_VERSION,
      },
      ['id', 'find', 'replace'],
    ),
    write: true,
    annotations: { ...WRITE, destructiveHint: true, title: 'Find and replace' },
    hint: BASE_HINT,
    route: { note: true },
    handler: edit(
      (args) => ({
        op: 'replace',
        find: args['find'] as string,
        replace: args['replace'] as string,
        all: args['all'] === true,
        // Unset: prose, else the markdown when find is only there (PEN-282).
        ...(args['scope'] === undefined ? {} : { scope: args['scope'] as 'text' | 'markdown' }),
      }),
      // Without baseVersion, find matching exactly where it says is the guard (PEN-283).
      false,
    ),
  },
  {
    name: 'set_properties',
    title: 'Set properties',
    description:
      'Set a note’s title, replace its tag list (the tags in its properties; #tags written in the text stay), set its description: a sentence or two on what the note is about, which other agents read to choose notes (empty clears it), or set its custom properties: frontmatter fields such as status or rating, as in Obsidian. ' +
      'Use tag_note to add or remove single tags. baseVersion is optional: with it, the change is refused if what you set changed since you read it.',
    inputSchema: object(
      {
        id: ID,
        title: { type: 'string', maxLength: 500, description: 'The new title.' },
        tags: { ...TAGS, description: `The complete new tag list. ${TAGS.description}` },
        description: {
          type: 'string',
          maxLength: 600,
          description: 'The note’s new description, in a sentence or two; empty clears it.',
        },
        properties: {
          type: 'object',
          description:
            'Custom properties to set, each name to its value: text, a number, true or false, a date as YYYY-MM-DD, or a list of text. A select is one option as text, a multiselect a list of options (get_property_schema); a value that isn’t an option yet becomes one. null removes one; properties not named are left as they are. Names are up to 64 characters, without / or a line break, and can’t be id, key, title, description, created, updated, tags, type or ai-description.',
        },
        baseVersion: BASE_VERSION,
      },
      ['id'],
    ),
    write: true,
    annotations: { ...WRITE, destructiveHint: true, title: 'Set properties' },
    route: { note: true },
    handler: edit((args) =>
      propertiesOp(pick(args, ['title', 'tags', 'description', 'properties'])),
    ),
  },
  {
    name: 'set_note_key',
    title: 'Set a note’s key',
    description:
      'Set, clear or reassign a note’s sequential key (e.g. PEN-342). Pass key to set an explicit key (or null to clear it), or reassign: true to allocate the next unused key from the note’s folder counter (or the key’s prefix counter). Use this to resolve duplicate keys reported by list_key_conflicts.',
    inputSchema: object(
      {
        id: ID,
        key: {
          type: ['string', 'null'],
          description: 'The new key (e.g. PEN-342), or null to clear the note’s key.',
        },
        reassign: {
          type: 'boolean',
          description: 'true: assign the next unused key for the folder/prefix counter.',
        },
      },
      ['id'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Set a note’s key' },
    route: { note: true },
    handler: (notebook, args) => ({
      data: notebook.setNoteKey(args['id'] as string, {
        ...(args['key'] !== undefined ? { key: args['key'] as string | null } : {}),
        ...(args['reassign'] === true ? { reassign: true } : {}),
      }),
    }),
  },
  {
    name: 'move_note',
    title: 'Move a note',
    description:
      'Move a note into a folder (folderId from list_folder), or to the top level with folderId null. The note keeps its id and links.',
    several:
      'Move a note into a folder (folderId from list_folder), or to the top level with folderId null. The note keeps its id and links. ' +
      'A folder of another notebook, or toNotebook, moves it there: it becomes a new note with a new id (returned, with movedFrom), its key, comments, pictures and files go too, and the original goes to Trash.',
    inputSchema: object(
      {
        id: ID,
        folderId: {
          type: ['string', 'null'],
          description: 'The folder to move it to; null for the top level.',
        },
      },
      ['id', 'folderId'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Move a note' },
    route: { note: true },
    transfer: { what: 'note', into: 'folderId', move: true },
    handler: (notebook, args) => ({
      data: notebook.move(args['id'] as string, args['folderId'] as string | null),
    }),
  },
  {
    name: 'duplicate_note',
    title: 'Duplicate a note',
    description:
      'Make a copy of a note just after it in its folder, titled "<title> (copy)" (then "(copy 2)" and on), with its text and tags, as Duplicate in the app does. Comments stay with the original. Returns the copy’s id.',
    inputSchema: object({ id: ID }, ['id']),
    write: true,
    annotations: { ...WRITE, title: 'Duplicate a note' },
    route: { note: true },
    handler: (notebook, args) => {
      const made = notebook.duplicateNote(args['id'] as string);
      return { data: { ...made, shortId: notebook.refNamer()(made.id) } };
    },
  },
  {
    name: 'copy_note',
    title: 'Copy a note',
    description:
      'Copy a note into a folder (folderId from list_folder), or to the top level with folderId null or left out, as a new note with its own id: its text, title, tags and the pictures and files it shows. Comments stay with the original. ' +
      'Pass tags: false to leave its tags behind (a #tag in its text stays). Returns the copy’s id.',
    inputSchema: object(
      {
        id: ID,
        folderId: {
          type: ['string', 'null'],
          description: 'The folder to copy it into; null or left out for the top level.',
        },
        tags: { type: 'boolean', description: 'Copy its tags too (default true).' },
      },
      ['id'],
    ),
    write: true,
    annotations: { ...WRITE, title: 'Copy a note' },
    route: { note: true },
    transfer: { what: 'note', into: 'folderId', move: false },
    handler: async (notebook, args) => {
      const id = args['id'] as string;
      const folderId = (args['folderId'] as string | null | undefined) ?? null;
      const copied = await notebook.copyItems({ notes: [id] }, folderId, {
        tags: args['tags'] !== false,
      });
      const copy = copied.notes[id]!;
      return {
        data: {
          id: copy,
          shortId: notebook.refNamer()(copy),
          copiedFromId: id,
          folderId,
          ...(copied.missingFiles > 0 ? { missingFiles: copied.missingFiles } : {}),
        },
      };
    },
  },
  {
    name: 'merge_notes',
    title: 'Merge notes',
    description:
      'Merge a note into another, as Merge into Note does in the app: its text goes at the end of into (or the start, with place: "start"), its tags and properties join (into’s own win), every link to it points at into, and it goes to Trash (restore_note brings it back, without undoing the merge). Both must be in the same notebook. Returns into’s id, its new baseVersion and how many notes were relinked.',
    inputSchema: object(
      {
        id: { ...ID, description: 'The note to merge, which goes to Trash.' },
        into: { ...ID, description: 'The note it goes into.' },
        place: {
          type: 'string',
          enum: ['end', 'start'],
          description: 'Where its text goes in into: end (default) or start.',
        },
      },
      ['id', 'into'],
    ),
    write: true,
    annotations: { ...WRITE, destructiveHint: true, title: 'Merge notes' },
    route: { note: true },
    handler: (notebook, args) => {
      const into = notebook.noteIdOf(args['into'] as string);
      const merged = notebook.mergeNotes(
        args['id'] as string,
        into,
        args['place'] === 'start' ? 'start' : 'end',
      );
      return { data: { ...merged, shortId: notebook.refNamer()(merged.id) } };
    },
  },
  {
    name: 'trash_note',
    title: 'Move a note to Trash',
    description:
      'Move a note to Trash, as deleting it in the app does. The note keeps its content and leaves the folder tree; ' +
      'the user can restore it in the app, or you can with restore_note. Calling it for a note already in Trash changes nothing (alreadyInTrash: true). ' +
      'You cannot delete a note for good: only the user can, in the app.',
    inputSchema: object({ id: ID }, ['id']),
    write: true,
    annotations: {
      ...WRITE,
      destructiveHint: true,
      idempotentHint: true,
      title: 'Move a note to Trash',
    },
    route: { note: true },
    handler: (notebook, args) => ({ data: notebook.trash(args['id'] as string) }),
  },
  {
    name: 'restore_note',
    title: 'Restore a note from Trash',
    description:
      'Take a note out of Trash, back into the folder it was deleted from (the top level if that folder is gone). ' +
      'Calling it for a note not in Trash changes nothing (restored: false). Returns where the note is now.',
    inputSchema: object({ id: ID }, ['id']),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Restore a note from Trash' },
    route: { note: true },
    handler: (notebook, args) => ({ data: notebook.restore(args['id'] as string) }),
  },
  {
    name: 'attach_file',
    title: 'Attach a file or picture',
    description:
      'Store a file in this git notebook (committed under attachments/) and add it at the end of a note (or of the section under heading): a picture (PNG, JPEG, GIF, WebP, AVIF) shows in the note, any other file is a link. ' +
      `Send the file in base64 as data, at most ${formatBytes(MAX_ATTACHMENT_BYTES)} (file_too_large). Attaching the same file to a note that already has it changes nothing (added: false).`,
    several:
      'Store a file in the note’s notebook (committed under attachments/) and add it at the end of a note (or of the section under heading): a picture (PNG, JPEG, GIF, WebP, AVIF) shows in the note, any other file is a link. ' +
      `Send the file in base64 as data, at most ${formatBytes(MAX_ATTACHMENT_BYTES)} (file_too_large). Attaching the same file to a note that already has it changes nothing (added: false).`,
    inputSchema: object(
      {
        id: ID,
        name: {
          type: 'string',
          maxLength: 200,
          description: 'The file’s name, e.g. "plan.pdf".',
        },
        data: { type: 'string', description: 'The file’s bytes in base64.' },
        alt: {
          type: 'string',
          maxLength: 500,
          description: 'Words for a picture (its alt text).',
        },
        heading: { type: 'string', maxLength: 500, description: 'Add it under this heading.' },
      },
      ['id', 'name', 'data'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Attach a file or picture' },
    route: { note: true },
    handler: async (notebook, args) => ({
      data: await notebook.attach({
        id: args['id'] as string,
        name: args['name'] as string,
        data: args['data'] as string,
        ...(args['alt'] === undefined ? {} : { alt: args['alt'] as string }),
        ...(args['heading'] === undefined ? {} : { heading: args['heading'] as string }),
      }),
    }),
  },
];
