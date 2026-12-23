/** prop: reading, changing and typing note properties. */
import {
  convertPropertyValue,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  type PropertyType,
  type PropertyValue,
} from '@penmoss/core/properties';
import { counted } from '@penmoss/core/words';
import { propertiesOp, withoutUndo } from '@penmoss/git-notebook/local';
import { UsageError } from '../args';
import { group, type Command, type Context } from '../command';
import { CliError, EXIT } from '../errors';
import { editJson, editTail, named } from '../format';
import { resolveNote } from '../refs';
import { readContent } from './notes-read';
import { shellQuote } from '@penmoss/core/words';

const NOTE_HELP =
  'A note is its id or its exact title, ignoring the case of A–Z only; a title several notes share is an error listing their ids.';

// --- prop ---

/** A number as people write one. */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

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
    // Only a number that reads back as typed: 007, 1e5 and a 20-digit id stay text.
    return PLAIN_NUMBER.test(raw) && String(Number(raw)) === raw ? Number(raw) : raw;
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
  if (!Object.hasOwn(properties, name)) {
    throw new CliError(
      EXIT.NOT_FOUND,
      `${named(content.title, content.id)} has no property “${name}”.`,
      'not_found',
      undefined,
      [`List its properties with penmoss prop get ${shellQuote(content.id)}.`],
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

const notesWord = (n: number) => counted(n, 'note');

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
              (option) => `  ${option.value}  ${counted(option.notes ?? 0, 'note')}`,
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
      changes: (positionals, flags) => positionals.length >= 2 || flags['unset'] === true,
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
          `Renamed ${reply.from} to ${reply.to} in ${notesWord(reply.notes.length)}${reply.bases.length > 0 ? ` and ${counted(reply.bases.length, 'base')}` : ''}.`,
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
