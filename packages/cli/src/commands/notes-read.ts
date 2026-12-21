/** cat, ls and open: reading notes and listing folders. */
import type { LocalNoteContent } from '@penmoss/git-notebook/local';
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { ApiError, CliError, EXIT } from '../errors';
import { dim, iso, when } from '../format';
import { listFolder, resolveNote } from '../refs';

const NOTE = 'note';
/** The most `ls --recent` lists (A175); the API allows 5,000, more than a terminal can use. */
const MAX_RECENT = 500;
const NOTE_HELP =
  'A note is its id or its exact title, ignoring the case of A–Z only; a title several notes share is an error listing their ids.';

// --- cat ---

/** A note as `cat --json` and `daily --json` give it. */
export const noteJson = (note: LocalNoteContent, extra: Record<string, unknown> = {}) => ({
  id: note.id,
  ...(note.key ? { key: note.key } : {}),
  title: note.title,
  tags: note.tags,
  ...(note.description ? { description: note.description } : {}),
  ...(note.properties ? { properties: note.properties } : {}),
  headings: note.headings,
  baseVersion: note.baseVersion,
  ...(note.deleted ? { deleted: true } : {}),
  ...(note.notice === undefined ? {} : { notice: note.notice }),
  ...extra,
  markdown: note.markdown,
  body: note.body,
});

export async function readContent(context: Context, ref: string): Promise<LocalNoteContent> {
  const note = await resolveNote(context, ref);
  try {
    return await context.read((notebook) => notebook.content(note.id));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      throw new CliError(EXIT.NOT_FOUND, `No note with id ${note.id}.`, 'not_found', undefined, [
        'Find notes with penmoss search or penmoss ls --recent.',
      ]);
    }
    throw error;
  }
}

export const cat: Command = {
  name: 'cat',
  onNotebook: 'read',
  summary: 'Print a note’s markdown',
  usage: ['cat <note> [--body]'],
  description: [
    'Prints the note’s markdown, with its frontmatter, as the apps export it and the notebook renders it in its repository. --body leaves the frontmatter out.',
    `${NOTE_HELP} With --json: the id, title, tags, headings, baseVersion (pass it to edit --base), markdown and body.`,
  ],
  flags: [{ name: 'body', type: 'boolean', description: 'Only the body, without frontmatter' }],
  examples: ['penmoss cat "Garden plan"', 'penmoss cat 01JB8Y0V5TQ0QW8KZ9C7N3F2XA --json'],
  async run(context) {
    const [ref] = context.args([NOTE]);
    const note = await readContent(context, ref!);
    if (note.deleted && !context.json) context.note(`(“${note.title}” is in Trash.)`);
    if (note.notice && !context.json) context.note(note.notice);
    context.emit(noteJson(note), () => (context.bool('body') ? note.body : note.markdown));
  },
};

// --- ls ---

export const NOTE_ROW = (
  id: string,
  title: string | null,
  updatedAt: number | null,
  color: boolean,
  description?: string | null,
  key?: string | null,
) =>
  `${id.padEnd(26)}  ${key ? `${key}  ` : ''}${title ?? '(untitled)'}  ${dim(when(updatedAt), color)}` +
  (description ? `\n${' '.repeat(28)}${dim(description, color)}` : '');

