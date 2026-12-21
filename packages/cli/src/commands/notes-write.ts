/** new, append, edit, rename, mv and trash: changing notes, attributed to the clone’s writer. */
import { stripInvisible } from '@penmoss/core/invisible';
import { LocalError, propertiesOp, type LocalNoteContent } from '@penmoss/git-notebook/local';
import { UsageError, type FlagSpec } from '../args';
import type { Command, Context } from '../command';
import { ApiError, CliError } from '../errors';
import { editJson, editTail, named } from '../format';
import { resolveFolder, resolveNote } from '../refs';
import { readContent } from './notes-read';

/** `text` as one shell word (#174 review): single-quoted, so nothing in it is expanded. */
export const shellWord = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

const NOTE_HELP =
  'A note is its id or its exact title, ignoring the case of A–Z only; a title several notes share is an error listing their ids.';
const TEXT: FlagSpec = {
  name: 'text',
  type: 'string',
  value: 'markdown',
  description: 'The markdown, inline (instead of - for stdin)',
};

const tagName = (tag: string) => tag.trim().replace(/^#/, '');

/** Positionals as `[note] [-]`: the note, and whether `-` (stdin) was given. */
function noteAndDash(context: Context, what: string): { ref: string; dash: boolean } {
  const [ref, dash, extra] = context.positionals;
  if (ref === undefined) throw new UsageError(`missing note`);
  if (dash !== undefined && dash !== '-') {
    throw new UsageError(`unexpected argument “${dash}”: pass ${what} as - (stdin) or --text`);
  }
  if (extra !== undefined) throw new UsageError(`unexpected argument “${extra}”`);
  return { ref, dash: dash === '-' };
}

// --- new ---

/** `--answer Question=Answer`, each once: the template's questions' answers (PEN-363). */
function answersOf(given: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const each of given) {
    const at = each.indexOf('=');
    const question = at > 0 ? each.slice(0, at).trim() : '';
    if (!question) throw new UsageError(`--answer takes question=answer, not “${each}”`);
    out[question] = each.slice(at + 1);
  }
  return out;
}

export const create: Command = {
  name: 'new',
  onNotebook: 'change',
  summary: 'Create a note',
  usage: [
    'new [<title>] [-] [--text <markdown>] [--tag <tag>]… [--folder <folder>] [--key <key>] [--template <template> [--answer <question>=<answer>]…]',
  ],
  description: [
    'Creates a note with a title, a markdown body (- reads it from stdin, or --text), tags and a folder (its path from the top, such as Projects/Garden, or its id). Notes in a folder with a key counter automatically get the next key unless --key is passed. Prints the new note’s id.',
    'With --template it starts from a template (its title or id; penmoss template ls lists them): its text filled in ({{title}}, {{date}} and the rest), tags and properties, the body given going after its text. Without a title, a template titled with placeholders names the note. Templater’s questions (penmoss template ls lists them) take --answer, one each; a question left out is its default.',
  ],
  flags: [
    TEXT,
    { name: 'tag', short: 't', type: 'list', value: 'tag', description: 'A tag (repeat for more)' },
    {
      name: 'folder',
      type: 'string',
      value: 'folder',
      description: 'The folder: path or id (default: the top level)',
    },
    {
      name: 'key',
      type: 'string',
      value: 'key',
      description: 'Explicit sequential key (e.g. PEN-342), overriding the folder counter',
    },
    {
      name: 'template',
      type: 'string',
      value: 'template',
      description: 'Start from this template (its title or id)',
    },
    {
      name: 'answer',
      type: 'list',
      value: 'question=answer',
      description: 'With --template, the answer to one of its questions (repeat for more)',
    },
  ],
  examples: [
    'echo "Buy seeds." | penmoss new "Garden plan" - --tag garden',
    'penmoss new "Ideas" --text "- one" --folder Projects',
    'penmoss new --template Meeting --folder Work',
    'penmoss new --template Standup --answer "Topic=Launch"',
  ],
  async run(context) {
    const positionals = [...context.positionals];
    const dash = positionals.at(-1) === '-';
    if (dash) positionals.pop();
    if (positionals.length > 1)
      throw new UsageError(`unexpected argument “${positionals[1]}” (quote a title with spaces)`);
    const title = positionals[0];
    const markdown =
      dash || context.string('text') !== undefined
        ? await context.content({ dash, what: 'body' })
        : '';
    const folderRef = context.string('folder');
    const folderId = folderRef === undefined ? null : await resolveFolder(context, folderRef);
    const key = context.string('key');
    const template = context.string('template');
    const answers = answersOf(context.list('answer'));
    if (template === undefined && Object.keys(answers).length > 0)
      throw new UsageError('--answer goes with --template');
    const input = {
      title,
      markdown,
      tags: context.list('tag').map(tagName).filter(Boolean),
      folderId,
      ...(key !== undefined ? { key } : {}),
    };
    let unanswered: string[] = [];
    const { reply, made } = await context.write((notebook) => {
      if (template === undefined) return { reply: notebook.create(input).reply, made: title };
      const created = notebook.createFromTemplate(template, input, null, null, answers);
      unanswered = created.unanswered;
      return { reply: created.reply, made: notebook.noteSummary(created.reply.id)?.title ?? title };
    });
    context.emit(
      {
        id: reply.id,
        ...(reply.key ? { key: reply.key } : {}),
        title: made ?? null,
        created: true,
        ...editJson(reply),
        ...(unanswered.length > 0 ? { unanswered } : {}),
      },
      () => [
        `Created ${reply.key ? `${reply.key} ` : ''}${named(made, reply.id)}${editTail(reply)}`,
        ...(unanswered.length > 0 ? [`Left at their defaults: ${unanswered.join(', ')}`] : []),
      ],
    );
  },
};

