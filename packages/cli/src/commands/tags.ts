/** tag: listing, adding, removing, renaming, deleting and describing tags. */
import { counted } from '@penmoss/core/words';
import { UsageError } from '../args';
import { group, type Command, type Context } from '../command';
import { dim, editJson, editTail, iso, named } from '../format';
import { resolveNote } from '../refs';
import { NOTE_ROW } from './notes-read';

const NOTE_HELP =
  'A note is its id or its exact title, ignoring the case of A–Z only; a title several notes share is an error listing their ids.';
const tagName = (tag: string) => tag.trim().replace(/^#/, '');
const notesWord = (n: number) => counted(n, 'note');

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
  summary: 'List, describe, apply, rename or delete tags',
  usage: [
    'tag ls [<tag>]',
    'tag describe [<tag>…]',
    'tag add <note> <tag>…',
    'tag rm <note> <tag>…',
    'tag rename <from> <to> [--merge]',
    'tag delete <tag>',
  ],
  description: [
    'ls lists every tag with its note count, or with a tag the notes that have it (nested tags included). describe shows each tag’s description (all tags, or the named ones and those nested under them).',
    'add and rm add and remove tags (with or without #) in the note’s properties. Tags nest with /, e.g. projects/garden. #tags written in the text stay.',
    'rename renames the tag in every note that has it, nested tags included (projects/garden follows projects). Renaming to a tag that exists merges the two, and needs --merge (exit 5 without it). The rename is an edit of each note, so it is not in the notebook’s Agent activity: each note’s History reverts its part (Revert this edit), and the repository’s history keeps every change.',
    'delete removes a tag and any nested tags from every note in the notebook (Trash included), without deleting any note.',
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
    'penmoss tag describe projects/garden',
    'penmoss tag add "Garden plan" garden projects/2027',
    'penmoss tag rm "Garden plan" someday',
    'penmoss tag rename veg vegetables --merge',
    'penmoss tag delete someday',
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
    {
      name: 'describe',
      async run(context) {
        const wanted = context.positionals.map(tagName).filter(Boolean);
        const { tags } = await context.read((notebook) =>
          notebook.describeTags(wanted.length > 0 ? wanted : undefined),
        );
        const { color } = context;
        context.emit({ tags }, () =>
          tags.length === 0
            ? wanted.length > 0
              ? 'No matching tags.'
              : 'No tags yet.'
            : tags.map((each) =>
                each.description
                  ? `#${each.name}  ${dim(notesWord(each.notes), color)}  ${each.description}`
                  : `#${each.name}  ${dim(notesWord(each.notes), color)}`,
              ),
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
    {
      name: 'delete',
      changes: true,
      async run(context) {
        const [wanted] = context.args(['tag']);
        const reply = await context.write((notebook) =>
          notebook.deleteTag({ tag: tagName(wanted!) }),
        );
        context.emit(reply, () => `Deleted #${reply.tag} from ${notesWord(reply.notes.length)}.`);
      },
    },
  ],
});
