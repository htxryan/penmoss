/**
 * The MCP tools' definitions (T25, A830): each tool's name, title, description for agents, the
 * JSON Schema of its arguments and its annotations, as the local server over a git notebook
 * (`penmoss mcp --notebook`, and the relay) advertises them. They kept the deleted server's names
 * and schemas, so an agent's tool calls still mean the same. Also the advice given with a refusal.
 */
import { PROPERTY_OPTION_COLOURS, PROPERTY_TYPES } from '@penmoss/core/properties';
import { SEARCH_MODES } from '@penmoss/core/search';
import { STATUS_FILTERS } from '@penmoss/model/comment-delivery';
import type { ObjectSchema, Schema } from './schema';
import { MAX_ATTACHMENT_BYTES } from '@penmoss/core/attachments';
import { capitalise, formatBytes } from '@penmoss/core/words';
import { MAX_MARKDOWN_BYTES } from '../notebook';

/** What a tool is, without what it does. */
export interface ToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: ObjectSchema;
  /** Changes notes: the server saves the clone after it and pushes soon (A825). */
  readonly write: boolean;
  readonly annotations: {
    readonly title?: string;
    readonly readOnlyHint: boolean;
    readonly destructiveHint?: boolean;
    readonly idempotentHint?: boolean;
    readonly openWorldHint: false;
  };
  /** Appended to an arguments error (what the agent should have sent). */
  readonly hint?: string;
  /** Its words where one server serves several notebooks (`withNotebookArgument`), when they differ. */
  readonly several?: string;
  /**
   * Which notebook a call runs on, for a tool the router's lists don't name (a plugin kind's,
   * PEN-296 T5): the note its `id` names, or the folder an argument names.
   */
  readonly route?: { readonly note: true } | { readonly folder: string };
}

// --- argument schemas ---

const ID: Schema = {
  type: 'string',
  maxLength: 80,
  description:
    'The note id (26 characters), its short id (e.g. K7QD-9HTF2CXA), or its sequential key (e.g. PEN-342), from search_notes, list_recent or list_folder.',
};
const FOLDER_ID: Schema = {
  type: 'string',
  maxLength: 80,
  description: 'The folder’s id, from list_folder.',
};
/** Where a folder tool's folder goes: `folderId`, which means the same in every tool (A-NEW). */
const INTO_FOLDER = (what: string): Schema => ({
  type: ['string', 'null'],
  description: `The folder ${what}; null for the top level.`,
});
const VERSION_ID: Schema = {
  type: 'integer',
  minimum: 1,
  description: 'A version id from get_history.',
};
const BASE_VERSION: Schema = {
  type: 'integer',
  minimum: 1,
  description:
    'The baseVersion your last read_note (or last edit of this note) returned: the version your edit is based on.',
};
const MARKDOWN: Schema = {
  type: 'string',
  description:
    'Markdown (CommonMark plus GFM tables and task lists). [[Note title]] links to another note.',
};
const TAGS: Schema = {
  type: 'array',
  maxItems: 100,
  items: { type: 'string', maxLength: 200 },
  description: 'Tag names without #, e.g. ["homelab", "projects/garden"] (nested with /).',
};

const object = (
  properties: Record<string, Schema>,
  required: readonly string[] = [],
): ObjectSchema => ({
  type: 'object',
  properties,
  ...(required.length > 0 ? { required } : {}),
  additionalProperties: false,
});

const READ = { readOnlyHint: true, openWorldHint: false } as const;

/** Every reading tool's pull (A1784): the agent asks for the newest notes once a turn. */
const PULL: Schema = {
  type: 'boolean',
  description:
    'true: pull from the remote first, for changes made on other devices. Pass it on your first call of a turn, not on every call.',
};

/** The tools, each reading one taking `pull`. */
const withPull = (tools: readonly ToolDefinition[]): readonly ToolDefinition[] =>
  tools.map((tool) =>
    tool.annotations.readOnlyHint
      ? {
          ...tool,
          inputSchema: {
            ...tool.inputSchema,
            properties: { ...tool.inputSchema.properties, pull: PULL },
          },
        }
      : tool,
  );
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const BASE_HINT =
  'Call read_note first and pass the baseVersion it returns (or the baseVersion your previous edit of this note returned).';

// --- advice ---

const NO_VERSION = 'Call get_history without versionId to list the note’s versions.';

