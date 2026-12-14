/** What the local MCP server's tool handlers share (T19 of PEN-219). */
import type { EditOp } from '@penmoss/model/edit-engine';
import { LocalError, type LocalNotebook } from '../notebook';
import type { LocalToolOutcome } from '../outcome';

export type Args = Record<string, unknown>;
export type Handler = (
  notebook: LocalNotebook,
  args: Args,
) => Promise<LocalToolOutcome> | LocalToolOutcome;

export const iso = (ms: number | null | undefined) =>
  typeof ms === 'number' && ms > 0 ? new Date(ms).toISOString() : null;

export function pick(args: Args, keys: readonly string[]): Args {
  const out: Args = {};
  for (const key of keys) if (args[key] !== undefined) out[key] = args[key];
  return out;
}

export function time(value: unknown): number | undefined {
  return typeof value === 'string' ? Date.parse(value) : undefined;
}

/** A note as read_note and get_daily_note give it: metadata as JSON, then the text (A150). */
export function noteOutcome(
  note: ReturnType<LocalNotebook['view']>,
  extra: Args = {},
): LocalToolOutcome {
  const partial = note.offset > 0 || note.nextOffset !== null;
  const meta = {
    id: note.id,
    ...(note.key ? { key: note.key } : {}),
    title: note.title,
    tags: note.tags,
    ...(note.description ? { description: note.description } : {}),
    // Custom properties, when it has any (PEN-208).
    ...(note.properties ? { properties: note.properties } : {}),
    ...(note.links.length > 0 ? { links: note.links } : {}),
    headings: note.headings,
    baseVersion: note.baseVersion,
    updatedAt: iso(note.updatedAt),
    ...(note.deleted ? { deleted: true } : {}),
    ...(note.heading === undefined ? {} : { heading: note.heading }),
    ...(partial ? { offset: note.offset, length: note.length } : {}),
    ...(note.nextOffset === null ? {} : { truncated: true, nextOffset: note.nextOffset }),
    // Content from a newer Penmoss: the body is only its text (A1493).
    ...(note.notice === undefined ? {} : { notice: note.notice }),
    ...extra,
  };
  return { data: { ...meta, body: note.text }, text: [JSON.stringify(meta), note.text] };
}

export function edited(reply: {
  id: string;
  key?: string;
  changed: boolean;
  baseVersion: number;
  summary?: string;
}) {
  return {
    data: {
      id: reply.id,
      ...(reply.key ? { key: reply.key } : {}),
      changed: reply.changed,
      baseVersion: reply.baseVersion,
      ...(reply.summary ? { summary: reply.summary } : {}),
    },
  };
}

export const edit =
  (op: (args: Args) => EditOp, requireBase = false): Handler =>
  (notebook, args) => {
    const base = (args['baseVersion'] as number | undefined) ?? null;
    if (requireBase && base === null) {
      throw new LocalError(428, 'base_required', 'baseVersion is required');
    }
    return edited(notebook.edit(args['id'] as string, op(args), base));
  };
