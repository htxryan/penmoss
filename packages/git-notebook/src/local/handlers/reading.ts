/**
 * The local MCP server's reading tools: search, notes, folders, tags, links, recent notes and the
 * journal.
 */
import { normaliseTag } from '@penmoss/core/tags';
import { formatBytes } from '@penmoss/core/words';
import { LocalError, markdownMarks } from '../notebook';
import { toBase64 } from '@penmoss/core/base64';
import { MAX_PICTURE_BYTES, type Region, regionProblem, showPicture } from '../pictures';
import { type Handler, iso, noteOutcome, pick, time } from './shared';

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

export const READING_HANDLERS: Readonly<Record<string, Handler>> = {
  // Templates and Open Random Note (PEN-363, PEN-373).
  list_templates: (notebook) => {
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
  random_note: (notebook, args) => {
    const tag = args['tag'] === undefined ? null : normaliseTag(args['tag'] as string);
    if (args['tag'] !== undefined && !tag) return { error: 'tag is not a tag.' };
    const id = notebook.randomNote({
      folderId: (args['folderId'] as string | undefined) ?? null,
      tag,
    });
    if (!id) return { data: { note: null } };
    const note = notebook.noteSummary(id)!;
    return { data: { note: { ...note, shortId: notebook.refNamer()(id) } } };
  },
  search_notes: async (notebook, args) => {
    const query = (args['query'] as string).trim();
    if (!query) return { error: 'query must not be empty.' };
    const after = time(args['updatedAfter']);
    const before = time(args['updatedBefore']);
    if (Number.isNaN(after) || Number.isNaN(before)) {
      return { error: 'updatedAfter and updatedBefore must be ISO 8601 dates, e.g. 2026-10-01.' };
    }
    const tag = args['tag'] === undefined ? null : normaliseTag(args['tag'] as string);
    if (args['tag'] !== undefined && !tag) return { error: 'tag is not a valid tag name.' };
    const named = notebook.refNamer();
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
            shortId: named(summary.id),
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
              shortId: named(hit.id),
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
  read_note: (notebook, args) =>
    noteOutcome(
      notebook.view(args['id'] as string, {
        ...(args['heading'] !== undefined ? { heading: args['heading'] as string } : {}),
        ...(args['offset'] !== undefined ? { offset: args['offset'] as number } : {}),
      }),
    ),
  list_folder: (notebook, args) => {
    try {
      const listed = notebook.listFolder(pick(args, ['folderId', 'path']));
      const named = notebook.refNamer();
      return {
        data: {
          ...listed,
          notes: listed.notes.map((note) => ({
            ...note,
            shortId: named(note.id),
            updatedAt: iso(note.updatedAt),
            baseVersion: notebook.versionOf(note.id),
          })),
        },
      };
    } catch (error) {
      if (error instanceof LocalError && error.status === 404) {
        return {
          error: `${error.message}. Call list_folder with no arguments to start at the top.`,
        };
      }
      throw error;
    }
  },
  list_tags: (notebook, args) => {
    if (args['tag'] === undefined) return { data: notebook.tags() };
    const tag = normaliseTag(args['tag'] as string);
    if (!tag) return { error: 'tag is not a valid tag name.' };
    const listed = notebook.tagged(tag);
    return {
      data: {
        ...listed,
        notes: listed.notes.map((note) => ({ ...note, updatedAt: iso(note.updatedAt) })),
      },
    };
  },
  describe_tags: (notebook, args) => {
    try {
      return { data: notebook.describeTags(args['tags'] as string[] | undefined) };
    } catch (error) {
      if (error instanceof LocalError && error.status === 400) {
        return { error: `${error.message}. A tag is letters, digits, - and _, nested with /.` };
      }
      throw error;
    }
  },
  get_backlinks: (notebook, args) => {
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
  list_recent: (notebook, args) => {
    const { notes } = notebook.listNotes({
      limit: (args['limit'] as number | undefined) ?? 20,
      items: true,
    });
    const named = notebook.refNamer();
    return {
      data: {
        notes: notes.map((note) => ({
          id: note.id,
          shortId: named(note.id),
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
  list_key_conflicts: (notebook) => {
    const named = notebook.refNamer();
    return {
      data: {
        conflicts: notebook.keyConflicts().map((conflict) => ({
          key: conflict.key,
          notes: conflict.notes.map((note) => ({
            id: note.id,
            shortId: named(note.id),
            title: note.title,
            folderId: note.folderId,
            updatedAt: iso(note.updatedAt),
          })),
        })),
      },
    };
  },
  read_attachment: async (notebook, args) => {
    const id = args['id'] as string;
    const file = await notebook.readAttachment(id, args['path'] as string);
    const meta = { id, path: file.path, contentType: file.contentType, size: file.bytes.length };
    if (SHOWN_PICTURES.has(file.contentType)) {
      const region = args['region'] as number[] | undefined;
      const problem = region ? regionProblem(region) : null;
      if (problem) return { error: problem };
      const shown = await showPicture(file.bytes, file.contentType, region as Region | undefined);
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
        return { data: meta, images: [{ data: toBase64(file.bytes), mimeType: file.contentType }] };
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
  get_daily_note: (notebook, args) => {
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
};
