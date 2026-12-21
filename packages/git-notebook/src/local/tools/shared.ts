/**
 * Shared types, schema atoms, handler helpers and multi-notebook span merge helpers for MCP
 * `ToolSpec`s (T3 of PEN-401). Every tool carries its definition, handler, routing, merge and
 * freshness metadata in one spec; a tool without a handler fails to compile.
 */
import { bestEffort } from '@penmoss/core/best-effort';
import type { EditOp } from '@penmoss/model/edit-engine';
import { LocalError, type LocalNotebook } from '../notebook';
import type { LocalToolOutcome } from '../outcome';
import type { ObjectSchema, Schema } from './schema';

export type Args = Record<string, unknown>;

export type Handler = (
  notebook: LocalNotebook,
  args: Args,
) => Promise<LocalToolOutcome> | LocalToolOutcome;

/** A notebook served by the multi-notebook router (its name and short-id tag). */
export interface ServedNotebook {
  readonly name: string;
  /** The 4 characters its short ids start with (PEN-69); null before its first sync. */
  readonly tag: string | null;
}

/** One notebook's outcome when a reading tool spans several notebooks. */
export interface SpanAnswer {
  readonly notebook: ServedNotebook;
  readonly outcome: LocalToolOutcome;
}

export interface SpanSkipped {
  readonly notebook: string;
  readonly reason: string;
}

interface SpanMergeContext {
  readonly args: Args;
  readonly ok: readonly SpanAnswer[];
  readonly served: readonly ServedNotebook[];
  readonly skipped: readonly SpanSkipped[];
}

type ToolMerge = (context: SpanMergeContext) => LocalToolOutcome;

/** Which notebook a multi-notebook call runs on when it names a note or folder. */
type ToolRoute =
  | { readonly note: true }
  | {
      readonly folder: string;
      /** Other folder arguments that must live in the same notebook (`cross_notebook`). */
      readonly sameNotebook?: readonly string[];
    };

/** How a tool moves or copies a note or folder into another notebook (PEN-217). */
interface ToolTransfer {
  readonly what: 'note' | 'folder';
  readonly into: string;
  readonly move: boolean;
  /** Arguments that belong only to a same-notebook move and are refused across notebooks. */
  readonly rejectAcross?: readonly string[];
}

/** What a tool is, without its handler (used by `LIST_PLUGINS` and metadata consumers). */
export interface ToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: ObjectSchema;
  /** Changes notes: the server saves the clone after it and pushes soon (A825). */
  readonly write: boolean;
  /** Non-edit tools that may still write (e.g. creating today's journal, marking a thread seen). */
  readonly writesLock?: boolean;
  readonly annotations: {
    readonly title?: string;
    readonly readOnlyHint: boolean;
    readonly destructiveHint?: boolean;
    readonly idempotentHint?: boolean;
    readonly openWorldHint: false;
  };
  /** Appended to an arguments error (what the agent should have sent). */
  readonly hint?: string;
  /** Its words where one server serves several notebooks (`withNotebookArgument`), when they differ. */
  readonly several?: string;
  /** Which notebook a call runs on: the note its `id` names, or the folder an argument names. */
  readonly route?: ToolRoute;
  /** Whether a multi-notebook call without a note, folder or notebook spans every notebook. */
  readonly spans?: boolean;
  /** Custom merge when spanning several notebooks; default concatenates array fields. */
  readonly merge?: ToolMerge;
  /** Moves or copies a note or folder across notebooks when `toNotebook` or destination names another. */
  readonly transfer?: ToolTransfer;
  /** Whether the answer includes `pulledAt` when the host reports freshness (PEN-284). */
  readonly saysPulled?: boolean;
}

/** A complete MCP tool: definition, routing/merge metadata and a required handler. */
export interface ToolSpec extends ToolDefinition {
  readonly handler: Handler;
}

// --- shared schema atoms ---

export const ID: Schema = {
  type: 'string',
  maxLength: 80,
  description:
    'The note id (26 characters), its short id (e.g. K7QD-9HTF2CXA), or its sequential key (e.g. PEN-342), from search_notes, list_recent or list_folder.',
};

export const FOLDER_ID: Schema = {
  type: 'string',
  maxLength: 80,
  description: 'The folder’s id, from list_folder.',
};

/** Where a folder tool's folder goes: `folderId`, which means the same in every tool (A1746). */
export const INTO_FOLDER = (what: string): Schema => ({
  type: ['string', 'null'],
  description: `The folder ${what}; null for the top level.`,
});

export const VERSION_ID: Schema = {
  type: 'integer',
  minimum: 1,
  description: 'A version id from get_history.',
};

