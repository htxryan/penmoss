/**
 * Reading MCP tool specs: search, notes, attachments, backlinks, recent notes, key conflicts,
 * journal, templates and random note.
 */
import { toBase64 } from '@penmoss/core/base64';
import { SEARCH_MODES, reciprocalRankFusion } from '@penmoss/core/search';
import { normaliseTag } from '@penmoss/core/tags';
import { formatBytes } from '@penmoss/core/words';
import { LocalError } from '../catalog';
import { markdownMarks } from '../tool-args';
import { MAX_PICTURE_BYTES, type Region, regionProblem, showPicture } from '../pictures';
import {
  ID,
  READ,
  WRITE,
  answerData,
  answerList,
  iso,
  named,
  noteOutcome,
  object,
  pulled,
  stamp,
  time,
  withSkipped,
  type Args,
  type ToolSpec,
} from './shared';

/** The pictures an agent can be shown (PEN-280): the types Claude reads. */
const SHOWN_PICTURES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);
/** Files read as text: their words go in the answer, up to this much. */
const TEXT_FILE = /\.(md|markdown|txt|csv|tsv|json|ya?ml|xml|html?|log)$/;
const MAX_TEXT_FILE_BYTES = 200_000;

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

/** A template's questions for list_templates: each label and default, absent when it asks none. */
const questionsOf = (questions: readonly { label: string; value: string }[]) =>
  questions.length > 0
    ? {
        questions: questions.map((question) => ({
          label: question.label,
          ...(question.value ? { default: question.value } : {}),
        })),
      }
    : {};