// --- append ---

export const append: Command = {
  name: 'append',
  onNotebook: 'change',
  summary: 'Add markdown at the end of a note or of a section',
  usage: ['append <note> (- | --text <markdown>) [--heading <heading>]'],
  description: [
    'Adds markdown at the end of the note, or at the end of the section under --heading (e.g. "Log" or "## Log"). Nothing already there changes, so no base version is needed.',
    NOTE_HELP,
  ],
  flags: [
    TEXT,
    {
      name: 'heading',
      type: 'string',
      value: 'heading',
      description: 'Append at the end of this section',
    },
  ],
  examples: ['echo "- Fixed the backup job" | penmoss append "Homelab log" - --heading Log'],
  async run(context) {
    const { ref, dash } = noteAndDash(context, 'the markdown');
    const markdown = await context.content({ dash, what: 'markdown to append' });
    if (!markdown.trim()) throw new UsageError('nothing to append: the markdown is empty');
    const note = await resolveNote(context, ref);
    const heading = context.string('heading');
    const reply = await sectionErrors(
      context.write((notebook) =>
        notebook.edit(
          note.id,
          { op: 'append', markdown, ...(heading !== undefined ? { heading } : {}) },
          null,
        ),
      ),
      note.id,
    );
    context.emit(
      editJson(reply),
      () => `Appended to ${named(note.title, note.id)}${editTail(reply)}`,
    );
  },
};

// --- edit ---