export const BASE_VERSION: Schema = {
  type: 'integer',
  minimum: 1,
  description:
    'The baseVersion your last read_note (or last edit of this note) returned: the version your edit is based on.',
};

export const MARKDOWN: Schema = {
  type: 'string',
  description:
    'Markdown (CommonMark plus GFM tables and task lists). [[Note title]] links to another note.',
};

export const TAGS: Schema = {
  type: 'array',
  maxItems: 100,
  items: { type: 'string', maxLength: 200 },
  description: 'Tag names without #, e.g. ["homelab", "projects/garden"] (nested with /).',
};

export const object = (
  properties: Record<string, Schema>,
  required: readonly string[] = [],
): ObjectSchema => ({
  type: 'object',
  properties,
  ...(required.length > 0 ? { required } : {}),
  additionalProperties: false,
});

export const READ = { readOnlyHint: true, openWorldHint: false } as const;
export const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

/** Every reading tool's pull (A1784): the agent asks for the newest notes once a turn. */
const PULL: Schema = {
  type: 'boolean',
  description:
    'true: pull from the remote first, for changes made on other devices. Pass it on your first call of a turn, not on every call.',
};

/** Adds `pull` to every read-only tool in `tools`. */
export const withPull = <T extends ToolDefinition>(tools: readonly T[]): readonly T[] =>
  tools.map((tool) =>
    tool.annotations.readOnlyHint
      ? {
          ...tool,
          inputSchema: {
            ...tool.inputSchema,
            properties: { ...tool.inputSchema.properties, pull: PULL },
          },
        }
      : tool,
  );

// --- shared handler helpers ---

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

// --- shared multi-notebook span merge helpers ---

export const answerData = (answer: SpanAnswer): Record<string, unknown> =>
  'data' in answer.outcome ? answer.outcome.data : {};

export const answerList = (answer: SpanAnswer, key: string): Record<string, unknown>[] => {
  const value = answerData(answer)[key];
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
};

/** The notebook's name on each item of a list. */
export function named(items: unknown, notebook: string): unknown {
  if (!Array.isArray(items)) return items;
  return items.map((item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? { notebook, ...(item as Record<string, unknown>) }
      : item,
  );
}

/** An ISO time to sort by, newest last: '' for none. */
export const stamp = (value: unknown): string => (typeof value === 'string' ? value : '');

/** When each notebook's copy last pulled from its remote (PEN-284), when the hosts say. */
export function pulled(ok: readonly SpanAnswer[]): {
  pulled?: { notebook: string; at: unknown }[];
} {
  const each = ok.flatMap((answer) =>
    'data' in answer.outcome && 'pulledAt' in answer.outcome.data
      ? [{ notebook: answer.notebook.name, at: answer.outcome.data['pulledAt'] }]
      : [],
  );
  return each.length > 0 ? { pulled: each } : {};
}

/** An outcome of one notebook, saying which. */
export function onNotebook(outcome: LocalToolOutcome, notebook: string): LocalToolOutcome {
  if ('error' in outcome) return outcome;
  const data = { notebook, ...outcome.data };
  const images = outcome.images ? { images: outcome.images } : {};
  if (!outcome.text) return { data, ...images };
  const [first, ...rest] = outcome.text;
  const meta = bestEffort(() => JSON.parse(first ?? '') as unknown);
  if (typeof meta === 'object' && meta !== null && !Array.isArray(meta)) {
    return { data, text: [JSON.stringify({ notebook, ...meta }), ...rest], ...images };
  }
  return { data, text: outcome.text, ...images };
}

/** Attaches `skipped` notebooks to a successful merged outcome. */
export function withSkipped(
  outcome: LocalToolOutcome,
  skipped: readonly SpanSkipped[],
): LocalToolOutcome {
  if (skipped.length === 0 || 'error' in outcome) return outcome;
  return { ...outcome, data: { ...outcome.data, skipped } };
}

/** Default multi-notebook span merge: concatenates array fields with each item naming its notebook. */
export function defaultSpanMerge(
  ok: readonly SpanAnswer[],
  skipped: readonly SpanSkipped[],
): LocalToolOutcome {
  const merged: Record<string, unknown> = {};
  for (const answer of ok) {
    for (const [key, value] of Object.entries(answerData(answer))) {
      if (Array.isArray(value)) {
        const before: unknown = merged[key];
        merged[key] = [
          ...(Array.isArray(before) ? (before as unknown[]) : []),
          ...(named(value, answer.notebook.name) as unknown[]),
        ];
      } else if (!(key in merged)) {
        merged[key] = value;
      }
    }
  }
  return withSkipped({ data: merged }, skipped);
}
