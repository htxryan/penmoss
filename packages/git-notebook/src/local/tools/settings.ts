/**
 * Settings, property schema and tag MCP tool specs.
 */
import { PROPERTY_OPTION_COLOURS, PROPERTY_TYPES } from '@penmoss/core/properties';
import { normaliseTag } from '@penmoss/core/tags';
import { LocalError } from '../catalog';
import { withoutUndo } from '../property-changes';
import {
  BASE_VERSION,
  ID,
  READ,
  TAGS,
  WRITE,
  answerData,
  answerList,
  defaultSpanMerge,
  edit,
  iso,
  object,
  withSkipped,
  type ToolSpec,
} from './shared';

export const SETTINGS_TOOLS: readonly ToolSpec[] = [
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
    spans: true,
    handler: (notebook) => ({ data: notebook.settings() }),
    merge: ({ ok, skipped }) =>
      withSkipped(
        {
          data: {
            notebooks: ok.map((answer) => ({
              notebook: answer.notebook.name,
              ...answerData(answer),
            })),
          },
        },
        skipped,
      ),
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
    handler: (notebook, args) => {
      const set = args['set'] as Record<string, unknown>;
      let base = args['base'] as Record<string, unknown> | undefined;
      if (base === undefined) {
        const now = notebook.settings().settings;
        base = Object.fromEntries(Object.keys(set).map((key) => [key, now[key] ?? null]));
      }
      return { data: notebook.changeSettings({ set, base }) };
    },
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
    spans: true,
    handler: (notebook) => ({ data: notebook.propertySchema() }),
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
    handler: (notebook, args) => ({
      data: notebook.setPropertySchema({
        name: args['name'],
        type: args['type'],
        options: args['options'],
        renames: args['renames'],
      }),
    }),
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
    spans: true,
    handler: (notebook) => ({ data: notebook.listProperties() }),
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
    // The undo id is the app's (its toast's Undo), not an agent's.
    handler: (notebook, args) => ({
      data: withoutUndo(notebook.renameProperty({ from: args['from'], to: args['to'] })),
    }),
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
    handler: (notebook, args) => ({
      data: withoutUndo(notebook.deleteProperty({ name: args['name'] })),
    }),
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
    spans: true,
    handler: (notebook, args) => {
      if (args['tag'] === undefined) return { data: notebook.tags() };
      const tag = normaliseTag(args['tag'] as string);
      if (!tag) throw new LocalError(400, 'invalid_request', 'tag is not a valid tag name');
      const listed = notebook.tagged(tag);
      return {
        data: {
          ...listed,
          notes: listed.notes.map((note) => ({ ...note, updatedAt: iso(note.updatedAt) })),
        },
      };
    },
    merge: ({ args, ok, skipped }) => {
      if (args['tag'] !== undefined) return defaultSpanMerge(ok, skipped);
      const tags = new Map<
        string,
        { name: string; notes: number; description?: string; notebooks: string[] }
      >();
      for (const answer of ok) {
        for (const tag of answerList(answer, 'tags')) {
          const tagName = String(tag['name']);
          const entry = tags.get(tagName) ?? { name: tagName, notes: 0, notebooks: [] };
          entry.notes += typeof tag['notes'] === 'number' ? tag['notes'] : 0;
          if (entry.description === undefined && typeof tag['description'] === 'string') {
            entry.description = tag['description'];
          }
          entry.notebooks.push(answer.notebook.name);
          tags.set(tagName, entry);
        }
      }
      return withSkipped(
        {
          data: {
            tags: [...tags.values()].sort(
              (a, b) => b.notes - a.notes || a.name.localeCompare(b.name),
            ),
          },
        },
        skipped,
      );
    },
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
    spans: true,
    handler: (notebook, args) => {
      try {
        return { data: notebook.describeTags(args['tags'] as string[] | undefined) };
      } catch (error) {
        if (error instanceof LocalError && error.status === 400) {
          return {
            result: 'invalid',
            error: `${error.message}. A tag is letters, digits, - and _, nested with /.`,
          };
        }
        throw error;
      }
    },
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
    handler: (notebook, args) => ({
      data: notebook.renameTag({
        from: args['from'] as string,
        to: args['to'] as string,
        merge: args['merge'] === true,
      }),
    }),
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
    handler: (notebook, args) => ({ data: notebook.deleteTag({ tag: args['tag'] as string }) }),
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
    route: { note: true },
    handler: edit((args) => ({
      op: 'tag',
      add: (args['add'] as string[] | undefined) ?? [],
      remove: (args['remove'] as string[] | undefined) ?? [],
    })),
  },
];