/** The refusal codes, as advice for an agent in a git notebook's terms. */
const ADVICE: Readonly<Record<string, string>> = {
  not_found:
    'No note with this id in this git notebook. Find ids with search_notes, list_recent or list_folder.',
  base_required: BASE_HINT,
  base_unknown:
    'That baseVersion is too old or unknown. Call read_note again, check the text, and retry with the new baseVersion.',
  in_trash:
    'The note is in Trash. Restore it with restore_note first; it cannot be changed until then.',
  folder_not_found: 'Find folder ids with list_folder.',
  unknown_properties:
    'Those are Penmoss’s own fields. Set title, tags and description by name, and anything else as a custom property.',
  invalid_property: 'Fix the property’s name or value as the message says, then retry.',
  text_not_found: 'Call read_note to see the exact text; find must match it exactly.',
  text_ambiguous:
    'Make find longer so it occurs once, or set all: true to replace every occurrence.',
  too_large: `Send at most ${formatBytes(MAX_MARKDOWN_BYTES)} of markdown per call; split a long edit into several appends.`,
  offset_past_end: 'Pass the nextOffset a previous read_note returned, or leave offset out.',
  folder_changed:
    'Someone renamed the folder since you saw it: call list_folder again, then retry with its current name as expectedName.',
  folder_moved:
    'Someone moved the folder since you saw it: call list_folder again, then retry with its current parent as expectedParentId.',
  folder_cycle: 'Choose a parent outside the folder you are moving.',
  setting_changed: 'Call get_settings again, then retry with the values it gives as base.',
  invalid_setting:
    'Call get_settings to see this notebook’s settings: timeZone, template.daily and template.weekly. An icon is lucide:<name> or one character.',
  version_not_found: NO_VERSION,
  not_in_note:
    'Pass a path the note links to, exactly as read_note shows it (attachments/<hash>.<ext>).',
  attachment_missing:
    'The note links to it, but this copy of the notebook does not have it yet: the app that added it may not have pushed it. Try again shortly, or ask the user to keep the note open there until it syncs.',
  file_too_large: `Send a file of at most ${formatBytes(MAX_ATTACHMENT_BYTES)}: larger files do not go into a git notebook.`,
  tag_exists:
    'Check with list_tags that merging the two tags is what the user wants, then call rename_tag again with merge: true.',
  setting_not_allowed:
    "A git notebook keeps only its time zone, its daily and weekly templates, its Templates folder, its badge, its AI Descriptions value, the icons on its notes, folders and tags, its graph's view and its plugins' settings (timeZone, template.daily, template.weekly, template.folder, badge.*, ai.description, icon.note.<id>, icon.folder.<id>, icon.tag.<name>, graph.view, plugin.<plugin id> as JSON text).",
  // The base tools' (PEN-272).
  is_base: 'That is a base: read it with read_base or query_base, change it with update_base.',
  is_item: "That is a plugin's item, such as a page: read and change it with its own tools.",
  // A plugin kind's tools' (PEN-296 T5).
  wrong_kind: 'Find the item with search_notes or list_folder, and use the tools of its kind.',
  file_not_found: 'Read the item with its read_ tool to see its files and their paths.',
  file_exists: 'Pick another path, or delete that file first.',
  bad_path:
    'Use a relative path such as index.html or js/app.js, with no part starting with a dot.',
  too_many_files: 'Remove files the item no longer needs first.',
  too_much_text: 'Keep the item’s text files smaller: put large data in fewer, smaller files.',
  kind_not_here: 'The plugin is not on in that notebook: make it in a notebook where it is.',
  not_a_base: 'Find bases with list_bases.',
  view_not_found: 'Call read_base to see the base’s views by name.',
  invalid_change: 'Fix the change as the message says (read_base shows the base), then retry.',
  last_view: 'Add another view first, or change this one.',
  invalid_base:
    'Fix the YAML as the message says: a .base file as read_base gives it, with at least one view and every view’s name different.',
  no_views: 'Add a view with update_base (an addView change).',
  // The comment tools' (A775, A1064).
  thread_not_found:
    'Call list_comment_threads with the note id (status "all" includes resolved threads).',
  comment_not_found: 'Call read_comment_thread to see the thread’s comments and their ids.',
  quote_not_found:
    'Call read_note and copy a short passage exactly as written (one sentence works best).',
  occurrence_not_found: 'Pass an occurrence from 1 up to the number of times the text occurs.',
  too_many_threads: 'Reply in an existing thread instead.',
  too_many_comments: 'Start a new thread instead.',
  agent_not_allowed: 'The user does this in the app.',
  not_your_comment: 'Reply in the thread instead.',
  // Only without meaning (A1156): hybrid is then words alone.
  semantic_unavailable: 'Search with mode "full-text" (or "hybrid", which is the same here).',
  ambiguous_key:
    'More than one live note shares this key: call list_key_conflicts to see them, pass a note’s 26-character id or short id, or reassign one with set_note_key.',
  no_key_counter:
    'Neither this note’s folder nor any ancestor has a key counter: configure one with set_folder_keys first, or pass an explicit key.',
  invalid_key:
    'A note key is PREFIX-NUMBER, where PREFIX is 1–12 uppercase letters or digits starting with a letter and NUMBER is a positive integer (e.g. PEN-342).',
  invalid_prefix:
    'A key prefix is 1–12 uppercase letters or digits starting with a letter (e.g. PEN, ADR, DOC).',
};

/** The advice for one refusal code, when there is some. */
export function adviceFor(code: string): string | undefined {
  return Object.hasOwn(ADVICE, code) ? ADVICE[code] : undefined;
}

/**
 * What to do about a 409 conflict, naming who changed the part when the note
 * knows (A176): another device or agent, the agent's own later edit, or
 * neither ("This part changed…"). Never "someone else" for the agent's own edit.
 */
function conflictAdvice(details: Record<string, unknown>): string {
  const others = Array.isArray(details['changedBy'])
    ? (details['changedBy'] as unknown[]).filter((each): each is string => typeof each === 'string')
    : [];
  const you = details['changedByYou'] === true;
  const redo =
    'call read_note again, then redo your edit on the current text with the new baseVersion.';
  if (others.length > 0) {
    const names =
      others.length === 1 ? others[0]! : `${others.slice(0, -1).join(', ')} and ${others.at(-1)!}`;
    return (
      `${names}${you ? ' (and your own later edit)' : ''} changed this part of the note after your baseVersion. ` +
      `Do not overwrite that change blindly: ${redo}`
    );
  }
  if (you) {
    return (
      'Your own later edit changed this part of the note after this baseVersion: you passed an older one. ' +
      `Use the baseVersion your last edit returned, or ${redo}`
    );
  }
  return `This part changed after your baseVersion. ${capitalise(redo)}`;
}

/**
 * A refusal (a `LocalError`'s `{ code, message, details }`) as tool error text: what went wrong
 * and what to do next, so an agent can correct itself.
 */
export function describeRefusal(error: {
  readonly code?: string;
  readonly message?: string;
  readonly details?: Record<string, unknown>;
}): string {
  const code = error.code ?? 'error';
  const lines = [`${error.message ?? 'The request failed'} (${code}).`];
  const details = error.details ?? {};
  if (code === 'conflict') {
    lines.push(conflictAdvice(details));
    if (typeof details['current'] === 'string') {
      lines.push(
        `Current text of ${typeof details['target'] === 'string' ? details['target'] : 'the target'}:\n${details['current']}`,
      );
    }
  } else if (code === 'heading_not_found' || code === 'heading_ambiguous') {
    const headings = Array.isArray(details['headings']) ? (details['headings'] as string[]) : [];
    lines.push(
      headings.length > 0
        ? `The note's headings: ${headings.join(' | ')}. Name one exactly (e.g. "## Plans" to pick a level).`
        : 'The note has no headings: use append_to_note without a heading.',
    );
  } else {
    const advice = adviceFor(code);
    if (advice) lines.push(advice);
  }
  return lines.join('\n');
}

// --- the tools ---

/** Every tool but the comment tools (`commentToolDefinitions`: the local MCP's only, A1064), in list order. */
/** search_notes where the notebook has meaning (A1156): hybrid fuses words with meaning. */
const MEANING_SEARCH_TAIL =
  'by their words and their meaning: "hybrid" (the default) finds notes that use your words and notes about what you mean in other words, ' +
  '"semantic" by meaning alone, and "full-text" by words exactly ("a phrase", prefix*, -excluded, title:word). ' +
  'Operators narrow it (PEN-378): path:, file:, tag:, line:(…), block:(…), section:(…), task:, task-todo:, task-done:, [property] or [property:value], /regex/, -operator to exclude; a query of operators alone lists the notes they pass. matchCase: true matches words and operator terms as cased. ' +
  'Filter by folderId (with its subfolders), tag (with nested tags) and updated time. ' +
  'A query that is a note id, short id (3K4S-YQ8NGC5M, or its last 8 characters), or sequential key (PEN-342) finds that note first. ' +
  'Results give each note id, title, a snippet with matches in **bold**, the heading of the passage that matched, tags, its description when it has one, when it was last updated, its baseVersion and foundBy; ' +
  'while the notebook is still being indexed a notice says how many notes meaning covers so far. Call read_note for the full text.';

