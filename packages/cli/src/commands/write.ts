/** new, append, edit, daily, mv and tag: changing notes, attributed to the clone’s writer. */
import { stripInvisible } from '@penmoss/core/invisible';
import {
  convertPropertyValue,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  type PropertyType,
  type PropertyValue,
} from '@penmoss/core/properties';
import {
  LocalError,
  propertiesOp,
  withoutUndo,
  type LocalNoteContent,
} from '@penmoss/git-notebook/local';
import { UsageError, type FlagSpec } from '../args';
import { group, type Command, type Context } from '../command';
import { ApiError, CliError, EXIT } from '../errors';
import { dim, editJson, editTail, iso, named } from '../format';
import { resolveFolder, resolveNote } from '../refs';
import { NOTE_ROW, noteJson, readContent } from './read';

/** `text` as one shell word (#174 review): single-quoted, so nothing in it is expanded. */
const shellWord = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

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

/** Adds what to do next to a heading or text refusal. */
async function sectionErrors<T>(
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
    const headings = Array.isArray(error.details?.['headings'])
      ? (error.details['headings'] as string[])
      : null;
    if (error.code === 'heading_not_found' || error.code === 'heading_ambiguous') {
      throw withHints(error, [
        headings && headings.length > 0
          ? `The note’s headings: ${headings.join(' | ')}. Name one exactly; "## Plans" picks a level.`
          : 'The note has no headings: append without --heading.',
      ]);
    }
    if (error.code === 'text_ambiguous') {
      throw withHints(error, [
        'Make --replace longer so it occurs once, or add --all to replace every occurrence.',
      ]);
    }
    if (error.code === 'text_not_found') {
      // The title is the note's own property, not its text (#170 F10): say how to change it.
      const title = replacing?.title ?? null;
      if (replacing && title !== null && title.includes(replacing.find)) {
        throw withHints(error, [
          `“${replacing.find}” is in the note’s title, which edit does not change. To change the title: penmoss rename ${id} ${shellWord(title.split(replacing.find).join(replacing.replacement))}`,
        ]);
      }
      throw withHints(error, [`See the exact text with: penmoss cat ${id} --body`]);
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

function withHints(error: ApiError, hints: readonly string[]): ApiError {
  return new ApiError(error.status, error.code, error.message, error.details, [
    ...error.hints,
    ...hints,
  ]);
}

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

// --- prop ---

/** A value typed on the command line, read as its type says, or as it reads (PEN-208). */
function propertyArgument(raw: string, type: string | undefined): PropertyValue {
  if (type !== undefined && !(PROPERTY_TYPES as readonly string[]).includes(type)) {
    throw new UsageError(`--type must be one of ${PROPERTY_TYPES.join(', ')}`);
  }
  if (type === 'list' || type === 'multiselect') {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (type === undefined) {
    if (raw === 'true' || raw === 'false') return raw === 'true';
    if (raw.trim() !== '' && Number.isFinite(Number(raw))) return Number(raw);
    return raw;
  }
  const converted = convertPropertyValue(raw, type as (typeof PROPERTY_TYPES)[number]);
  if (!converted.lossless)
    throw new UsageError(
      `“${raw}” is not a ${PROPERTY_TYPE_NAMES[type as PropertyType].toLowerCase()}`,
    );
  return converted.value;
}

/** A property's value as one line of text. */
const propertyText = (value: PropertyValue): string =>
  value === null
    ? ''
    : typeof value === 'string'
      ? value
      : Array.isArray(value)
        ? value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', ')
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);

/** A note's properties, or one of them (`prop get`). */
async function getProperty(context: Context): Promise<void> {
  const [ref, name] = context.args(['note', 'name'], 1);
  const content = await readContent(context, ref!);
  const properties = content.properties ?? {};
  if (name === undefined) {
    context.emit({ id: content.id, properties }, () =>
      Object.entries(properties)
        .map(([key, value]) => `${key}: ${propertyText(value)}`)
        .join('\n'),
    );
    return;
  }
  if (!(name in properties)) {
    throw new CliError(
      EXIT.NOT_FOUND,
      `${named(content.title, content.id)} has no property “${name}”.`,
      'not_found',
      undefined,
      [`List its properties with penmoss prop get ${shellWord(content.id)}.`],
    );
  }
  context.emit({ id: content.id, name, value: properties[name] ?? null }, () =>
    propertyText(properties[name] ?? null),
  );
}

/** Sets (`prop set`) or removes (`prop unset`) a note's properties. */
async function changeProperties(
  context: Context,
  ref: string,
  changes: Record<string, PropertyValue>,
  said: string,
): Promise<void> {
  const note = await resolveNote(context, ref);
  const reply = await context.write((notebook) =>
    notebook.edit(note.id, propertiesOp({ properties: changes }), context.number('base') ?? null),
  );
  context.emit(
    { ...editJson(reply), properties: changes },
    () => `${said} on ${named(note.title, note.id)}${editTail(reply)}`,
  );
}

/** A property's type and options as one line: `select: To Read, Reading`. */
function schemaLine(entry: {
  readonly name: string;
  readonly type: string;
  readonly options?: readonly { readonly value: string; readonly notes?: number }[];
}): string {
  const options = entry.options?.map((option) => option.value).join(', ');
  return `${entry.name}  ${entry.type}${options ? `: ${options}` : ''}`;
}

const notesWord = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`;

/** The type the notebook gives a property, shown or set (`prop type`). */
async function propertyType(context: Context): Promise<void> {
  const [name, type] = context.args(['name', 'type'], 2);
  const options = context.list('option');
  const renames = context.list('rename');
  const unset = context.bool('unset');
  if (type === undefined && !unset) {
    if (options.length > 0 || renames.length > 0) {
      throw new UsageError('--option and --rename need a type');
    }
    const { properties } = await context.read((notebook) => notebook.propertySchema());
    if (name === undefined) {
      context.emit({ properties }, () =>
        properties.length === 0
          ? 'No property has a type of its own: each note’s value says its type.'
          : properties.map(schemaLine),
      );
      return;
    }
    const entry = properties.find((each) => each.name === name);
    context.emit(entry ?? { name, type: null }, () =>
      entry
        ? [
            entry.type,
            ...(entry.options ?? []).map(
              (option) =>
                `  ${option.value}  ${option.notes} ${option.notes === 1 ? 'note' : 'notes'}`,
            ),
          ]
        : `${name} has no type of its own: each note’s value says its type.`,
    );
    return;
  }
  if (name === undefined) throw new UsageError('missing a property name');
  if (unset && type !== undefined) throw new UsageError('give a type or --unset, not both');
  const renamed: Record<string, string> = {};
  for (const each of renames) {
    const at = each.indexOf('=');
    if (at <= 0) throw new UsageError(`--rename takes old=new, not “${each}”`);
    renamed[each.slice(0, at)] = each.slice(at + 1);
  }
  const reply = await context.write((notebook) =>
    notebook.setPropertySchema({
      name,
      type: unset ? null : type,
      ...(options.length > 0 ? { options: options.map((value) => ({ value })) } : {}),
      ...(renames.length > 0 ? { renames: renamed } : {}),
    }),
  );
  context.emit(reply, () => [
    reply.type === null
      ? `${reply.name} has no type of its own now.`
      : schemaLine({ name: reply.name, type: reply.type, options: reply.options ?? [] }),
    ...(reply.notes.length > 0 ? [`Changed ${notesWord(reply.notes.length)}.`] : []),
  ]);
}

/**
 * Properties (PEN-208, PEN-377, B9): one group, as the app's Properties page and a note's
 * properties are one subject: `prop ls` the notebook's, `prop get`/`set`/`unset` a note's, and
 * `prop type`, `prop rename` and `prop rm` a property in every note.
 */
export const prop: Command = group({
  name: 'prop',
  onNotebook: true,
  summary: 'List, read and change properties, in a note or in every note',
  usage: [
    'prop ls',
    'prop get <note> [<name>]',
    'prop set <note> <name> <value> [--type <type>] [--base <version>]',
    'prop unset <note> <name>… [--base <version>]',
    'prop type [<name>]',
    'prop type <name> <type> [--option <text>…] [--rename <old>=<new>…]',
    'prop type <name> --unset',
    'prop rename <from> <to>',
    'prop rm <name>',
  ],
  description: [
    'A note’s properties are the fields in its frontmatter besides Penmoss’s own (status, rating, author …), as in Obsidian.',
    'ls lists every property the notebook’s notes have (Trash left out), as the app’s Properties page does: its name, its type and how many notes have it. get prints a note’s properties, or the value of one.',
    `set sets one: true and false are a checkbox, a number is a number, anything else is text. --type says what the value is: ${PROPERTY_TYPES.join(', ')}; a list or multiselect is its items separated by commas. A property the notebook gives a type (prop type) takes that type. unset removes them from the note. With --base, set and unset are refused (exit 5) if the note changed since that version (penmoss cat <note> --json shows it).`,
    'type shows the type the notebook gives a property in every note, or every such type; with a type it sets it. A select or multiselect without --option keeps its options and gains the values its notes hold. --option, repeated, gives its options in order: one left out is cleared from the notes that hold it, and --rename old=new renames one in them instead. --unset takes the type away.',
    'rename renames the property in every note that has it (Trash too) and in every base that names it. A note that already has <to> keeps one: equal values merge, lists join, an empty one takes the other; a different value keeps <to>’s (the old one stays in the note’s history), and the note is listed as kept. rm deletes the property, and its value, from every note that has it (Trash too), with its type and options. No note is deleted.',
    NOTE_HELP,
  ],
  flags: [
    { name: 'type', type: 'string', value: 'type', description: 'With set: the value’s type' },
    {
      name: 'base',
      type: 'integer',
      value: 'version',
      description: 'With set or unset: refuse if the note changed since this version',
    },
    {
      name: 'option',
      type: 'list',
      value: 'text',
      description: 'With type: an option, in order (repeat)',
    },
    {
      name: 'rename',
      type: 'list',
      value: 'old=new',
      description: 'With type: rename an option in every note (repeat)',
    },
    { name: 'unset', type: 'boolean', description: 'With type: take the property’s type away' },
  ],
  examples: [
    'penmoss prop ls',
    'penmoss prop get "The Overstory"',
    'penmoss prop set "The Overstory" status finished',
    'penmoss prop set "The Overstory" finished 2026-11-28 --type date',
    'penmoss prop set "The Overstory" genre "fiction, trees" --type list',
    'penmoss prop unset "The Overstory" lent',
    'penmoss prop type status select --option "To Read" --option Reading --option Finished',
    'penmoss prop rename status stage',
    'penmoss prop rm lent',
  ],
  subcommands: [
    {
      name: 'ls',
      async run(context) {
        context.args([]);
        const { properties } = await context.read((notebook) => notebook.listProperties());
        context.emit({ properties }, () =>
          properties.length === 0
            ? 'No note has a property.'
            : properties.map(
                (row) =>
                  `${schemaLine({ name: row.name, type: row.type, options: row.options })}  ${notesWord(row.notes)}`,
              ),
        );
      },
    },
    { name: 'get', run: getProperty },
    {
      name: 'set',
      changes: true,
      async run(context) {
        const [ref, name, raw, extra] = context.positionals;
        if (ref === undefined) throw new UsageError('missing note');
        if (name === undefined) throw new UsageError('missing property name');
        if (raw === undefined) throw new UsageError(`missing a value for “${name}”`);
        if (extra !== undefined) {
          throw new UsageError(`unexpected argument “${extra}” (quote a value with spaces)`);
        }
        await changeProperties(
          context,
          ref,
          { [name]: propertyArgument(raw, context.string('type')) },
          `Set ${name}`,
        );
      },
    },
    {
      name: 'unset',
      changes: true,
      async run(context) {
        const [ref, ...names] = context.positionals;
        if (ref === undefined) throw new UsageError('missing note');
        if (names.length === 0) throw new UsageError('missing property name');
        await changeProperties(
          context,
          ref,
          Object.fromEntries(names.map((name) => [name, null])),
          `Removed ${names.join(', ')}`,
        );
      },
    },
    {
      name: 'type',
      changes: true,
      run: propertyType,
    },
    {
      name: 'rename',
      changes: true,
      async run(context) {
        const [from, to] = context.args(['from', 'to']);
        const reply = withoutUndo(
          await context.write((notebook) => notebook.renameProperty({ from: from!, to: to! })),
        );
        context.emit(reply, () => [
          `Renamed ${reply.from} to ${reply.to} in ${notesWord(reply.notes.length)}${reply.bases.length > 0 ? ` and ${reply.bases.length} ${reply.bases.length === 1 ? 'base' : 'bases'}` : ''}.`,
          ...(reply.kept.length > 0
            ? [`${notesWord(reply.kept.length)} already had a different ${reply.to}, and kept it.`]
            : []),
        ]);
      },
    },
    {
      name: 'rm',
      aliases: ['delete'],
      changes: true,
      async run(context) {
        const [name] = context.args(['name']);
        const reply = withoutUndo(
          await context.write((notebook) => notebook.deleteProperty({ name: name! })),
        );
        context.emit(reply, () => `Deleted ${reply.name} from ${notesWord(reply.notes.length)}.`);
      },
    },
  ],
});

// --- daily ---

export const daily: Command = {
  name: 'daily',
  onNotebook: 'change',
  summary: 'Print today’s daily note, or append to it',
  usage: [
    'daily [--date <YYYY-MM-DD>] [--weekly] [--body]',
    'daily --append (- | <markdown>) [--heading <heading>] [--date <YYYY-MM-DD>] [--weekly]',
  ],
  description: [
    'Gets today’s daily note (“today” in your time zone setting), creating it from your template and filing it under Journal as the apps do if no device has yet, and prints its markdown (--body: without frontmatter).',
    '--append adds markdown at its end, or at the end of the section under --heading; --append - reads it from stdin. --date picks another day; --weekly the weekly note of the week holding it.',
  ],
  flags: [
    {
      name: 'append',
      type: 'string',
      value: 'markdown',
      description: 'Append this markdown; - reads it from stdin',
    },
    {
      name: 'heading',
      type: 'string',
      value: 'heading',
      description: 'With --append: at the end of this section',
    },
    {
      name: 'date',
      type: 'string',
      value: 'YYYY-MM-DD',
      description: 'Another day (default: today)',
    },
    { name: 'weekly', type: 'boolean', description: 'The weekly note instead' },
    { name: 'body', type: 'boolean', description: 'Print only the body, without frontmatter' },
  ],
  examples: [
    'echo "- Shipped the CLI" | penmoss daily --append -',
    'penmoss daily --append "Call the vet" --heading Tasks',
    'penmoss daily --date 2026-10-01 --body',
  ],
  async run(context) {
    context.args([]);
    const date = context.string('date');
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw new UsageError('--date must be YYYY-MM-DD');
    const appendArg = context.string('append');
    const heading = context.string('heading');
    if (appendArg === undefined && heading !== undefined)
      throw new UsageError('--heading goes with --append');
    if (appendArg !== undefined && context.bool('body'))
      throw new UsageError('--body goes without --append');
    const markdown = appendArg === '-' ? await context.io.stdin.read() : appendArg;
    if (markdown !== undefined && !markdown.trim())
      throw new UsageError('nothing to append: the markdown is empty');

    const kind = context.bool('weekly') ? 'weekly' : 'daily';
    const note = await context.write((notebook) =>
      notebook.daily({ period: kind, ...(date !== undefined ? { date } : {}) }),
    );
    const period = 'date' in note ? { date: note.date } : { week: note.week };
    const label = 'date' in note ? `daily note ${note.date}` : `weekly note ${note.week}`;
    if (markdown === undefined) {
      if (note.created && !context.json) context.note(`(Created the ${label} from your template.)`);
      if (note.notice && !context.json) context.note(note.notice);
      context.emit(
        noteJson(note, {
          kind: note.kind,
          ...period,
          timeZone: note.timeZone,
          created: note.created,
          ...(note.restoredFromTrash ? { restoredFromTrash: true } : {}),
        }),
        () => (context.bool('body') ? note.body : note.markdown),
      );
      return;
    }
    const reply = await sectionErrors(
      // No base, as `append` passes none (A170): adding at the end changes nothing already
      // there, and a base would refuse it whenever the section changed since the read above.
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
      { ...editJson(reply), kind: note.kind, ...period, created: note.created },
      () =>
        `Appended to ${label} (${note.id})${editTail(reply)}${note.created ? ' · created from your template' : ''}`,
    );
  },
};

// --- mv ---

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
async function tagNote(context: Context, removing: boolean): Promise<void> {
  const [ref, ...given] = context.positionals;
  if (ref === undefined) throw new UsageError('missing note');
  const tags = given.map(tagName).filter(Boolean);
  if (tags.length === 0) throw new UsageError(`missing a tag to ${removing ? 'remove' : 'add'}`);
  const note = await resolveNote(context, ref);
  const reply = await context.write((notebook) =>
    notebook.edit(
      note.id,
      { op: 'tag', add: removing ? [] : tags, remove: removing ? tags : [] },
      null,
    ),
  );
  const change = tags.map((each) => `${removing ? '-' : '+'}#${each}`).join(' ');
  context.emit(
    editJson(reply),
    () => `Tagged ${named(note.title, note.id)}: ${change}${editTail(reply)}`,
  );
}