export const edit: Command = {
  name: 'edit',
  onNotebook: 'change',
  summary: 'Replace a section, or find and replace text',
  usage: [
    'edit <note> --section <heading> (- | --text <markdown>) [--mode replace|prepend|append] [--allow-empty] [--base <version>]',
    'edit <note> --replace <old> --with <new> [--all] [--scope text|markdown] [--base <version>]',
  ],
  description: [
    '--section replaces the content under a heading (the heading stays; subsections are part of it) with markdown from stdin (-) or --text; --mode prepend or append inserts at its start or end instead. Stdin is read only with -. Empty markdown, which would clear the section, is refused unless --allow-empty.',
    '--replace finds text and puts --with in its place: it must occur once unless --all. By default it matches prose, or the raw markdown when the text is only there (it holds a [[link]] or [text](address)); --scope text matches prose only, never where links point; --scope markdown matches the raw markdown.',
    'Both read the note first and send its baseVersion, so the edit only goes ahead if what it changes is still as read. Pass --base with the baseVersion an earlier `penmoss cat --json` gave to be safe across the time between reading and editing. If someone changed that part since, nothing is changed: the conflict is printed with the current text and the exit code is 5. Read the note again and redo the edit.',
    NOTE_HELP,
  ],
  flags: [
    {
      name: 'section',
      type: 'string',
      value: 'heading',
      description: 'The heading whose section to replace (e.g. "Plans" or "## Plans")',
    },
    {
      name: 'mode',
      type: 'string',
      value: 'mode',
      description: 'replace (default), prepend or append',
    },
    TEXT,
    {
      name: 'allow-empty',
      type: 'boolean',
      description: 'With --section: let empty markdown clear the section',
    },
    { name: 'replace', type: 'string', value: 'old', description: 'The exact text to find' },
    { name: 'with', type: 'string', value: 'new', description: 'What to put in its place' },
    { name: 'all', type: 'boolean', description: 'Replace every occurrence' },
    {
      name: 'scope',
      type: 'string',
      value: 'scope',
      description: 'text (prose only; default) or markdown',
    },
    {
      name: 'base',
      type: 'integer',
      value: 'version',
      description: 'The baseVersion your edit is based on (default: read now)',
    },
  ],
  examples: [
    'penmoss edit "Trip" --section Plans - < plans.md',
    'penmoss edit "Trip" --replace "Friday" --with "Saturday" --all',
  ],
  async run(context) {
    const section = context.string('section');
    const find = context.string('replace');
    const replacement = context.string('with');
    if ((section === undefined) === (find === undefined)) {
      throw new UsageError('use either --section <heading> or --replace <old> --with <new>');
    }
    if (find !== undefined && replacement === undefined)
      throw new UsageError('--replace needs --with <new>');
    if (find === undefined && replacement !== undefined)
      throw new UsageError('--with goes with --replace');
    if (section !== undefined) {
      for (const flag of ['all', 'scope']) {
        if (context.flags[flag] !== undefined)
          throw new UsageError(`--${flag} goes with --replace`);
      }
    } else {
      for (const flag of ['mode', 'text', 'allow-empty']) {
        if (context.flags[flag] !== undefined)
          throw new UsageError(`--${flag} goes with --section`);
      }
    }
    const { ref, dash } = noteAndDash(context, 'the section’s markdown');
    if (section === undefined && dash) throw new UsageError('- (stdin) goes with --section');
    const mode = context.string('mode') ?? 'replace';
    if (!['replace', 'prepend', 'append'].includes(mode))
      throw new UsageError('--mode must be replace, prepend or append');
    const scope = context.string('scope');
    if (scope !== undefined && scope !== 'text' && scope !== 'markdown')
      throw new UsageError('--scope must be text or markdown');
    const markdown =
      section === undefined
        ? null
        : await context.content({ dash, what: 'markdown for the section' });
    if (markdown !== null && !markdown.trim() && !context.bool('allow-empty')) {
      throw new UsageError(
        'the markdown for the section is empty, which would clear it: pass --allow-empty to do that',
      );
    }

    const note = await readContent(context, ref);
    const baseVersion = context.number('base') ?? note.baseVersion;
    const request = context.write((notebook) => {
      if (find === '') throw new LocalError(400, 'invalid_request', 'find must not be empty');
      return notebook.edit(
        note.id,
        section !== undefined
          ? {
              op: 'section',
              heading: section,
              markdown: markdown!,
              mode: mode as 'replace' | 'prepend' | 'append',
            }
          : {
              op: 'replace',
              find: find!,
              replace: replacement!,
              all: context.bool('all'),
              ...(scope === undefined ? {} : { scope }),
            },
        baseVersion,
      );
    });
    const reply = await conflictErrors(
      sectionErrors(
        request,
        note.id,
        find !== undefined && replacement !== undefined
          ? { title: note.title, find, replacement }
          : null,
      ),
      note,
      baseVersion,
    );
    context.emit(editJson(reply), () => `Edited ${named(note.title, note.id)}${editTail(reply)}`);
  },
};