/** search_notes where the notebook has no meaning search. */
const WORD_SEARCH_TAIL =
  'by their words: "full-text" matches words exactly ("a phrase", prefix*, -excluded, title:word); ' +
  '"hybrid" (the default) is the same here, since a git notebook has no meaning search, and "semantic" is refused. ' +
  'Operators narrow it (PEN-378): path:, file:, tag:, line:(…), block:(…), section:(…), task:, task-todo:, task-done:, [property] or [property:value], /regex/, -operator to exclude; a query of operators alone lists the notes they pass. matchCase: true matches words and operator terms as cased. ' +
  'Filter by folderId (with its subfolders), tag (with nested tags) and updated time. ' +
  'A query that is a note id, short id (3K4S-YQ8NGC5M, or its last 8 characters), or sequential key (PEN-342) finds that note first. ' +
  'Results give each note id, title, a snippet with matches in **bold**, tags, its description when it has one, when it was last updated and its baseVersion; call read_note for the full text.';

/** The tools, with search_notes in its words for a notebook with meaning or without. */
export function toolDefinitions(meaning = false): readonly ToolDefinition[] {
  return withPull([
    {
      name: 'search_notes',
      title: 'Search notes',
      description: `Search the notes of this git notebook ${meaning ? MEANING_SEARCH_TAIL : WORD_SEARCH_TAIL}`,
      several: `Search the notes of every notebook here (pass notebook for one) ${meaning ? MEANING_SEARCH_TAIL : WORD_SEARCH_TAIL}`,
      inputSchema: object(
        {
          query: { type: 'string', maxLength: 500, description: 'What to look for.' },
          mode: {
            type: 'string',
            enum: SEARCH_MODES,
            description: 'hybrid (default), full-text or semantic.',
          },
          folderId: { type: 'string', maxLength: 80, description: 'Only notes in this folder.' },
          tag: { type: 'string', maxLength: 200, description: 'Only notes with this tag.' },
          matchCase: {
            type: 'boolean',
            description: 'Match words and operator terms as cased (false).',
          },
          updatedAfter: {
            type: 'string',
            description: 'Only notes edited after this ISO 8601 date or time, e.g. 2026-10-01.',
          },
          updatedBefore: {
            type: 'string',
            description: 'Only notes edited before this ISO 8601 date or time.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 50,
            description: 'At most this many (10).',
          },
        },
        ['query'],
      ),
      write: false,
      annotations: { ...READ, title: 'Search notes' },
    },
    {
      name: 'read_note',
      title: 'Read a note',
      description:
        'Read a note: its title, tags, headings and markdown body, its baseVersion, and when it last changed (updatedAt). ' +
        'A reference the user copied in Penmoss passes asOf: when this copy of the notebook is older than that, the server pulls it from its remote and waits a few seconds for the note to catch up, and says so if it does not. ' +
        'Keep the baseVersion: every edit tool takes it, and update_section and replace_text require it, so an edit only goes ahead if the part you change is still as you read it. ' +
        'Read again before editing if some time has passed. ' +
        'A long body comes in parts of about 60 KB: when truncated is true, call again with offset set to nextOffset, or read just one section with heading. ' +
        'A line may start with symbols, each a glyph and a space after any list marker, checkbox or heading hashes (★ important, ? question, ! follow-up, 💡 idea, → next): plain text the apps draw in the margin; write one the same way to mark a line.',
      inputSchema: object(
        {
          id: ID,
          heading: {
            type: 'string',
            maxLength: 500,
            description: 'Read only the section under this heading (e.g. "Plans" or "## Plans").',
          },
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'Start here: the nextOffset of the previous part of a long note.',
          },
          asOf: {
            type: 'string',
            maxLength: 40,
            description:
              'When the note last changed as the user saw it (ISO 8601), from a copied reference: read it at least as new as that.',
          },
        },
        ['id'],
      ),
      write: false,
      annotations: { ...READ, title: 'Read a note' },
    },
    {
      name: 'read_attachment',
      title: 'Read a picture or file in a note',
      description:
        'See a picture, or read a file, that a note links to (PEN-280): pass the note and the path read_note shows, e.g. attachments/<hash>.png from ![…](attachments/<hash>.png). ' +
        'A PNG, JPEG, GIF or WebP picture comes back as an image you can look at, scaled down when it is larger than 2576 pixels on the long edge or 3.75 megapixels; pass region to see a part of it at full resolution. ' +
        'A text file (.md, .txt, .csv, .json and the like) comes back as its text; any other file as its type and size. ' +
        'Only files the note links to. Never look for them on disk: this is how to see them.',
      inputSchema: object(
        {
          id: ID,
          path: {
            type: 'string',
            maxLength: 300,
            description: 'The path in the note’s markdown, e.g. attachments/<hash>.png.',
          },
          region: {
            type: 'array',
            maxItems: 4,
            items: { type: 'integer', minimum: 0, maximum: 100 },
            description:
              'Only this part of a picture, at full resolution: [left, top, right, bottom] in percent of its width and height, e.g. [50, 0, 100, 50] for the top-right quarter.',
          },
        },
        ['id', 'path'],
      ),
      write: false,
      annotations: { ...READ, title: 'Read a picture or file in a note' },
    },
    {
      name: 'list_folder',
      title: 'List a folder',
      description:
        'List the folders and notes in a folder, in the order the app shows them. ' +
        'Give folderId, or path (folder names from the top, e.g. "Journal/2026"), or neither for the top level. ' +
        'Folder ids are what create_note, move_note and search_notes take. ' +
        'A base (a saved view over notes, kind "base") is listed with its folder’s notes; read and change it with read_base, query_base and update_base.',
      inputSchema: object({
        folderId: { type: 'string', maxLength: 80, description: 'The folder id.' },
        path: {
          type: 'string',
          maxLength: 1000,
          description: 'The folder path, e.g. "Projects/Garden".',
        },
      }),
      write: false,
      annotations: { ...READ, title: 'List a folder' },
    },
    {
      name: 'list_tags',
      title: 'List tags',
      description:
        'Without tag: every tag with how many notes have it, and its description when the user wrote one (what the tag means). With tag: the notes that have it or a tag nested under it (newest first, at most 200; truncated: true when there are more).',
      inputSchema: object({
        tag: { type: 'string', maxLength: 200, description: 'A tag, without #.' },
      }),
      write: false,
      annotations: { ...READ, title: 'List tags' },
    },
    {
      name: 'describe_tags',
      title: 'Describe tags',
      description:
        "What tags mean, in the user's words: each tag with its description (null when they wrote none), how many notes have it or a tag nested under it, and the descriptions of the tags above it (ancestors, outermost first) as context. " +
        'A parent tag does not describe its children: each has its own. Without tags: every tag. With tags: those, and the tags nested under each. ' +
        'Read it before choosing tags for a note, or to understand what a tag in a search or a note is for.',
      inputSchema: object({
        tags: {
          type: 'array',
          maxItems: 100,
          items: { type: 'string', maxLength: 200 },
          description:
            'Tags, without #, e.g. ["project/penmoss"]; a parent includes its nested tags.',
        },
      }),
      write: false,
      annotations: { ...READ, title: 'Describe tags' },
    },
    {
      name: 'get_backlinks',
      title: 'Get backlinks',
      description:
        'The notes that link to a note ([[its title]]), with the heading of each link, and the notes that mention its title without linking.',
      inputSchema: object({ id: ID }, ['id']),
      write: false,
      annotations: { ...READ, title: 'Get backlinks' },
    },
    {
      name: 'list_recent',
      title: 'List recent notes',
      description:
        'The most recently edited notes, newest first, with their tags and a short excerpt. Daily and weekly journal notes have kind "daily" or "weekly".',
      inputSchema: object({
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'At most this many (20).',
        },
      }),
      write: false,
      annotations: { ...READ, title: 'List recent notes' },
    },
    {
      name: 'list_key_conflicts',
      title: 'List key conflicts',
      description:
        'List every duplicate sequential key shared by two or more live notes (from offline or concurrent edits), with the conflicting notes’ ids, titles and folders. Resolve a conflict with set_note_key (reassign: true or an explicit key).',
      inputSchema: object({}),
      write: false,
      annotations: { ...READ, title: 'List key conflicts' },
    },
    {
      name: 'get_history',
      title: 'Get note history',
      description:
        'A note’s saved versions, newest first: when, by whom (devices and agents by name) and what changed. ' +
        'With versionId: that version’s markdown and the lines it added (+) and removed (−). The user can restore or revert versions in the app.',
      inputSchema: object(
        {
          id: ID,
          versionId: { type: 'integer', minimum: 1, description: 'A version id from the list.' },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 100,
            description: 'At most this many (20).',
          },
        },
        ['id'],
      ),
      write: false,
      annotations: { ...READ, title: 'Get note history' },
    },
    {
      name: 'get_daily_note',
      title: 'Get the daily note',
      description:
        'Get today’s daily note, creating it from the user’s template if no device has yet, exactly as the apps do: ' +
        '“today” is in the user’s time zone setting, and the note is filed under Journal. ' +
        'date (YYYY-MM-DD) picks another day; period "weekly" gives the weekly note of the week holding that day. ' +
        'Returns the note like read_note (with its baseVersion and headings); add to it with append_to_note, optionally under one of its headings.',
      inputSchema: object({
        date: {
          type: 'string',
          maxLength: 10,
          description: 'A day as YYYY-MM-DD; today (in the user’s time zone) if omitted.',
        },
        period: {
          type: 'string',
          enum: ['daily', 'weekly'],
          description: 'daily (default) or weekly.',
        },
      }),
      write: false,
      annotations: { ...WRITE, idempotentHint: true, title: 'Get the daily note' },
    },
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
    },
    {
      name: 'list_templates',
      title: 'List templates',
      description:
        'The notebook’s templates: each note in its Templates folder (set in Settings → Templates) and the folders below it, with its id, title, subfolder and the questions it asks (Templater’s {{prompt:…}}, each with its default). Pass one to create_note as template, and the questions’ answers as answers. folderId is null when no Templates folder is set.',
      inputSchema: object({}),
      write: false,
      annotations: { ...READ, title: 'List templates' },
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
    },
    {
      name: 'move_note',
      title: 'Move a note',
      description:
        'Move a note into a folder (folderId from list_folder), or to the top level with folderId null. The note keeps its id and links.',
      several:
        'Move a note into a folder (folderId from list_folder), or to the top level with folderId null. The note keeps its id and links. ' +
        'A folder of another notebook, or toNotebook, moves it there: it becomes a new note with a new id (returned, with movedFrom), its pictures and files go too, and the original goes to Trash.',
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
    },
    {
      name: 'duplicate_note',
      title: 'Duplicate a note',
      description:
        'Make a copy of a note just after it in its folder, titled "<title> (copy)" (then "(copy 2)" and on), with its text and tags, as Duplicate in the app does. Comments stay with the original. Returns the copy’s id.',
      inputSchema: object({ id: ID }, ['id']),
      write: true,
      annotations: { ...WRITE, title: 'Duplicate a note' },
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
    },
    {
      name: 'random_note',
      title: 'Pick a random note',
      description:
        'A note picked at random, as Open Random Note does in the app: from the whole notebook, or a folder and its subfolders (folderId), or the notes with a tag or one nested under it (tag). Returns its id, title and description (read it with read_note), or note: null when none matches.',
      inputSchema: object({
        folderId: { type: 'string', maxLength: 80, description: 'A folder id from list_folder.' },
        tag: { type: 'string', maxLength: 200, description: 'A tag, without #.' },
      }),
      write: false,
      annotations: { ...READ, idempotentHint: false, title: 'Pick a random note' },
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
    },
    // --- folders (T42, A567) ---
    {
      name: 'create_folder',
      title: 'Create a folder',
      description:
        'Create a folder named name, inside folderId or folderPath (e.g. "Projects/Garden"; from list_folder), or at the top level if neither is given. ' +
        'If a folder of that name (ignoring case) is already there, returns it (created: false) instead of making a second, so retrying is safe. ' +
        'Make nested folders one level at a time. Returns its id.',
      inputSchema: object(
        {
          name: { type: 'string', maxLength: 200, description: 'The folder’s name; no /.' },
          folderId: {
            type: 'string',
            maxLength: 80,
            description: 'The folder to make it in, by its id.',
          },
          folderPath: {
            type: 'string',
            maxLength: 1000,
            description:
              'The folder to make it in, by its path, e.g. "Projects/Garden" (instead of folderId).',
          },
        },
        ['name'],
      ),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Create a folder' },
    },
    {
      name: 'rename_folder',
      title: 'Rename a folder',
      description:
        'Rename a folder (id). Pass expectedName (the name you saw in list_folder) to be refused with folder_changed if someone renamed it since. Its notes and subfolders stay in it.',
      inputSchema: object(
        {
          id: FOLDER_ID,
          name: { type: 'string', maxLength: 200, description: 'The new name.' },
          expectedName: { type: 'string', maxLength: 200, description: 'The name you saw.' },
        },
        ['id', 'name'],
      ),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Rename a folder' },
    },
    {
      name: 'move_folder',
      title: 'Move or reorder a folder',
      description:
        'Move a folder (id, with everything in it) into folderId, or to the top level with folderId null; or reorder it among its siblings with before or after (a sibling folder’s id). ' +
        'Pass expectedFolderId (where you saw it) to be refused with folder_moved if it moved since. A folder cannot move into itself or one of its subfolders.',
      several:
        'Move a folder (id, with everything in it) into folderId, or to the top level with folderId null; or reorder it among its siblings with before or after (a sibling folder’s id). ' +
        'Pass expectedFolderId (where you saw it) to be refused with folder_moved if it moved since. A folder cannot move into itself or one of its subfolders. ' +
        'A folderId of another notebook, or toNotebook, moves it there with everything in it: its notes become new notes with new ids, and the originals go to Trash.',
      inputSchema: object(
        {
          id: FOLDER_ID,
          folderId: INTO_FOLDER('to move it into'),
          expectedFolderId: INTO_FOLDER('you saw it in'),
          before: {
            type: 'string',
            maxLength: 80,
            description: 'Put it just before this sibling folder.',
          },
          after: {
            type: 'string',
            maxLength: 80,
            description: 'Put it just after this sibling folder.',
          },
        },
        ['id'],
      ),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Move or reorder a folder' },
    },
    {
      name: 'copy_folder',
      title: 'Copy a folder',
      description:
        'Copy a folder (id) with everything in it into folderId, or to the top level with folderId null or left out: its subfolders, and each note as a new note with its own id, links between the copied notes pointing at the copies. Notes in Trash stay behind. ' +
        'Pass tags: false to leave the notes’ tags behind. Returns the copy’s id, the folderId it is in, and how many notes and folders were copied.',
      inputSchema: object(
        {
          id: FOLDER_ID,
          folderId: INTO_FOLDER('to copy it into (or left out)'),
          tags: { type: 'boolean', description: 'Copy the notes’ tags too (default true).' },
        },
        ['id'],
      ),
      write: true,
      annotations: { ...WRITE, title: 'Copy a folder' },
    },
    {
      name: 'set_folder_sort',
      title: 'Set a folder’s sort order',
      description:
        'How a folder lists its notes and subfolders in the apps: manual (your order), alpha (A–Z) or modified (latest first). folderId null is the top level.',
      inputSchema: object(
        {
          folderId: {
            type: ['string', 'null'],
            description: 'The folder; null for the top level.',
          },
          sortMode: {
            type: 'string',
            enum: ['manual', 'alpha', 'modified'],
            description: 'The order.',
          },
        },
        ['folderId', 'sortMode'],
      ),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Set a folder’s sort order' },
    },
    {
      name: 'set_folder_keys',
      title: 'Configure a folder’s key counter',
      description:
        'Turn on, update or turn off auto-incrementing sequential keys (e.g. PEN-1, PEN-2, …) for notes created in a folder and its subfolders. Pass prefix (1–10 uppercase letters/digits starting with a letter) to enable, or null to disable. floor sets a minimum next-1 counter floor; inherit controls whether subfolders inherit the counter (default true).',
      inputSchema: object(
        {
          folderId: FOLDER_ID,
          prefix: {
            type: ['string', 'null'],
            description:
              'The key prefix (e.g. "PEN"), or null to turn off auto-keys on this folder.',
          },
          floor: {
            type: 'integer',
            minimum: 0,
            description:
              'Minimum highest-issued number floor; next key starts above max(existing, floor).',
          },
          inherit: {
            type: 'boolean',
            description: 'Whether subfolders inherit this counter (default true).',
          },
        },
        ['folderId', 'prefix'],
      ),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Configure a folder’s key counter' },
    },
    {
      name: 'migrate_folder_keys',
      title: 'Migrate legacy title keys in a folder',
      description:
        'Scan a folder (and its subfolders) for notes whose titles start with "<PREFIX>-<n>: <title>" or "<PREFIX>-<n> <title>" (e.g. "PEN-342: Fix login"). By default (apply: false) previews the changes without writing; with apply: true, sets each note’s key field, trims the prefix from its title, and configures the folder’s key counter.',
      inputSchema: object(
        {
          folderId: FOLDER_ID,
          prefix: {
            type: 'string',
            maxLength: 10,
            description:
              'Key prefix to extract (e.g. "PEN"). If omitted, uses the folder’s configured prefix or infers the single prefix found in titles.',
          },
          apply: {
            type: 'boolean',
            description: 'false (default): dry-run preview; true: apply the migration.',
          },
        },
        ['folderId'],
      ),
      write: true,
      annotations: { ...WRITE, title: 'Migrate legacy title keys in a folder' },
    },
    {
      name: 'delete_folder',
      title: 'Delete a folder',
      description:
        'Delete a folder (id) and its subfolders. No note is deleted: their notes move up to the folder’s parent. ' +
        'The folder goes to Trash, where the user can restore it with its subfolders and notes. Deleting a folder that is already gone changes nothing (deleted: false).',
      inputSchema: object({ id: FOLDER_ID }, ['id']),
      write: true,
      annotations: {
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
        title: 'Delete a folder',
      },
    },
    // --- versions, attachments, settings and tags (T42, A568) ---
    {
      name: 'save_version',
      title: 'Save a version',
      description:
        'Save the note as it is now as a version in its History. Versions are also saved automatically (after 5 minutes at rest, every 30 minutes of editing, and after each of your edits); ' +
        'with no change since the latest version, that one is returned (saved: false).',
      inputSchema: object({ id: ID }, ['id']),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Save a version' },
    },
    {
      name: 'restore_version',
      title: 'Restore a version',
      description:
        'Bring back a version’s content (versionId from get_history) as a new change; the versions after it stay in History, so this can be undone too. ' +
        'If the note already matches it, nothing changes (changed: false).',
      inputSchema: object({ id: ID, versionId: VERSION_ID }, ['id', 'versionId']),
      write: true,
      annotations: {
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
        title: 'Restore a version',
      },
    },
    {
      name: 'revert_edit',
      title: 'Revert an edit',
      description:
        'Undo what one version changed (versionId from get_history), keeping every later edit: a three-way merge. ' +
        'Parts changed again since are listed in conflicts and left as they are. Reverting again changes nothing (changed: false).',
      inputSchema: object({ id: ID, versionId: VERSION_ID }, ['id', 'versionId']),
      write: true,
      annotations: {
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
        title: 'Revert an edit',
      },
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
    },
    {
      name: 'get_settings',
      title: 'Get settings',
      description:
        'This git notebook’s own settings: timeZone, template.daily and template.weekly (how its daily and weekly notes are made) template.folder (its Templates folder’s id) and template.for.<folderId> (the template a new note in that folder starts from, a note id). A setting not listed has its default.',
      several:
        'Each notebook’s own settings (pass notebook for one): timeZone, template.daily and template.weekly (how its daily and weekly notes are made) template.folder (its Templates folder’s id) and template.for.<folderId> (the template a new note in that folder starts from, a note id). A setting not listed has its default.',
      inputSchema: object({}),
      write: false,
      annotations: { ...READ, title: 'Get settings' },
    },
    {
      name: 'set_settings',
      title: 'Change settings',
      description:
        'Change this git notebook’s settings (timeZone, template.daily, template.weekly, template.folder, template.for.<folderId>): set maps each key to its new value (null brings back the default). ' +
        'An icon on a note, folder or tag is icon.note.<id>, icon.folder.<id> or icon.tag.<name>: lucide:<name> (a Lucide icon) or one character, then optionally a space and its colour (a badge preset such as red, or #rrggbb); null removes it. ' +
        "A plugin's settings are plugin.<plugin id>: JSON text of its setting ids and values, as list_plugins describes them. " +
        'Pass base, the values get_settings gave you (null for unset), to be refused with setting_changed if one changed since; without base, the current values are used.',
      several:
        'Change the settings of the notebook you pass (timeZone, template.daily, template.weekly, template.folder, template.for.<folderId>): set maps each key to its new value (null brings back the default). ' +
        'An icon on a note, folder or tag is icon.note.<id>, icon.folder.<id> or icon.tag.<name>: lucide:<name> (a Lucide icon) or one character, then optionally a space and its colour (a badge preset such as red, or #rrggbb); null removes it. ' +
        "A plugin's settings are plugin.<plugin id>: JSON text of its setting ids and values, as list_plugins describes them. " +
        'Pass base, the values get_settings gave you (null for unset), to be refused with setting_changed if one changed since; without base, the current values are used.',
      inputSchema: object(
        {
          set: {
            type: 'object',
            description: 'Keys and their new values, e.g. {"theme.mode": "dark"}.',
          },
          base: { type: 'object', description: 'The values you saw, for the same keys.' },
        },
        ['set'],
      ),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Change settings' },
    },
    {
      name: 'get_property_schema',
      title: 'Get the property schema',
      description:
        'The types this notebook gives its custom properties by name (text, number, checkbox, date, datetime, list, select, multiselect), and each select’s and multiselect’s options in order, with their colours and how many notes hold each. A name not listed is typed from each note’s value.',
      several:
        'The types each notebook gives its custom properties by name (pass notebook for one): text, number, checkbox, date, datetime, list, select, multiselect, and each select’s and multiselect’s options in order, with their colours and how many notes hold each. A name not listed is typed from each note’s value.',
      inputSchema: object({}),
      write: false,
      annotations: { ...READ, title: 'Get the property schema' },
    },
    {
      name: 'set_property_schema',
      title: 'Set a property’s type and options',
      description:
        'Give a custom property a type for every note in this notebook, or none (type null: each note’s value says its type again). ' +
        'A select or multiselect has options: options, in order, replaces them; an option left out is cleared from the notes that hold it, and renames (old text to new) renames one in them instead. Without options it keeps its own and gains the values its notes hold. A select is written to the file as text, a multiselect as a list.',
      several:
        'Give a custom property a type for every note in the notebook you pass, or none (type null: each note’s value says its type again). ' +
        'A select or multiselect has options: options, in order, replaces them; an option left out is cleared from the notes that hold it, and renames (old text to new) renames one in them instead. Without options it keeps its own and gains the values its notes hold. A select is written to the file as text, a multiselect as a list.',
      inputSchema: object(
        {
          name: { type: 'string', maxLength: 64, description: 'The property’s name, e.g. status.' },
          type: {
            type: ['string', 'null'],
            description: `Its type for every note: ${PROPERTY_TYPES.join(', ')}; or null for none.`,
          },
          options: {
            type: 'array',
            maxItems: 200,
            items: {
              type: 'object',
              description: `An option: { value } (its text, up to 120 characters) or { value, colour }, colour one of ${PROPERTY_OPTION_COLOURS.join(', ')}.`,
            },
            description:
              'A select’s or multiselect’s options in order. An option keeps its colour unless you give one.',
          },
          renames: {
            type: 'object',
            description: 'Options renamed, each old text to its new one (which is in options).',
          },
        },
        ['name', 'type'],
      ),
      write: true,
      annotations: { ...WRITE, destructiveHint: true, title: 'Set a property’s type and options' },
    },
    {
      name: 'list_bases',
      title: 'List the bases',
      description:
        'The bases in this notebook: each one’s id, title, folder and views (name and layout). ' +
        'A base is a saved view over notes and their properties, kept as an Obsidian .base file: read_base gives its definition, query_base its rows. Give folderId for one folder’s (null: the top level).',
      several:
        'The bases in every notebook (pass notebook for one): each one’s id, title, folder and views (name and layout). ' +
        'A base is a saved view over notes and their properties, kept as an Obsidian .base file: read_base gives its definition, query_base its rows. Give folderId for one folder’s (null: the top level).',
      inputSchema: object({ folderId: INTO_FOLDER('whose bases to list') }),
      write: false,
      annotations: { ...READ, title: 'List the bases' },
    },
    {
      name: 'read_base',
      title: 'Read a base',
      description:
        'A base’s whole definition, as its .base file’s YAML (format yaml, the default) or as JSON: its filters (and, or, not of expressions), formulas, property display names, summaries and views. ' +
        'Each view has a name, unique in the base, a type (table, kanban for a Board, cards, list, or a plugin’s layout such as map, drawn while its plugin is on), its own filters, order (the properties shown, e.g. file.name, status, formula.age), sort, groupBy, summaries, limit and settings.',
      inputSchema: object(
        {
          id: { ...ID, description: 'The base’s id or short id, from list_bases.' },
          format: {
            type: 'string',
            enum: ['yaml', 'json'],
            description: 'yaml (default) or json.',
          },
        },
        ['id'],
      ),
      write: false,
      annotations: { ...READ, title: 'Read a base' },
    },
    {
      name: 'query_base',
      title: 'Query a base',
      description:
        'Run one view of a base, picked by its name (the first view when left out): the notes it shows, each with its id, title and the value of every column (properties, file facts and evaluated formulas), its groups, its summaries and how many notes match. ' +
        'Rows come in pages: pass offset (from next) for the next one.',
      inputSchema: object(
        {
          id: { ...ID, description: 'The base’s id or short id, from list_bases.' },
          view: {
            type: 'string',
            maxLength: 200,
            description: 'The view’s name, e.g. "By Status".',
          },
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'The first row to give (next from the last page).',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 500,
            description: 'How many rows (default 100).',
          },
        },
        ['id'],
      ),
      write: false,
      annotations: { ...READ, title: 'Query a base' },
    },
    {
      name: 'create_base',
      title: 'Create a base',
      description:
        'Make a base in a folder (folderId; null or left out: the top level). Without yaml it has one Table of the folder’s notes, as the app’s New Base makes it; with yaml, a .base file’s YAML (as read_base gives it and Obsidian writes it), it is exactly that. ' +
        'Its title names its .base file.',
      several:
        'Make a base in a folder (folderId, which finds its notebook; null or left out: the top level of the notebook you pass). Without yaml it has one Table of the folder’s notes, as the app’s New Base makes it; with yaml, a .base file’s YAML (as read_base gives it and Obsidian writes it), it is exactly that. ' +
        'Its title names its .base file.',
      inputSchema: object({
        folderId: INTO_FOLDER('to make the base in'),
        title: {
          type: 'string',
          maxLength: 200,
          description: 'The base’s title, e.g. Reading List.',
        },
        yaml: {
          type: 'string',
          maxLength: 100_000,
          description: 'The whole base as a .base file’s YAML.',
        },
      }),
      write: true,
      annotations: { ...WRITE, title: 'Create a base' },
    },
    {
      name: 'update_base',
      title: 'Change a base',
      description:
        'Change any part of a base. yaml replaces its whole definition with a .base file’s YAML (read_base first; a view keeps its place in the apps while its name is kept). ' +
        'changes are applied in order, each an object with op: ' +
        'addView {name, layout: table, kanban, cards, list or a plugin’s layout such as map}; renameView {view, name}; duplicateView {view}; deleteView {view}; ' +
        'setView {view, key: order, sort, groupBy, groupOrder, summaries or limit, value (null removes it)}; ' +
        'setSetting {view, key, value} for other view settings (e.g. image, cardSize, rowHeight); ' +
        'setFilter {scope: all (every view) or view, view, expression (e.g. status == "Reading"; empty or true clears it)}; ' +
        'setFormula {name, expression (null removes it)}; setDisplayName {property, name}; setNewNotesIn {folderId, or "/" for the top level, or null}. ' +
        'Views go by name, unique in the base. title renames the base.',
      inputSchema: object(
        {
          id: { ...ID, description: 'The base’s id or short id, from list_bases.' },
          title: { type: 'string', maxLength: 200, description: 'A new title for the base.' },
          yaml: {
            type: 'string',
            maxLength: 100_000,
            description: 'The whole base as a .base file’s YAML.',
          },
          changes: {
            type: 'array',
            maxItems: 100,
            items: { type: 'object', description: 'One change: { op, … } as above.' },
            description: 'Changes applied in order, after yaml when both are given.',
          },
        },
        ['id'],
      ),
      write: true,
      annotations: { ...WRITE, destructiveHint: true, title: 'Change a base' },
    },
    {
      name: 'rename_tag',
      title: 'Rename or merge a tag',
      description:
        'Rename a tag in every note of this git notebook that has it, nested tags included (projects/garden follows projects). ' +
        'Renaming to a tag that exists merges the two, so it needs merge: true (else tag_exists). Returns the notes it changed.',
      several:
        'Rename a tag in every note of the notebook you pass that has it, nested tags included (projects/garden follows projects). ' +
        'Renaming to a tag that exists merges the two, so it needs merge: true (else tag_exists). Returns the notes it changed.',
      inputSchema: object(
        {
          from: { type: 'string', maxLength: 200, description: 'The tag now, without #.' },
          to: { type: 'string', maxLength: 200, description: 'Its new name, without #.' },
          merge: {
            type: 'boolean',
            description: 'Merge into a tag that exists already (required when it does).',
          },
        },
        ['from', 'to'],
      ),
      write: true,
      annotations: { ...WRITE, destructiveHint: true, title: 'Rename or merge a tag' },
    },
    {
      name: 'delete_tag',
      title: 'Delete a tag',
      description:
        'Delete a tag from every note that has it, with the tags nested under it (deleting projects deletes projects/garden), as Delete on the app’s Tags page does. ' +
        'No note is deleted: a tag in a note’s properties goes, and a #tag in its text keeps its word without the #. Its description goes too. ' +
        'Notes in Trash lose it as well, so restoring one never brings it back. Ask the user first unless they asked for it. Returns the notes it changed.',
      inputSchema: object(
        { tag: { type: 'string', maxLength: 200, description: 'The tag, without #.' } },
        ['tag'],
      ),
      write: true,
      annotations: { ...WRITE, destructiveHint: true, idempotentHint: true, title: 'Delete a tag' },
    },
    {
      name: 'list_properties',
      title: 'List the properties',
      description:
        'Every custom property this notebook’s notes have (Trash left out), as the app’s Properties page lists them: its name, its type, how many notes have it, and a select’s or multiselect’s options.',
      several:
        'Every custom property the notes of each notebook have (pass notebook for one; Trash left out), as the app’s Properties page lists them: its name, its type, how many notes have it, and a select’s or multiselect’s options.',
      inputSchema: object({}),
      write: false,
      annotations: { ...READ, title: 'List the properties' },
    },
    {
      name: 'rename_property',
      title: 'Rename a property',
      description:
        'Rename a custom property in every note of this notebook that has it (Trash too), keeping each value, with its type and options, and in every base that names it: columns, sorts, groups, filters and formulas. ' +
        'A note that already has a property called to gets one: equal values merge, lists join without duplicates, an empty one takes the other; a different single value keeps to’s, the old one stays in the note’s history, and the note is listed in kept. Returns the notes and bases it changed.',
      several:
        'Rename a custom property in every note of the notebook you pass that has it (Trash too), keeping each value, with its type and options, and in every base that names it: columns, sorts, groups, filters and formulas. ' +
        'A note that already has a property called to gets one: equal values merge, lists join without duplicates, an empty one takes the other; a different single value keeps to’s, the old one stays in the note’s history, and the note is listed in kept. Returns the notes and bases it changed.',
      inputSchema: object(
        {
          from: { type: 'string', maxLength: 64, description: 'The property’s name now.' },
          to: { type: 'string', maxLength: 64, description: 'Its new name.' },
        },
        ['from', 'to'],
      ),
      write: true,
      annotations: { ...WRITE, destructiveHint: true, title: 'Rename a property' },
    },
    {
      name: 'delete_property',
      title: 'Delete a property',
      description:
        'Delete a custom property, and its value, from every note that has it (Trash too, so a restore never brings it back), with its type and options, as Delete on the app’s Properties page does. No note is deleted. ' +
        'Ask the user first unless they asked for it. Returns the notes it changed.',
      several:
        'Delete a custom property, and its value, from every note of the notebook you pass that has it (Trash too, so a restore never brings it back), with its type and options, as Delete on the app’s Properties page does. No note is deleted. ' +
        'Ask the user first unless they asked for it. Returns the notes it changed.',
      inputSchema: object(
        { name: { type: 'string', maxLength: 64, description: 'The property’s name.' } },
        ['name'],
      ),
      write: true,
      annotations: {
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
        title: 'Delete a property',
      },
    },
    {
      name: 'tag_note',
      title: 'Tag a note',
      description:
        'Add and/or remove tags on a note (in its properties). Tags nest with /, e.g. "projects/garden". Returns the new baseVersion.',
      inputSchema: object(
        {
          id: ID,
          add: { ...TAGS, description: `Tags to add. ${TAGS.description}` },
          remove: { ...TAGS, description: 'Tags to remove.' },
          baseVersion: BASE_VERSION,
        },
        ['id'],
      ),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Tag a note' },
    },
    {
      name: 'list_tasks',
      title: 'List tasks',
      description:
        'List checklist items (- [ ] / - [x]) and checkbox line symbols (☐ / ☑) across notes. ' +
        'Defaults to open tasks only; pass status "completed" or "all" to see checked items. ' +
        'Each item returns its note id, title, 0-based index (for toggle_task), text and heading.',
      several:
        'List checklist items (- [ ] / - [x]) and checkbox line symbols (☐ / ☑) across every notebook (or one named notebook). ' +
        'Defaults to open tasks only; pass status "completed" or "all" to see checked items. ' +
        'Each item names its notebook, note id, title, 0-based index (for toggle_task), text and heading.',
      inputSchema: object({
        folderId: INTO_FOLDER('whose tasks to list (including subfolders)'),
        status: {
          type: 'string',
          enum: ['open', 'completed', 'all'],
          description: 'open (default), completed, or all.',
        },
        query: {
          type: 'string',
          maxLength: 200,
          description:
            'Optional substring filter matched against task text, heading and note title.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Maximum tasks to return (default 200).',
        },
      }),
      write: false,
      annotations: { ...READ, title: 'List tasks' },
    },
    {
      name: 'toggle_task',
      title: 'Toggle a task',
      description:
        'Check, uncheck or flip one checklist item or checkbox line symbol in a note in place, without rewriting the rest of the note. ' +
        'Pass index from list_tasks (and optionally expectedText to guard against index shifts).',
      inputSchema: object(
        {
          id: ID,
          index: {
            type: 'integer',
            minimum: 0,
            description: '0-based task index within the note, from list_tasks.',
          },
          checked: {
            type: 'boolean',
            description: 'Set true to complete or false to reopen; omit to flip.',
          },
          expectedText: {
            type: 'string',
            maxLength: 500,
            description: 'Optional task text guard; recovers if another task was inserted above.',
          },
        },
        ['id', 'index'],
      ),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Toggle a task' },
    },
  ]);
}