/**
 * Tags (B9): one group, `tag ls` the notebook's tags or a tag's notes, `tag add` and `tag rm` a
 * note's, and `tag rename` a tag in every note.
 */
export const tag: Command = group({
  name: 'tag',
  onNotebook: true,
  summary: 'List tags, tag a note, or rename a tag in every note',
  usage: [
    'tag ls [<tag>]',
    'tag add <note> <tag>…',
    'tag rm <note> <tag>…',
    'tag rename <from> <to> [--merge]',
  ],
  description: [
    'ls lists every tag with its note count, or with a tag the notes that have it (nested tags included).',
    'add and rm add and remove tags (with or without #) in the note’s properties. Tags nest with /, e.g. projects/garden. #tags written in the text stay.',
    'rename renames the tag in every note that has it, nested tags included (projects/garden follows projects). Renaming to a tag that exists merges the two, and needs --merge (exit 5 without it). The rename is an edit of each note, so it is not in the notebook’s Agent activity: each note’s History reverts its part (Revert this edit), and the repository’s history keeps every change.',
    NOTE_HELP,
  ],
  flags: [
    {
      name: 'merge',
      type: 'boolean',
      description: 'With rename: merge into a tag that exists already',
    },
  ],
  examples: [
    'penmoss tag ls',
    'penmoss tag ls homelab',
    'penmoss tag add "Garden plan" garden projects/2027',
    'penmoss tag rm "Garden plan" someday',
    'penmoss tag rename veg vegetables --merge',
  ],
  subcommands: [
    {
      name: 'ls',
      async run(context) {
        const [wanted] = context.args(['tag'], 1);
        const { color } = context;
        if (wanted === undefined) {
          const { tags } = await context.read((notebook) => notebook.tags());
          context.emit({ tags }, () =>
            tags.length > 0
              ? tags.map((each) => `#${each.name}  ${dim(String(each.notes), color)}`)
              : 'No tags yet.',
          );
          return;
        }
        const listed = await context.read((notebook) => notebook.tagged(tagName(wanted)));
        context.emit(
          {
            tag: listed.tag,
            notes: listed.notes.map((note) => ({
              id: note.id,
              title: note.title,
              updatedAt: iso(note.updatedAt),
            })),
          },
          () =>
            listed.notes.length > 0
              ? listed.notes.map((note) => NOTE_ROW(note.id, note.title, note.updatedAt, color))
              : `No notes tagged #${listed.tag}.`,
        );
      },
    },
    { name: 'add', changes: true, run: (context) => tagNote(context, false) },
    { name: 'rm', aliases: ['remove'], changes: true, run: (context) => tagNote(context, true) },
    {
      name: 'rename',
      changes: true,
      async run(context) {
        const [from, to] = context.args(['from', 'to']);
        const reply = await context.write((notebook) =>
          notebook.renameTag({
            from: tagName(from!),
            to: tagName(to!),
            merge: context.bool('merge'),
          }),
        );
        context.emit(
          reply,
          () => `Renaming #${reply.from} to #${reply.to} in ${notesWord(reply.notes.length)}.`,
        );
      },
    },
  ],
});
