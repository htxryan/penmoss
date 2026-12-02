/**
 * The local MCP server's reading tools: search, notes, folders, tags, links, recent notes and the
 * journal.
 */
import { normaliseTag } from '@penmoss/core/tags';
import { LocalError, markdownMarks } from '../notebook';
import { type Handler, iso, noteOutcome, pick, time } from './shared';

export const READING_HANDLERS: Readonly<Record<string, Handler>> = {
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
    });
    return {
      data: {
        mode: found.mode,
        results: found.results.map((hit) => ({
          id: hit.id,
          shortId: named(hit.id),
          title: hit.title,
          snippet: markdownMarks(hit.snippet),
          ...(hit.heading ? { heading: hit.heading } : {}),
          tags: hit.tags,
          ...(hit.description ? { description: hit.description } : {}),
          updatedAt: iso(hit.updatedAt),
          foundBy: hit.sources,
        })),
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
    const { notes } = notebook.listNotes({ limit: (args['limit'] as number | undefined) ?? 20 });
    const named = notebook.refNamer();
    return {
      data: {
        notes: notes.map((note) => ({
          id: note.id,
          shortId: named(note.id),
          title: note.title,
          kind: note.kind,
          ...(note.period ? { period: note.period } : {}),
          tags: note.tags,
          ...(note.description ? { description: note.description } : {}),
          excerpt: note.excerpt,
          updatedAt: iso(note.updatedAt),
        })),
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