// --- comment threads (T48, A775; T60, A1064) ---

const THREAD_NOTE: Schema = {
  type: 'string',
  maxLength: 80,
  description:
    'The note id (26 characters) or its short id (e.g. K7QD-9HTF2CXA), from search_notes, list_recent or list_folder.',
};
const THREAD: Schema = {
  type: 'string',
  maxLength: 40,
  description: 'The thread id, from list_comment_threads or a channel message (thread_id).',
};
const COMMENT_BODY: Schema = {
  type: 'string',
  maxLength: 20_000,
  description: 'The comment, in markdown.',
};
const THREAD_STATUS: Schema = {
  type: 'string',
  enum: STATUS_FILTERS,
  description: 'open (default), resolved, or all. Resolved threads are kept for good.',
};

/** The comment tools' names, in list order. */
export const COMMENT_TOOL_NAMES = [
  'list_comment_threads',
  'read_comment_thread',
  'create_comment_thread',
  'reply_to_comment_thread',
  'resolve_comment_thread',
] as const;

/**
 * The five comment tools (A775, A1064), with the names and arguments the deleted server gave
 * them: "sent to me" means sent to this agent's writer. Not in `toolDefinitions`, so a server
 * lists them only when it has them (`penmoss mcp` does; the relay does not, D50).
 */