/** Adds CLI-specific extras to a heading or text refusal (shared hints come from apiErrorOf). */
export async function sectionErrors<T>(
  request: Promise<T>,
  id: string,
  replacing: {
    readonly title: string | null;
    readonly find: string;
    readonly replacement: string;
  } | null = null,
): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === 'text_not_found') {
      // The title is the note's own property, not its text (#170 F10): say how to change it.
      const title = replacing?.title ?? null;
      const hint =
        replacing && title !== null && title.includes(replacing.find)
          ? `“${replacing.find}” is in the note’s title, which edit does not change. To change the title: penmoss rename ${id} ${shellWord(title.split(replacing.find).join(replacing.replacement))}`
          : `See the exact text with: penmoss cat ${id} --body`;
      throw new ApiError(error.status, error.code, error.message, error.details, [hint]);
    }
    throw error;
  }
}

/** A 409 printed so a person or an agent can redo the edit on the current text. */
async function conflictErrors<T>(
  request: Promise<T>,
  note: LocalNoteContent,
  base: number,
): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    const details = error.details ?? {};
    const hints: string[] = ['Nothing was changed.'];
    if (error.code === 'conflict') {
      if (typeof details['base'] === 'string') {
        hints.push(
          `--- in version ${base}, which your edit is based on:`,
          trimEnd(details['base']),
        );
      }
      if (typeof details['current'] === 'string') {
        hints.push('--- now:', trimEnd(details['current']));
      }
      if (details['truncated'] === true) hints.push('(cut at 4,000 characters)');
    }
    if (error.code === 'conflict' || error.code === 'base_unknown') {
      hints.push(
        `Read the note again (penmoss cat ${note.id}) and redo the edit on the current text.`,
      );
    }
    const message = `Conflict: ${error.message} (${error.code}).`;
    throw new ApiError(error.status, error.code, message, error.details, [
      ...error.hints,
      ...hints,
    ]);
  }
}

const trimEnd = (text: string) => text.replace(/\s+$/, '');

// --- rename ---

export const renameNote: Command = {
  name: 'rename',
  onNotebook: 'change',
  summary: 'Change a note’s title',
  usage: ['rename <note> <title> [--base <version>]'],
  description: [
    'Gives the note a new title, as Rename does in the apps; its id, links to it by id and its text stay. Its file in the repository is renamed at the next sync. An empty title is refused.',
    'With --base, the change is refused (exit 5) if the note changed since that version (penmoss cat <note> --json shows it).',
    NOTE_HELP,
  ],
  flags: [
    {
      name: 'base',
      type: 'integer',
      value: 'version',
      description: 'Refuse if the note changed since this version',
    },
  ],
  examples: ['penmoss rename "Garden plan" "Garden plan 2027"', 'penmoss rename 01J… "Ideas"'],
  async run(context) {
    const [ref, title, extra] = context.positionals;
    if (ref === undefined) throw new UsageError('missing note');
    if (title === undefined) throw new UsageError('missing title (quote a title with spaces)');
    if (extra !== undefined) {
      throw new UsageError(`unexpected argument “${extra}” (quote a title with spaces)`);
    }
    // Only bidi or format characters is empty too (#174 review).
    if (stripInvisible(title).trim() === '') throw new UsageError('the title must not be empty');
    const note = await resolveNote(context, ref);
    const base = context.number('base');
    const reply = await context.write((notebook) =>
      notebook.edit(note.id, propertiesOp({ title }), base ?? null),
    );
    context.emit(
      { ...editJson(reply), title },
      () => `Retitled ${named(note.title, note.id)} to “${title}”${editTail(reply)}`,
    );
  },
};

export const mv: Command = {
  name: 'mv',
  onNotebook: 'change',
  summary: 'Move a note to a folder',
  usage: ['mv <note> <folder>'],
  description: [
    'Moves the note into a folder: its path from the top (Projects/Garden, ignoring case), its id, or / for the top level. The folder must exist: mv does not create folders (penmoss folder new does). The note keeps its id and links. To move a folder: penmoss folder mv.',
    NOTE_HELP,
  ],
  flags: [],
  examples: ['penmoss mv "Garden plan" Projects/Garden', 'penmoss mv "Garden plan" /'],
  async run(context) {
    const [ref, folderRef] = context.args(['note', 'folder']);
    const note = await resolveNote(context, ref!);
    let folderId: string | null;
    try {
      folderId = await resolveFolder(context, folderRef!);
    } catch (error) {
      if (!(error instanceof CliError && error.code === 'folder_not_found')) throw error;
      throw new CliError(error.exitCode, error.message, error.code, error.details, [
        ...error.hints,
        'mv does not create folders: make it with penmoss folder new (or move the note to an existing one).',
      ]);
    }
    const reply = await context.write((notebook) => notebook.move(note.id, folderId));
    context.emit(
      reply,
      () =>
        `Moved ${named(note.title, note.id)} to ${folderId === null ? 'the top level' : folderRef!}.`,
    );
  },
};