export function readingToolSpecs(meaning: boolean): readonly ToolSpec[] {
  return [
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
      route: { folder: 'folderId' },
      spans: true,
      saysPulled: true,
      handler: async (notebook, args) => {
        const query = (args['query'] as string).trim();
        if (!query) throw new LocalError(400, 'invalid_request', 'query must not be empty');
        const after = time(args['updatedAfter']);
        const before = time(args['updatedBefore']);
        if (Number.isNaN(after) || Number.isNaN(before)) {
          throw new LocalError(
            400,
            'invalid_request',
            'updatedAfter and updatedBefore must be ISO 8601 dates, e.g. 2026-10-01',
          );
        }
        const tag = args['tag'] === undefined ? null : normaliseTag(args['tag'] as string);
        if (args['tag'] !== undefined && !tag) {
          throw new LocalError(400, 'invalid_request', 'tag is not a valid tag name');
        }
        const refName = notebook.refNamer();
        const found = await notebook.search({
          q: query,
          mode: (args['mode'] as string | undefined) ?? 'hybrid',
          limit: (args['limit'] as number | undefined) ?? 10,
          tag,
          folderId: (args['folderId'] as string | undefined) ?? null,
          after: after ?? null,
          before: before ?? null,
          ...(args['matchCase'] === true ? { matchCase: true } : {}),
        });
        // A query that is a note's id or short reference finds that note first (PEN-284).
        const byId = notebook.noteNamedBy(query);
        const summary = byId === null ? null : notebook.noteSummary(byId);
        const first = summary
          ? [
              {
                id: summary.id,
                shortId: refName(summary.id),
                ...(summary.key ? { key: summary.key } : {}),
                title: summary.title,
                snippet: summary.excerpt,
                tags: summary.tags,
                ...(summary.description ? { description: summary.description } : {}),
                updatedAt: iso(summary.updatedAt),
                baseVersion: notebook.versionOf(summary.id),
                foundBy: ['id'],
              },
            ]
          : [];
        return {
          data: {
            mode: found.mode,
            results: [
              ...first,
              ...found.results
                .filter((hit) => hit.id !== summary?.id)
                .map((hit) => ({
                  id: hit.id,
                  shortId: refName(hit.id),
                  ...(hit.key ? { key: hit.key } : {}),
                  title: hit.title,
                  snippet: markdownMarks(hit.snippet),
                  ...(hit.heading ? { heading: hit.heading } : {}),
                  tags: hit.tags,
                  ...(hit.description ? { description: hit.description } : {}),
                  // A plugin's item says so: its own tools read it (PEN-296 T5).
                  ...(hit.kind !== 'note' ? { kind: hit.kind } : {}),
                  updatedAt: iso(hit.updatedAt),
                  // An edit can go ahead from a search, with no read (PEN-283).
                  baseVersion: notebook.versionOf(hit.id),
                  foundBy: hit.sources,
                })),
            ],
            ...(found.coverage ? { coverage: found.coverage } : {}),
            ...(found.notice ? { notice: found.notice } : {}),
          },
        };
      },
      merge: ({ args, ok, skipped }) => {
        const lists = ok.map((answer) => answerList(answer, 'results'));
        const fused = reciprocalRankFusion(
          lists.map((results, which) => results.map((hit) => `${which}\u0000${String(hit['id'])}`)),
        );
        const limit = (args['limit'] as number | undefined) ?? 10;
        const all = fused.map((entry) => {
          const which = Number(entry.id.slice(0, entry.id.indexOf('\u0000')));
          const id = entry.id.slice(entry.id.indexOf('\u0000') + 1);
          const hit = lists[which]!.find((each) => String(each['id']) === id)!;
          return { notebook: ok[which]!.notebook.name, ...hit };
        });
        // A note the query names by its id comes first (PEN-284).
        const byId = (hit: Args) =>
          Array.isArray(hit['foundBy']) && (hit['foundBy'] as unknown[]).includes('id');
        const results = [...all.filter(byId), ...all.filter((hit) => !byId(hit))].slice(0, limit);
        const coverage = ok.flatMap((answer) => {
          const value = answerData(answer)['coverage'];
          return value === undefined
            ? []
            : [{ notebook: answer.notebook.name, ...(value as object) }];
        });
        const notices = ok.flatMap((answer) => {
          const value = answerData(answer)['notice'];
          return typeof value === 'string' ? [`${answer.notebook.name}: ${value}`] : [];
        });
        return withSkipped(
          {
            data: {
              mode: answerData(ok[0]!)['mode'],
              results,
              ...(coverage.length > 0 ? { coverage } : {}),
              ...pulled(ok),
              ...(notices.length > 0 ? { notice: notices.join(' ') } : {}),
            },
          },
          skipped,
        );
      },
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
      route: { note: true },
      handler: (notebook, args) =>
        noteOutcome(
          notebook.view(args['id'] as string, {
            ...(args['heading'] !== undefined ? { heading: args['heading'] as string } : {}),
            ...(args['offset'] !== undefined ? { offset: args['offset'] as number } : {}),
          }),
        ),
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
      route: { note: true },
      handler: async (notebook, args) => {
        const id = args['id'] as string;
        const file = await notebook.readAttachment(id, args['path'] as string);
        const meta = {
          id,
          path: file.path,
          contentType: file.contentType,
          size: file.bytes.length,
        };
        if (SHOWN_PICTURES.has(file.contentType)) {
          const region = args['region'] as number[] | undefined;
          const problem = region ? regionProblem(region) : null;
          if (problem) throw new LocalError(400, 'invalid_request', problem);
          const shown = await showPicture(
            file.bytes,
            file.contentType,
            region as Region | undefined,
          );
          if (shown) {
            const scaled = shown.shownWidth !== shown.width || shown.shownHeight !== shown.height;
            return {
              data: {
                ...meta,
                width: shown.width,
                height: shown.height,
                ...(region ? { region } : {}),
                ...(scaled
                  ? {
                      shown: { width: shown.shownWidth, height: shown.shownHeight },
                      ...(region
                        ? {}
                        : {
                            notice: `Shown at ${shown.shownWidth}×${shown.shownHeight} of its ${shown.width}×${shown.height}. To read a detail, pass region: the part, in percent, at full resolution.`,
                          }),
                    }
                  : {}),
              },
              images: [{ data: toBase64(shown.bytes), mimeType: shown.mimeType }],
            };
          }
          // Not decoded here: shown as it is when small enough.
          if (!region && file.bytes.length <= MAX_PICTURE_BYTES) {
            return {
              data: meta,
              images: [{ data: toBase64(file.bytes), mimeType: file.contentType }],
            };
          }
          return {
            data: {
              ...meta,
              notice: `This picture could not be ${region ? 'cut' : 'scaled down'} here, and is ${formatBytes(file.bytes.length)}: ask the user to describe it.`,
            },
          };
        }
        if (TEXT_FILE.test(file.path) && file.bytes.length <= MAX_TEXT_FILE_BYTES) {
          return { data: { ...meta, text: new TextDecoder().decode(file.bytes) } };
        }
        return {
          data: {
            ...meta,
            notice: file.contentType.startsWith('image/')
              ? 'This kind of picture cannot be shown to an agent here: ask the user to describe it.'
              : 'Only pictures and text files are given to agents: ask the user what this file holds.',
          },
        };
      },
    },
    {
      name: 'get_backlinks',
      title: 'Get backlinks',
      description:
        'The notes that link to a note ([[its title]]), with the heading of each link, and the notes that mention its title without linking.',
      inputSchema: object({ id: ID }, ['id']),
      write: false,
      annotations: { ...READ, title: 'Get backlinks' },
      route: { note: true },
      handler: (notebook, args) => {
        const id = args['id'] as string;
        const links = notebook.backlinks(id);
        return {
          data: {
            id,
            title: links.title,
            linked: links.linked.map((link) => ({ ...link, updatedAt: iso(link.updatedAt) })),
            unlinked: links.unlinked.map((note) => ({
              ...note,
              updatedAt: iso(note.updatedAt),
              snippet: markdownMarks(note.snippet),
            })),
          },
        };
      },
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
      spans: true,
      saysPulled: true,
      handler: (notebook, args) => {
        const { notes } = notebook.listNotes({
          limit: (args['limit'] as number | undefined) ?? 20,
          items: true,
        });
        const refName = notebook.refNamer();
        return {
          data: {
            notes: notes.map((note) => ({
              id: note.id,
              shortId: refName(note.id),
              ...(note.key ? { key: note.key } : {}),
              title: note.title,
              kind: note.kind,
              ...(note.period ? { period: note.period } : {}),
              tags: note.tags,
              ...(note.description ? { description: note.description } : {}),
              excerpt: note.excerpt,
              updatedAt: iso(note.updatedAt),
              baseVersion: notebook.versionOf(note.id),
            })),
          },
        };
      },
      merge: ({ args, ok, skipped }) => {
        const limit = (args['limit'] as number | undefined) ?? 20;
        const notes = ok
          .flatMap((answer) => named(answerList(answer, 'notes'), answer.notebook.name) as Args[])
          .sort((a, b) => stamp(b['updatedAt']).localeCompare(stamp(a['updatedAt'])))
          .slice(0, limit);
        return withSkipped({ data: { notes, ...pulled(ok) } }, skipped);
      },
    },
    {
      name: 'list_key_conflicts',
      title: 'List key conflicts',
      description:
        'List every duplicate sequential key shared by two or more live notes (from offline or concurrent edits), with the conflicting notes’ ids, titles and folders. Resolve a conflict with set_note_key (reassign: true or an explicit key).',
      inputSchema: object({}),
      write: false,
      annotations: { ...READ, title: 'List key conflicts' },
      spans: true,
      handler: (notebook) => {
        const refName = notebook.refNamer();
        return {
          data: {
            conflicts: notebook.keyConflicts().map((conflict) => ({
              key: conflict.key,
              notes: conflict.notes.map((note) => ({
                id: note.id,
                shortId: refName(note.id),
                title: note.title,
                folderId: note.folderId,
                updatedAt: iso(note.updatedAt),
              })),
            })),
          },
        };
      },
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
      writesLock: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Get the daily note' },
      handler: (notebook, args) => {
        const period = (args['period'] as 'daily' | 'weekly' | undefined) ?? 'daily';
        const day = notebook.daily({
          period,
          ...(typeof args['date'] === 'string' ? { date: args['date'] } : {}),
        });
        return noteOutcome(notebook.view(day.id, {}), {
          kind: day.kind,
          ...('date' in day ? { date: day.date } : { week: day.week }),
          timeZone: day.timeZone,
          created: day.created,
          ...(day.restoredFromTrash ? { restoredFromTrash: true } : {}),
        });
      },
    },
    {
      name: 'list_templates',
      title: 'List templates',
      description:
        'The notebook’s templates: each note in its Templates folder (set in Settings → Templates) and the folders below it, with its id, title, subfolder and the questions it asks (Templater’s {{prompt:…}}, each with its default). Pass one to create_note as template, and the questions’ answers as answers. folderId is null when no Templates folder is set.',
      inputSchema: object({}),
      write: false,
      annotations: { ...READ, title: 'List templates' },
      handler: (notebook) => {
        const { folderId, templates } = notebook.templates();
        const short = notebook.refNamer();
        return {
          data: {
            folderId,
            templates: templates.map((template) => ({
              id: template.id,
              shortId: short(template.id),
              title: template.title,
              ...(template.folder ? { folder: template.folder } : {}),
              ...questionsOf(notebook.templateQuestions(template.id)),
            })),
          },
        };
      },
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
      route: { folder: 'folderId' },
      handler: (notebook, args) => {
        const tag = args['tag'] === undefined ? null : normaliseTag(args['tag'] as string);
        if (args['tag'] !== undefined && !tag) {
          throw new LocalError(400, 'invalid_request', 'tag is not a tag');
        }
        const id = notebook.randomNote({
          folderId: (args['folderId'] as string | undefined) ?? null,
          tag,
        });
        if (!id) return { data: { note: null } };
        const note = notebook.noteSummary(id)!;
        return { data: { note: { ...note, shortId: notebook.refNamer()(id) } } };
      },
    },
  ];
}