export function commentToolDefinitions(): readonly ToolDefinition[] {
  return withPull([
    {
      name: 'list_comment_threads',
      title: 'List comment threads',
      description:
        'List comment threads: on one note (id), or across the notes. ' +
        'The user comments on a passage or a point of a note, often to ask you for something ("make this tighter"); you can reply, resolve, and start threads of your own (for example to review passages). ' +
        'status is open by default; resolved threads are kept for good. sentToMe lists the threads the user sent to you (to this agent, across notes). ' +
        'On one note threads on the note as a whole (kind "note") come first, then the rest in the order of the text, orphans last (their text was deleted; the quote stays). ' +
        'Each says where it is now (position: the text there, whether it still matchesQuote, the headings it is under, its block number; for an orphan, whether it was found again by its text and how). ' +
        'On a page, a thread on lines of one of its files or on an element of it says so in on: file, lines (first and last, now) or linesDeleted, element (its CSS selector and text) and where (as the app words it). ' +
        'Each thread is a summary (its quote, state, how many comments and who wrote the last): read one with read_comment_thread for its comments.',
      inputSchema: object({
        id: { ...THREAD_NOTE, description: 'Only this note’s threads (all notes without it).' },
        status: THREAD_STATUS,
        sentToMe: {
          type: 'boolean',
          description: 'Only threads the user sent to you (across notes).',
        },
      }),
      write: false,
      annotations: { ...READ, title: 'List comment threads' },
    },
    {
      name: 'read_comment_thread',
      title: 'Read a comment thread',
      description:
        'Read one thread with all its comments, each naming its author (the user, or an agent). ' +
        'The quote is the text the thread is on (kind "note": the note as a whole, no quote). ' +
        'position is where it is now: text (a range’s text there now), matchesQuote, headings (outermost first), block (the nth block of text) and paragraph (that block’s text now); ' +
        'found is "anchor", or for a thread whose text was deleted "refound" (found again by its quote and the text around it; how: exact, exact-context, fuzzy or context, with similarity) or "lost". ' +
        'context is where it was when it was made: the text just before and after it, its headings, block and paragraph then. read_note gives the whole note. ' +
        'On a page, on gives a thread’s file, its lines now (or linesDeleted) and their text, or its element (CSS selector and text, as picked on the page); change the page with edit_page_file. ' +
        'Reading a thread the user sent to you tells them you have seen it.',
      inputSchema: object({ id: THREAD_NOTE, threadId: THREAD }, ['id', 'threadId']),
      write: false,
      annotations: { ...READ, title: 'Read a comment thread' },
    },
    {
      name: 'create_comment_thread',
      title: 'Start a comment thread',
      description:
        'Start a thread on a note, attributed to you, e.g. a review comment on a passage. ' +
        'quote is a passage of the note as read_note shows it, leaving out formatting such as ** or ` (a link may be [[Bob]] or its label, Bob; a line break between blocks); ' +
        'occurrence picks the 1st, 2nd… place it occurs (default 1). Without a quote the thread is on the note as a whole. ' +
        'A comment never changes the note: edit with the edit tools, then reply in the thread.',
      inputSchema: object(
        {
          id: THREAD_NOTE,
          body: COMMENT_BODY,
          quote: { type: 'string', maxLength: 2000, description: 'The passage the thread is on.' },
          occurrence: {
            type: 'integer',
            minimum: 1,
            description: 'Which occurrence of quote (1st, 2nd…); default 1.',
          },
        },
        ['id', 'body'],
      ),
      write: true,
      annotations: { ...WRITE, title: 'Start a comment thread' },
    },
    {
      name: 'reply_to_comment_thread',
      title: 'Reply in a comment thread',
      description:
        'Reply in a thread, attributed to you: say what you did, or ask what you need. ' +
        'The user sees the reply in the note once it syncs. Change the note itself with the edit tools (replace_text, update_section…), which are attributed and revertible.',
      inputSchema: object({ id: THREAD_NOTE, threadId: THREAD, body: COMMENT_BODY }, [
        'id',
        'threadId',
        'body',
      ]),
      write: true,
      annotations: { ...WRITE, title: 'Reply in a comment thread' },
    },
    {
      name: 'resolve_comment_thread',
      title: 'Resolve a comment thread',
      description:
        'Mark a thread resolved once what it asks is done. It is kept, behind the Resolved filter, and the user can reopen it.',
      inputSchema: object({ id: THREAD_NOTE, threadId: THREAD }, ['id', 'threadId']),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Resolve a comment thread' },
    },
  ]);
}