// --- cp ---

export const cp: Command = {
  name: 'cp',
  onNotebook: 'change',
  summary: 'Copy or duplicate a note',
  usage: ['cp <note> [<folder>] [--no-tags]', 'cp <note> --duplicate'],
  description: [
    'Copies <note> into <folder> (or the top level if omitted) as a new note with its own id, keeping its text, title, tags, and attached pictures and files. Comments stay with the original. --no-tags leaves its tags behind.',
    'With --duplicate, makes a copy right after the note in its own folder titled "<title> (copy)", as Duplicate in the apps does. To copy a folder: penmoss folder cp.',
    NOTE_HELP,
  ],
  flags: [
    { name: 'no-tags', type: 'boolean', description: 'Leave the note’s tags behind' },
    {
      name: 'duplicate',
      type: 'boolean',
      description: 'Duplicate in place in the same folder with “(copy)” in the title',
    },
  ],
  examples: [
    'penmoss cp "Garden plan" Archive',
    'penmoss cp "Garden plan" / --no-tags',
    'penmoss cp "Garden plan" --duplicate',
  ],
  async run(context) {
    const [ref, folderRef] = context.args(['note', 'folder'], 1);
    const duplicate = context.bool('duplicate');
    const noTags = context.bool('no-tags');
    if (duplicate && (folderRef !== undefined || noTags)) {
      throw new UsageError('--duplicate takes only <note> (no folder or --no-tags)');
    }
    const note = await resolveNote(context, ref!);
    if (duplicate) {
      const made = await context.write((notebook) => notebook.duplicateNote(note.id));
      context.emit(
        made,
        () => `Duplicated ${named(note.title, note.id)} as ${named(made.title, made.id)}.`,
      );
      return;
    }
    const folderId = folderRef === undefined ? null : await resolveFolder(context, folderRef);
    const copied = await context.write((notebook) =>
      notebook.copyItems({ notes: [note.id] }, folderId, { tags: !noTags }),
    );
    const copyId = copied.notes[note.id]!;
    context.emit(
      {
        id: copyId,
        copiedFromId: note.id,
        folderId,
        ...(copied.missingFiles > 0 ? { missingFiles: copied.missingFiles } : {}),
      },
      () =>
        `Copied ${named(note.title, note.id)} to ${folderId === null ? 'the top level' : folderRef!} (${copyId}).`,
    );
  },
};

// --- trash (T42, A566) ---

export const trash: Command = {
  name: 'trash',
  onNotebook: 'change',
  summary: 'Move a note to Trash',
  usage: ['trash <note>'],
  description: [
    'Moves the note to the notebook’s Trash, as deleting it in the apps does: it leaves its folder, keeps its content and history, and can be restored in the apps or with penmoss restore. History shows the change under this clone’s writer. A note already in Trash stays there. Nothing deletes a note for good from the CLI: only you can, in the apps.',
    NOTE_HELP,
  ],
  flags: [],
  examples: ['penmoss trash "Old idea"'],
  async run(context) {
    const [ref] = context.args(['note']);
    const note = await resolveNote(context, ref!);
    // Idempotent (a note already in Trash answers as it was), so asking twice is safe.
    // The reply is trash_note's: deletedAt in ISO 8601, as every time --json prints.
    const reply = await context.write((notebook) => notebook.trash(note.id));
    context.emit(reply, () =>
      reply.alreadyInTrash
        ? `${named(note.title, note.id)} was in Trash already.`
        : `Moved ${named(note.title, note.id)} to Trash. Restore it with penmoss restore, or in the app’s Trash.`,
    );
  },
};

// --- tag ---

/** Adds (`tag add`) or removes (`tag rm`) tags on a note. */
