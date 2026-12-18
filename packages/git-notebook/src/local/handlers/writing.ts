/** The local MCP server's note-writing tools: create, edit, move, copy, trash and attach. */
import { sha256HexText } from '@penmoss/core/attachments';
import type { SectionMode } from '@penmoss/model/edit-engine';
import { CREATE_RETRY_WINDOW_MS, propertiesOp } from '../notebook';
import { type Args, type Handler, edit, edited, pick } from './shared';

/** create_note's idempotency key: the agent's own, or one derived from the arguments (A135). */
async function createKey(args: Args): Promise<{ key: string; ttlMs: number | null }> {
  if (typeof args['idempotencyKey'] === 'string')
    return { key: args['idempotencyKey'], ttlMs: null };
  const canonical = JSON.stringify([
    args['title'] ?? null,
    args['markdown'] ?? '',
    args['tags'] ?? [],
    args['folderId'] ?? null,
    // Only when given, so a key made before properties (PEN-208) stays the same.
    ...(args['properties'] !== undefined ? [args['properties']] : []),
    ...(args['key'] !== undefined ? [{ key: args['key'] }] : []),
    ...(args['template'] !== undefined ? [{ template: args['template'] }] : []),
  ]);
  const hex = (await sha256HexText(canonical)).slice(0, 32);
  return { key: `mcp-auto:${hex}`, ttlMs: CREATE_RETRY_WINDOW_MS };
}

export const WRITING_HANDLERS: Readonly<Record<string, Handler>> = {
  create_note: async (notebook, args) => {
    const { key, ttlMs } = await createKey(args);
    const input = {
      title: args['title'] as string | undefined,
      ...(args['key'] !== undefined ? { key: args['key'] as string | null } : {}),
      markdown: (args['markdown'] as string | undefined) ?? '',
      tags: (args['tags'] as string[] | undefined) ?? [],
      folderId: (args['folderId'] as string | undefined) ?? null,
      properties: args['properties'] as Record<string, unknown> | undefined,
    };
    // From a template (PEN-363): filled, its tags and properties added.
    if (typeof args['template'] === 'string') {
      const made = notebook.createFromTemplate(args['template'], input, key, ttlMs);
      return {
        data: {
          ...edited(made.reply).data,
          created: made.status === 201,
          templateId: made.template,
        },
      };
    }
    const made = notebook.create(input, key, ttlMs);
    return { data: { ...edited(made.reply).data, created: made.status === 201 } };
  },
  merge_notes: (notebook, args) => {
    const into = notebook.noteIdOf(args['into'] as string);
    const merged = notebook.mergeNotes(
      args['id'] as string,
      into,
      args['place'] === 'start' ? 'start' : 'end',
    );
    return { data: { ...merged, shortId: notebook.refNamer()(merged.id) } };
  },
  set_note_key: (notebook, args) => ({
    data: notebook.setNoteKey(args['id'] as string, {
      ...(args['key'] !== undefined ? { key: args['key'] as string | null } : {}),
      ...(args['reassign'] === true ? { reassign: true } : {}),
    }),
  }),
  append_to_note: edit((args) => ({
    op: 'append',
    markdown: args['markdown'] as string,
    ...(args['heading'] !== undefined ? { heading: args['heading'] as string } : {}),
  })),
  update_section: edit(
    (args) => ({
      op: 'section',
      heading: args['heading'] as string,
      markdown: args['markdown'] as string,
      mode: (args['mode'] as SectionMode | undefined) ?? 'replace',
    }),
    true,
  ),
  replace_text: edit(
    (args) => ({
      op: 'replace',
      find: args['find'] as string,
      replace: args['replace'] as string,
      all: args['all'] === true,
      // Unset: prose, else the markdown when find is only there (PEN-282).
      ...(args['scope'] === undefined ? {} : { scope: args['scope'] as 'text' | 'markdown' }),
    }),
    // Without baseVersion, find matching exactly where it says is the guard (PEN-283).
    false,
  ),
  set_properties: edit((args) =>
    propertiesOp(pick(args, ['title', 'tags', 'description', 'properties'])),
  ),
  tag_note: edit((args) => ({
    op: 'tag',
    add: (args['add'] as string[] | undefined) ?? [],
    remove: (args['remove'] as string[] | undefined) ?? [],
  })),
  move_note: (notebook, args) => ({
    data: notebook.move(args['id'] as string, args['folderId'] as string | null),
  }),
  duplicate_note: (notebook, args) => {
    const made = notebook.duplicateNote(args['id'] as string);
    return { data: { ...made, shortId: notebook.refNamer()(made.id) } };
  },
  copy_note: async (notebook, args) => {
    const id = args['id'] as string;
    const folderId = (args['folderId'] as string | null | undefined) ?? null;
    const copied = await notebook.copyItems({ notes: [id] }, folderId, {
      tags: args['tags'] !== false,
    });
    const copy = copied.notes[id]!;
    return {
      data: {
        id: copy,
        shortId: notebook.refNamer()(copy),
        copiedFromId: id,
        folderId,
        ...(copied.missingFiles > 0 ? { missingFiles: copied.missingFiles } : {}),
      },
    };
  },
  // Internal steps of a move or copy between two notebooks (PEN-217): the router runs each on
  // its notebook, under its lock and as the calling session. Never listed.
  trash_note: (notebook, args) => ({ data: notebook.trash(args['id'] as string) }),
  restore_note: (notebook, args) => ({ data: notebook.restore(args['id'] as string) }),
  attach_file: async (notebook, args) => ({
    data: await notebook.attach({
      id: args['id'] as string,
      name: args['name'] as string,
      data: args['data'] as string,
      ...(args['alt'] === undefined ? {} : { alt: args['alt'] as string }),
      ...(args['heading'] === undefined ? {} : { heading: args['heading'] as string }),
    }),
  }),
};