export const ls: Command = {
  name: 'ls',
  onNotebook: 'read',
  summary: 'List a folder or recent notes',
  usage: ['ls [<folder>]', 'ls --recent [--limit <n>]'],
  description: [
    'Lists a folder’s subfolders and notes in app order: the top level, or a folder by its path from the top (Projects/Garden, ignoring case) or its id.',
    '--recent lists the most recently edited notes. A note with a description shows it under its title. Tags are listed with penmoss tag ls.',
  ],
  flags: [
    { name: 'recent', type: 'boolean', description: 'The most recently edited notes' },
    {
      name: 'limit',
      type: 'integer',
      value: 'n',
      description: `With --recent: at most this many (default 20, up to ${MAX_RECENT})`,
    },
  ],
  examples: ['penmoss ls', 'penmoss ls Journal/2026', 'penmoss ls --recent --limit 5'],
  async run(context) {
    if (context.number('limit') !== undefined && !context.bool('recent')) {
      throw new UsageError('--limit goes with --recent');
    }
    if ((context.number('limit') ?? 0) > MAX_RECENT) {
      throw new UsageError(`--limit must be at most ${MAX_RECENT}`);
    }
    const { color } = context;
    if (context.bool('recent')) {
      context.args([]);
      const limit = context.number('limit') ?? 20;
      const { notes } = await context.read((notebook) => notebook.listNotes({ limit }));
      context.emit(
        {
          notes: notes.map((note) => ({
            id: note.id,
            ...(note.key ? { key: note.key } : {}),
            title: note.title,
            kind: note.kind,
            tags: note.tags,
            ...(note.description ? { description: note.description } : {}),
            excerpt: note.excerpt,
            updatedAt: iso(note.updatedAt),
          })),
        },
        () =>
          notes.map((note) =>
            NOTE_ROW(note.id, note.title, note.updatedAt, color, note.description, note.key),
          ),
      );
      return;
    }
    const [ref] = context.args(['folder'], 1);
    const listing = await listFolder(context, ref);
    context.emit(
      {
        folder: listing.folder,
        folders: listing.folders,
        notes: listing.notes.map((note) => ({ ...note, updatedAt: iso(note.updatedAt) })),
        ...(listing.truncated ? { truncated: true } : {}),
      },
      () => {
        const lines = [
          ...listing.folders.map((folder) => `${folder.id.padEnd(26)}  ${folder.name}/`),
          ...listing.notes.map((note) =>
            NOTE_ROW(note.id, note.title, note.updatedAt, color, note.description, note.key),
          ),
        ];
        if (listing.truncated) lines.push('… (more notes not shown)');
        return lines.length > 0
          ? lines
          : `${listing.folder ? listing.folder.path : 'The top level'} is empty.`;
      },
    );
  },
};

// --- open ---

export const open: Command = {
  name: 'open',
  onNotebook: 'read',
  summary: 'Print, or open, the note’s penmoss:// link in Penmoss for Mac',
  usage: ['open <note> [--print]'],
  description: [
    'Prints the note’s penmoss://note/<id> link and opens it, which shows the note in Penmoss for Mac. With --print or --json it only prints it (agents: use one of them).',
    NOTE_HELP,
  ],
  flags: [{ name: 'print', type: 'boolean', description: 'Only print the link' }],
  async run(context) {
    const [ref] = context.args([NOTE]);
    const note = await resolveNote(context, ref!);
    // The Mac app's deep link (apps/desktop/src/deep-link.ts): it opens /notes/<id>.
    const url = `penmoss://note/${encodeURIComponent(note.id)}`;
    const shouldOpen = !context.bool('print') && !context.json;
    const opened = shouldOpen ? await context.io.openUrl(url) : false;
    context.emit({ id: note.id, url, opened }, () => url);
  },
};

// --- backlinks ---

export const backlinks: Command = {
  name: 'backlinks',
  onNotebook: 'read',
  summary: 'List notes that link to or mention a note',
  usage: ['backlinks <note>'],
  description: [
    'Lists every note that links to <note> with a [[wikilink]] (showing the target heading when present), and notes that mention its title without linking.',
    NOTE_HELP,
  ],
  flags: [],
  examples: ['penmoss backlinks "Garden plan"', 'penmoss backlinks PEN-12 --json'],
  async run(context) {
    const [ref] = context.args([NOTE]);
    const note = await resolveNote(context, ref!);
    const links = await context.read((notebook) => notebook.backlinks(note.id));
    const { color } = context;
    const linked = links.linked.map((link) => ({ ...link, updatedAt: iso(link.updatedAt) }));
    const unlinked = links.unlinked.map((item) => ({ ...item, updatedAt: iso(item.updatedAt) }));
    context.emit({ id: note.id, title: links.title, linked, unlinked }, () => {
      if (links.linked.length === 0 && links.unlinked.length === 0) {
        return `No notes link to or mention “${links.title || note.id}”.`;
      }
      const lines: string[] = [];
      if (links.linked.length > 0) {
        lines.push(`Linked (${links.linked.length}):`);
        for (const item of links.linked) {
          const where = item.heading ? ` › ${item.heading}` : '';
          lines.push(
            `  ${NOTE_ROW(item.id, `${item.title || '(untitled)'}${where}`, item.updatedAt, color, item.description, item.key)}`,
          );
        }
      }
      if (links.unlinked.length > 0) {
        lines.push(`Unlinked mentions (${links.unlinked.length}):`);
        for (const item of links.unlinked) {
          lines.push(
            `  ${NOTE_ROW(item.id, item.title || '(untitled)', item.updatedAt, color, item.snippet)}`,
          );
        }
      }
      return lines;
    });
  },
};
