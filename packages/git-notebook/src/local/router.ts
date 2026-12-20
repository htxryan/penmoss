/**
 * One local MCP server over several git notebooks (PEN-139, PEN-150): `penmoss mcp` with no
 * `--notebook`. The tools are the one-notebook server's, plus an optional `notebook` argument.
 *
 * - A call that names a note (its `id`, short or full) or a folder runs on the notebook that
 *   holds it: a short id names its notebook in its first 4 characters, and a full id or a folder
 *   id is looked up among the served notebooks, on this machine.
 * - A read that names neither spans every notebook (`SPANS`), and each result names its notebook.
 * - A write that names neither needs `notebook` when more than one notebook is served.
 * - `move_note`, `move_folder`, `copy_note` and `copy_folder` go into another notebook when
 *   `toNotebook` or the folder they go into names it (PEN-217): the notebook it leaves gives a
 *   bundle, the other takes it in as new notes and folders, and a move then puts the originals
 *   in Trash where they were. Each step runs on its notebook as the one-notebook server would.
 *
 * The router runs each tool exactly as the one-notebook server does (`RunOn`), so a tool's
 * behaviour on one notebook never differs between the two servers.
 */
import type { LocalToolOutcome } from './outcome';
import { pulledWords, type Freshness } from './freshness';
import type { AgentSession } from '../sessions';
import { parseNoteRef } from '@penmoss/core/note-ref';
import { reciprocalRankFusion } from '@penmoss/core/search';
import { placedFolder, type ToolDefinition } from './tools';
import type { LocalNotebook } from './notebook';
import type { TakenBundle, TransferBundle } from './transfer';

/** The internal steps of a move or copy between notebooks (PEN-217): never listed or called by name. */
export const TRANSFER_BUNDLE = '__transfer_bundle';
export const TRANSFER_TAKE = '__transfer_take';
export const TRANSFER_REMOVE = '__transfer_remove';

/** An internal step as the one-notebook server runs it: `id` there is a note's, short or full. */
const step = (name: string, write: boolean): ToolDefinition => ({
  name,
  title: name,
  description: '',
  inputSchema: {
    type: 'object',
    // `run` reads `id` as a note's (short or full); the arguments are never checked.
    properties: name === TRANSFER_BUNDLE ? { id: { type: 'string' } } : {},
    additionalProperties: false,
  },
  write,
  annotations: { readOnlyHint: !write, openWorldHint: false },
});

/**
 * The tools that move or copy into a place, which may be another notebook's (PEN-217): what they
 * move (a note by `id`, or a folder by `folderId`), the argument naming where, and whether the
 * original goes.
 */
const TRANSFERS: Readonly<
  Record<
    string,
    { readonly what: 'note' | 'folder'; readonly into: string; readonly move: boolean }
  >
> = {
  move_note: { what: 'note', into: 'folderId', move: true },
  copy_note: { what: 'note', into: 'folderId', move: false },
  move_folder: { what: 'folder', into: 'folderId', move: true },
  copy_folder: { what: 'folder', into: 'folderId', move: false },
};

/** What `toNotebook` is, in the schema of the tools that move or copy. */
const TO_NOTEBOOK_ARGUMENT =
  'Another notebook to put it in, by its name or the 4 characters its short ids start with: its top level, or the folder you name there. ' +
  'A folder id of another notebook finds it too. In another notebook it becomes a new note or folder with new ids.';

/** A notebook the server serves: its name, as the app shows it, and its short ids' first part. */
export interface ServedNotebook {
  readonly name: string;
  /** The 4 characters its short ids start with (PEN-69); null before its first sync. */
  readonly tag: string | null;
}

/** The notebook is held by another call or process for longer than the call would wait. */
export class NotebookBusy extends Error {
  constructor(readonly notebook: string) {
    super(`${notebook} is busy syncing`);
    this.name = 'NotebookBusy';
  }
}

/** How the server reaches several notebooks: each under its own clone's lock. */
export interface NotebookSet {
  /** The notebooks served now (re-read by the host when its registry changes). */
  notebooks(): Promise<readonly ServedNotebook[]> | readonly ServedNotebook[];
  /**
   * Runs `run` on one notebook under its clone's lock, saved (and synced) after writes. With
   * `waitMs`, a lock not free in time throws `NotebookBusy` instead of waiting longer.
   */
  use<T>(
    notebook: string,
    write: boolean,
    run: (notebook: LocalNotebook) => Promise<T> | T,
    options?: { readonly waitMs?: number },
  ): Promise<T>;
  /** Keeps a notebook's copy fresh (PEN-279): pulled when a call needs newer. */
  fresh?(notebook: string): Freshness;
}

type Args = Record<string, unknown>;
type Outcome = LocalToolOutcome;

/** Runs one tool on one notebook, as the one-notebook server would. */
export type RunOn = (
  notebook: string,
  tool: ToolDefinition,
  args: Args,
  waitMs?: number,
  /** Who is calling (PEN-152): a write names them. */
  session?: AgentSession | null,
) => Promise<Outcome>;

/** How long a read across every notebook waits for one notebook before leaving it out. */
const SPAN_WAIT_MS = 5_000;

/** Tools whose `id` names a note: they run on its notebook. */
const NOTE_TOOLS: ReadonlySet<string> = new Set([
  'read_note',
  'read_attachment',
  'get_backlinks',
  'get_history',
  'append_to_note',
  'update_section',
  'replace_text',
  'set_properties',
  'set_note_key',
  'tag_note',
  'toggle_task',
  'move_note',
  'duplicate_note',
  'merge_notes',
  'copy_note',
  'trash_note',
  'restore_note',
  'save_version',
  'restore_version',
  'revert_edit',
  'attach_file',
  'create_comment_thread',
  'read_comment_thread',
  'reply_to_comment_thread',
  'resolve_comment_thread',
  'read_base',
  'query_base',
  'update_base',
  // With an id; without one it spans.
  'list_comment_threads',
]);

/** Tools that run on the notebook of the folder this argument names, when it names one. */
const FOLDER_TOOLS: Readonly<Record<string, string>> = {
  list_folder: 'folderId',
  search_notes: 'folderId',
  create_note: 'folderId',
  random_note: 'folderId',
  create_folder: 'folderId',
  rename_folder: 'id',
  move_folder: 'id',
  copy_folder: 'id',
  set_folder_sort: 'folderId',
  set_folder_keys: 'folderId',
  migrate_folder_keys: 'folderId',
  delete_folder: 'id',
  list_bases: 'folderId',
  create_base: 'folderId',
  list_tasks: 'folderId',
};

/** Other folders a call names: they must be in the notebook it runs on (`cross_notebook`). */
const SAME_NOTEBOOK_FOLDERS: Readonly<Record<string, readonly string[]>> = {
  move_folder: ['before', 'after'],
};

/** Reads that cover every notebook when they name no note, folder or notebook. */
const SPANS: ReadonlySet<string> = new Set([
  'search_notes',
  'list_recent',
  'list_tags',
  'describe_tags',
  'list_comment_threads',
  'get_settings',
  'get_property_schema',
  'list_properties',
  'list_folder',
  'list_bases',
  'list_tasks',
  'list_key_conflicts',
]);

/** What `notebook` is, in each tool's schema. */
const NOTEBOOK_ARGUMENT =
  'The notebook, by its name as Penmoss shows it or by the 4 characters its short ids start with. ' +
  'Leave it out when you name a note or folder by its id: the id finds its notebook. ' +
  'Searches and lists cover every notebook without it. A new note, folder or daily note needs it when more than one notebook is served.';

/** A tool as the several-notebook server lists it: its own words, and `notebook`. */
export function withNotebookArgument(tool: ToolDefinition): ToolDefinition {
  return {
    ...tool,
    description: tool.several ?? tool.description,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...tool.inputSchema.properties,
        notebook: { type: 'string', description: NOTEBOOK_ARGUMENT },
        ...(Object.hasOwn(TRANSFERS, tool.name)
          ? { toNotebook: { type: 'string', description: TO_NOTEBOOK_ARGUMENT } }
          : {}),
      },
    },
  };
}

/** The served notebooks, for a refusal. */
function listing(served: readonly ServedNotebook[]): string {
  const names = served.map((each) =>
    each.tag ? `“${each.name}” (short ids ${each.tag}-…)` : `“${each.name}”`,
  );
  return `The notebooks here: ${names.join(', ')}.`;
}

/** The notebook `asked` names: its name exactly, then ignoring case, or its tag. */
function pickNotebook(asked: string, served: readonly ServedNotebook[]): ServedNotebook | null {
  const wanted = asked.trim();
  return (
    served.find((each) => each.name === wanted) ??
    served.find((each) => each.name.toLowerCase() === wanted.toLowerCase()) ??
    served.find((each) => each.tag !== null && each.tag === wanted.toUpperCase()) ??
    null
  );
}

/** The notebook's name on each item of a list. */
function named(items: unknown, notebook: string): unknown {
  if (!Array.isArray(items)) return items;
  return items.map((item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? { notebook, ...(item as Record<string, unknown>) }
      : item,
  );
}

/** An ISO time to sort by, newest last: '' for none. */
const stamp = (value: unknown): string => (typeof value === 'string' ? value : '');

/** When each notebook's copy last pulled from its remote (PEN-284), when the hosts say. */
function pulled(ok: readonly Answer[]): { pulled?: { notebook: string; at: unknown }[] } {
  const each = ok.flatMap((answer) =>
    'data' in answer.outcome && 'pulledAt' in answer.outcome.data
      ? [{ notebook: answer.notebook.name, at: answer.outcome.data['pulledAt'] }]
      : [],
  );
  return each.length > 0 ? { pulled: each } : {};
}

/** An outcome of one notebook, saying which. */
function onNotebook(outcome: Outcome, notebook: string): Outcome {
  if ('error' in outcome) return outcome;
  const data = { notebook, ...outcome.data };
  const images = outcome.images ? { images: outcome.images } : {};
  if (!outcome.text) return { data, ...images };
  const [first, ...rest] = outcome.text;
  try {
    const meta = JSON.parse(first ?? '') as unknown;
    if (typeof meta === 'object' && meta !== null && !Array.isArray(meta)) {
      return { data, text: [JSON.stringify({ notebook, ...meta }), ...rest], ...images };
    }
  } catch {
    // Not JSON: the text stays as it is.
  }
  return { data, text: outcome.text, ...images };
}

/** Where a call's ids lead: the notebooks that hold them, or a refusal. */
type Located =
  | { readonly kind: 'none' }
  | { readonly kind: 'some'; readonly candidates: readonly ServedNotebook[]; readonly what: string }
  | { readonly kind: 'error'; readonly error: string };

interface Answer {
  readonly notebook: ServedNotebook;
  readonly outcome: Outcome;
}

export class NotebookRouter {
  constructor(
    private readonly set: NotebookSet,
    private readonly runOn: RunOn,
  ) {}

  async notebooks(): Promise<readonly ServedNotebook[]> {
    return [...(await this.set.notebooks())];
  }

  async call(
    tool: ToolDefinition,
    checked: Args,
    session: AgentSession | null = null,
  ): Promise<Outcome> {
    const served = await this.notebooks();
    if (served.length === 0) {
      return {
        error:
          'No git notebook on this machine has an agent copy to serve. Open the notebook in Penmoss for Mac, which makes one, or add one with penmoss notebook add --agent.',
      };
    }
    const { notebook: asked, ...args } = checked;
    let wanted: ServedNotebook | null = null;
    if (typeof asked === 'string') {
      wanted = pickNotebook(asked, served);
      if (!wanted) {
        return {
          error: `No notebook here is called “${asked}”. ${listing(served)}`,
          result: 'notFound',
        };
      }
    }
    const located = await this.locate(tool, args, served);
    if (located.kind === 'error') return { error: located.error, result: 'notFound' };
    let target: ServedNotebook | null = wanted;
    if (located.kind === 'some') {
      const { candidates, what } = located;
      if (wanted) {
        const asked = wanted.name;
        if (!candidates.some((each) => each.name === asked)) {
          return {
            error: `${what} is in the notebook “${candidates[0]!.name}”, not “${wanted.name}”. Leave out notebook, or pass "${candidates[0]!.name}".`,
            result: 'invalid',
          };
        }
      } else if (candidates.length > 1) {
        return {
          error: `${what} is in more than one notebook (${candidates.map((each) => `“${each.name}”`).join(', ')}): pass notebook to say which.`,
          result: 'invalid',
        };
      } else {
        target = candidates[0]!;
      }
    }
    if (target && Object.hasOwn(TRANSFERS, tool.name)) {
      const into = await this.destination(tool.name, args, target, served);
      if ('error' in into) return into;
      delete args['toNotebook'];
      if (into.notebook.name !== target.name) {
        return this.across(tool.name, args, target, into.notebook, session);
      }
    }
    if (target) {
      const refused = await this.crossNotebook(tool.name, args, target, served);
      if (refused) return { error: refused, result: 'invalid' };
      return this.one(target, tool, args, session);
    }
    if (SPANS.has(tool.name)) return this.span(tool, args, served);
    if (served.length === 1) return this.one(served[0]!, tool, args, session);
    return {
      error: `${tool.name} needs notebook here, since this server serves ${served.length} notebooks: pass the notebook's name. ${listing(served)}`,
      result: 'invalid',
    };
  }

  /** The notebooks holding what the call names, if it names a note or a folder. */
  private async locate(
    tool: ToolDefinition,
    args: Args,
    served: readonly ServedNotebook[],
  ): Promise<Located> {
    const { name, route } = tool;
    const id = args['id'];
    const byNote = NOTE_TOOLS.has(name) || (route !== undefined && 'note' in route);
    if (byNote && typeof id === 'string') return this.byNote(id, served);
    const folderArg =
      FOLDER_TOOLS[name] ?? (route !== undefined && 'folder' in route ? route.folder : undefined);
    const folder = folderArg === undefined ? undefined : args[folderArg];
    if (typeof folder === 'string') {
      const candidates = await this.holding(served, (notebook) => notebook.holdsFolder(folder));
      if (candidates.length === 0) {
        return {
          kind: 'error',
          error: `No folder ${folder} in any notebook here. Find folder ids with list_folder. ${listing(served)}`,
        };
      }
      return { kind: 'some', candidates, what: `The folder ${folder}` };
    }
    return { kind: 'none' };
  }

  private async byNote(ref: string, served: readonly ServedNotebook[]): Promise<Located> {
    const parsed = parseNoteRef(ref);
    if (parsed.kind === 'short') {
      const owner = served.find((each) => each.tag === parsed.notebook);
      if (!owner) {
        return {
          kind: 'error',
          error: `${ref.trim()} is a note of a notebook this server does not serve (its short ids start with ${parsed.notebook}). ${listing(served)}`,
        };
      }
      return { kind: 'some', candidates: [owner], what: `The note ${ref.trim()}` };
    }
    const holds = (notebook: LocalNotebook) => notebook.holdsNote(parsed.id);
    let candidates = await this.holding(served, holds);
    if (candidates.length === 0 && this.set.fresh) {
      // Written moments ago elsewhere (PEN-279): pull every notebook, then look again.
      const fresh = served.map((each) => this.set.fresh!(each.name));
      await Promise.all(fresh.map((each) => each.pull()));
      candidates = await this.holding(served, holds);
      if (candidates.length === 0) {
        const at = await Promise.all(fresh.map((each) => each.pulledAt().catch(() => null)));
        const known = at.filter((each): each is number => each !== null);
        const oldest = known.length > 0 ? Math.min(...known) : null;
        return {
          kind: 'error',
          error: `No note with id ${ref.trim()} in any notebook here, after pulling them all. ${pulledWords(oldest, Date.now())} A note written moments ago may not be pushed yet by the app that wrote it. Find ids with search_notes, list_recent or list_folder.`,
        };
      }
    }
    if (candidates.length === 0) {
      return {
        kind: 'error',
        error: `No note with id ${ref.trim()} in any notebook here. Find ids with search_notes, list_recent or list_folder.`,
      };
    }
    return { kind: 'some', candidates, what: `The note ${ref.trim()}` };
  }

  /** The served notebooks for which `holds` is true, looked at on this machine. */
  private async holding(
    served: readonly ServedNotebook[],
    holds: (notebook: LocalNotebook) => boolean,
  ): Promise<ServedNotebook[]> {
    const found = await Promise.all(
      served.map(async (each) =>
        (await this.set.use(each.name, false, holds).catch(() => false)) ? each : null,
      ),
    );
    return found.filter((each): each is ServedNotebook => each !== null);
  }

  /** A refusal when the call moves something into another notebook's folder. */
  private async crossNotebook(
    name: string,
    args: Args,
    target: ServedNotebook,
    served: readonly ServedNotebook[],
  ): Promise<string | null> {
    for (const arg of SAME_NOTEBOOK_FOLDERS[name] ?? []) {
      const folder = args[arg];
      if (typeof folder !== 'string') continue;
      const here = await this.set
        .use(target.name, false, (notebook) => notebook.holdsFolder(folder))
        .catch(() => false);
      if (here) continue;
      const others = await this.holding(
        served.filter((each) => each.name !== target.name),
        (notebook) => notebook.holdsFolder(folder),
      );
      if (others.length === 0) continue; // Not found anywhere: the tool says so.
      return `${arg} ${folder} is a folder of the notebook “${others[0]!.name}”, and this folder is in “${target.name}” (cross_notebook): before and after reorder a folder among its own siblings. Move it with folderId first.`;
    }
    return null;
  }

  /**
   * Where a move or copy goes (PEN-217): `toNotebook`, the notebook holding the folder named, or
   * the one the call runs on. A folder that `toNotebook` does not hold is refused.
   */
  private async destination(
    name: string,
    args: Args,
    from: ServedNotebook,
    served: readonly ServedNotebook[],
  ): Promise<
    | { readonly notebook: ServedNotebook }
    | { readonly error: string; readonly result: 'invalid' | 'notFound' }
  > {
    const asked = args['toNotebook'];
    let to: ServedNotebook | null = null;
    if (typeof asked === 'string') {
      to = pickNotebook(asked, served);
      if (!to) {
        return {
          error: `No notebook here is called “${asked}”. ${listing(served)}`,
          result: 'notFound',
        };
      }
    }
    const folder = args[TRANSFERS[name]!.into];
    if (typeof folder !== 'string') return { notebook: to ?? from };
    const holders = await this.holding(to ? [to] : served, (notebook) =>
      notebook.holdsFolder(folder),
    );
    if (holders.length === 0) {
      if (to && to.name !== from.name) {
        return {
          error: `No folder ${folder} in “${to.name}”. Find its folder ids with list_folder and notebook "${to.name}".`,
          result: 'notFound',
        };
      }
      // Not found anywhere: the tool says so, where it runs.
      return { notebook: from };
    }
    return { notebook: holders.find((each) => each.name === from.name) ?? holders[0]! };
  }

  /**
   * A move or copy into another notebook (PEN-217), as the Mac's Move to Notebook… and Copy to
   * Notebook…: the bundle from `from`, taken in by `to`, then for a move the originals to Trash
   * in `from`. Each step runs on its notebook as the one-notebook server would, as `session`.
   */
  private async across(
    name: string,
    args: Args,
    from: ServedNotebook,
    to: ServedNotebook,
    session: AgentSession | null,
  ): Promise<Outcome> {
    const spec = TRANSFERS[name]!;
    if (
      name === 'move_folder' &&
      (args['before'] !== undefined || args['after'] !== undefined || 'expectedFolderId' in args)
    ) {
      return {
        error: `before, after and expectedFolderId belong to a move within one notebook; leave them out to move the folder into “${to.name}”.`,
        result: 'invalid',
      };
    }
    const what = spec.what === 'note' ? { id: args['id'] } : { folderId: args['id'] };
    const out = await this.one(from, step(TRANSFER_BUNDLE, false), what, session, false);
    if ('error' in out) return out;
    const bundle = out.data['bundle'] as TransferBundle;
    const place = (args[spec.into] as string | null | undefined) ?? null;
    const taken = await this.one(
      to,
      step(TRANSFER_TAKE, true),
      { bundle, folderId: place, tags: spec.move || args['tags'] !== false },
      session,
      false,
    );
    if ('error' in taken) return taken;
    const made = taken.data as unknown as TakenBundle & { shortIds: Record<string, string> };
    if (spec.move) {
      const items = {
        notes: bundle.notes.map((note) => note.id),
        folders: bundle.folders
          .filter((folder) => folder.parent === null)
          .map((folder) => folder.id),
      };
      const removed = await this.one(from, step(TRANSFER_REMOVE, true), { items }, session, false);
      if ('error' in removed) {
        return {
          error: `Copied into “${to.name}”, but the originals could not go to Trash in “${from.name}”: ${removed.error}`,
        };
      }
    }
    const missing = made.missingFiles > 0 ? { missingFiles: made.missingFiles } : {};
    const origin = spec.move ? { movedFrom: from.name } : { copiedFrom: from.name };
    if (spec.what === 'note') {
      const original = bundle.notes[0]!.id;
      const copy = made.notes[original]!;
      return {
        data: {
          notebook: to.name,
          id: copy,
          shortId: made.shortIds[copy] ?? copy,
          folderId: place,
          ...origin,
          [spec.move ? 'movedFromId' : 'copiedFromId']: original,
          ...missing,
        },
      };
    }
    const original = bundle.folders[0]!.id;
    return {
      data: {
        notebook: to.name,
        ...placedFolder(args, made.folders[original], place),
        notes: Object.keys(made.notes).length,
        folders: Object.keys(made.folders).length,
        ...origin,
        ...missing,
      },
    };
  }

  private async one(
    target: ServedNotebook,
    tool: ToolDefinition,
    args: Args,
    session: AgentSession | null,
    /** Names the notebook on the answer (false for an internal step's). */
    name = true,
  ): Promise<Outcome> {
    try {
      const outcome = await this.runOn(target.name, tool, args, undefined, session);
      return name ? onNotebook(outcome, target.name) : outcome;
    } catch (error) {
      if (error instanceof NotebookBusy) {
        return { error: `“${target.name}” is busy syncing. Try again in a moment.` };
      }
      throw error;
    }
  }

  /** A read on every notebook, its answers merged. */
  private async span(
    tool: ToolDefinition,
    args: Args,
    served: readonly ServedNotebook[],
  ): Promise<Outcome> {
    const answers = await Promise.all(
      served.map(async (notebook): Promise<Answer | { readonly busy: ServedNotebook }> => {
        try {
          return { notebook, outcome: await this.runOn(notebook.name, tool, args, SPAN_WAIT_MS) };
        } catch (error) {
          if (error instanceof NotebookBusy) return { busy: notebook };
          throw error;
        }
      }),
    );
    const done = answers.filter((each): each is Answer => 'outcome' in each);
    const ok = done.filter((each) => !('error' in each.outcome));
    const failed = done.filter((each) => 'error' in each.outcome);
    const busy = answers.flatMap((each) => ('busy' in each ? [each.busy] : []));

    if (tool.name === 'list_folder' && typeof args['path'] === 'string') {
      // A path names a folder by its names: only the notebooks that have it answer.
      if (ok.length === 1) return onNotebook(ok[0]!.outcome, ok[0]!.notebook.name);
      if (ok.length > 1) {
        return {
          error: `${String(args['path'])} is a folder in more than one notebook (${ok.map((each) => `“${each.notebook.name}”`).join(', ')}): pass notebook to say which.`,
          result: 'invalid',
        };
      }
    }
    if (ok.length === 0) {
      if (failed.length > 0) return failed[0]!.outcome;
      return { error: 'Every notebook is busy syncing. Try again in a moment.' };
    }
    const merged = this.merge(tool.name, args, ok, served);
    const skipped = [
      ...busy.map((notebook) => ({ notebook: notebook.name, reason: 'busy syncing' })),
      ...failed.map((each) => ({
        notebook: each.notebook.name,
        reason: 'error' in each.outcome ? each.outcome.error : '',
      })),
    ];
    if (skipped.length === 0) return merged;
    if ('error' in merged) return merged;
    return { ...merged, data: { ...merged.data, skipped } };
  }

  private merge(
    name: string,
    args: Args,
    ok: readonly Answer[],
    served: readonly ServedNotebook[],
  ): Outcome {
    const data = (answer: Answer) => ('data' in answer.outcome ? answer.outcome.data : {});
    const list = (answer: Answer, key: string) => {
      const value = data(answer)[key];
      return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
    };
    switch (name) {
      case 'search_notes': {
        const lists = ok.map((answer) => list(answer, 'results'));
        const fused = reciprocalRankFusion(
          lists.map((results, which) => results.map((hit) => `${which}\u0000${String(hit['id'])}`)),
        );
        const limit = (args['limit'] as number | undefined) ?? 10;
        const all = fused.map((entry) => {
          const which = Number(entry.id.slice(0, entry.id.indexOf('\u0000')));
          const id = entry.id.slice(entry.id.indexOf('\u0000') + 1);
          const hit = lists[which]!.find((each) => String(each['id']) === id)!;
          return { notebook: ok[which]!.notebook.name, ...hit };
        });
        // A note the query names by its id comes first (PEN-284).
        const byId = (hit: Args) =>
          Array.isArray(hit['foundBy']) && (hit['foundBy'] as unknown[]).includes('id');
        const results = [...all.filter(byId), ...all.filter((hit) => !byId(hit))].slice(0, limit);
        const coverage = ok.flatMap((answer) => {
          const value = data(answer)['coverage'];
          return value === undefined
            ? []
            : [{ notebook: answer.notebook.name, ...(value as object) }];
        });
        const notices = ok.flatMap((answer) => {
          const value = data(answer)['notice'];
          return typeof value === 'string' ? [`${answer.notebook.name}: ${value}`] : [];
        });
        return {
          data: {
            mode: data(ok[0]!)['mode'],
            results,
            ...(coverage.length > 0 ? { coverage } : {}),
            ...pulled(ok),
            ...(notices.length > 0 ? { notice: notices.join(' ') } : {}),
          },
        };
      }
      case 'list_recent': {
        const limit = (args['limit'] as number | undefined) ?? 20;
        const notes = ok
          .flatMap((answer) => named(list(answer, 'notes'), answer.notebook.name) as Args[])
          .sort((a, b) => stamp(b['updatedAt']).localeCompare(stamp(a['updatedAt'])))
          .slice(0, limit);
        return { data: { notes, ...pulled(ok) } };
      }
      case 'list_tasks': {
        const limit = (args['limit'] as number | undefined) ?? 200;
        const all = ok
          .flatMap((answer) => named(list(answer, 'tasks'), answer.notebook.name) as Args[])
          .sort((a, b) => {
            const byTime = Number(b['updatedAt'] ?? 0) - Number(a['updatedAt'] ?? 0);
            if (byTime !== 0) return byTime;
            const noteA = typeof a['noteId'] === 'string' ? a['noteId'] : '';
            const noteB = typeof b['noteId'] === 'string' ? b['noteId'] : '';
            const byNote = noteA.localeCompare(noteB);
            if (byNote !== 0) return byNote;
            return Number(a['index'] ?? 0) - Number(b['index'] ?? 0);
          });
        const total = ok.reduce((sum, answer) => sum + Number(data(answer)['total'] ?? 0), 0);
        const tasks = all.slice(0, limit);
        return { data: { tasks, total, truncated: total > tasks.length, ...pulled(ok) } };
      }
      case 'list_tags': {
        if (args['tag'] !== undefined) break;
        const tags = new Map<
          string,
          { name: string; notes: number; description?: string; notebooks: string[] }
        >();
        for (const answer of ok) {
          for (const tag of list(answer, 'tags')) {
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
        return {
          data: {
            tags: [...tags.values()].sort(
              (a, b) => b.notes - a.notes || a.name.localeCompare(b.name),
            ),
          },
        };
      }
      case 'list_comment_threads': {
        const threads = ok
          .flatMap((answer) => named(list(answer, 'threads'), answer.notebook.name) as Args[])
          .sort((a, b) => stamp(b['updated']).localeCompare(stamp(a['updated'])));
        const merged = { status: data(ok[0]!)['status'], threads };
        const first = ok[0]!.outcome;
        const hint = 'text' in first ? first.text?.slice(1) : undefined;
        return { data: merged, text: [JSON.stringify(merged), ...(hint ?? [])] };
      }
      case 'get_settings':
        return {
          data: {
            notebooks: ok.map((answer) => ({ notebook: answer.notebook.name, ...data(answer) })),
          },
        };
      default:
        break;
    }
    // Lists of each notebook joined, each item naming its notebook; anything else the first's.
    const merged: Record<string, unknown> = {};
    for (const answer of ok) {
      for (const [key, value] of Object.entries(data(answer))) {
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
    if (name === 'list_folder') {
      merged['notebooks'] = served.map((each) => ({ name: each.name, tag: each.tag }));
    }
    return { data: merged };
  }
}

/** The notebooks an agent reaches, by name and short-id tag, as `initialize` lists them. */
export function servedNames(served: readonly ServedNotebook[]): string {
  return served.length
    ? served
        .map((each) => (each.tag ? `${each.name} (short ids ${each.tag}-…)` : each.name))
        .join(', ')
    : 'none yet';
}

/** What every server's `initialize` says differs between them. */
export interface InstructionParts {
  /** The opening sentence: whose notebooks these are, and which. */
  readonly header: string;
  /** Several notebooks served together: how notebook arguments and moves between them work. */
  readonly several: boolean;
  /** search_notes searches by meaning too (A1156). */
  readonly meaning: boolean;
  /** When and as whom edits are committed. */
  readonly commits: string;
  /** How comments reach the agent; by default, as on the Mac. */
  readonly comments?: string;
  /** The reading tools' pull does something: the server keeps a copy (A1784). */
  readonly pulls?: boolean;
}

const NOTES_ARE =
  'Markdown with a title, tags (nested with /), headings, [[wikilinks]] between notes, folders, and a daily and weekly journal.';

const COMMENTS =
  '- The user comments on passages of notes, often to ask you for something: list_comment_threads (sentToMe: true for the threads they sent to you), read_comment_thread, then do it with the edit tools and say so with reply_to_comment_thread, or resolve_comment_thread. create_comment_thread starts a thread of your own on a quoted passage. Comments are committed and pushed like edits.';

/** What `initialize` tells an agent: one text for the CLI's servers and the relay. */
export function agentInstructions(parts: InstructionParts): string {
  const several = parts.several
    ? [
        "- A note's id or short id finds its notebook, so tools that take one need no notebook argument. A folder id finds its notebook too.",
        '- search_notes, list_recent, list_folder, list_tags, describe_tags, list_bases, list_tasks, list_comment_threads and get_settings cover every notebook unless you pass notebook; each result names its notebook.',
        '- With more than one notebook, pass notebook (its name) to create_note, create_folder and create_base without a folderId, get_daily_note, set_settings, set_property_schema, rename_tag, delete_tag, and set_folder_sort for the top level.',
        '- move_note, move_folder, copy_note and copy_folder put a note or folder in another notebook when you pass toNotebook, or a folder of that notebook: there it is a new note or folder with new ids, its pictures and files copied, and a move puts the original in Trash where it was.',
      ]
    : [];
  return [
    `${parts.header} ${NOTES_ARE}`,
    ...several,
    `- Find notes with search_notes (${parts.meaning ? 'by their words and their meaning: describe what you are looking for in your own words' : 'words only here'}), list_recent, list_folder or list_tags; read one with read_note.`,
    '- Many notes have a description: a sentence or two on what the note is about, written by the user or by AI Descriptions. search_notes, list_recent, list_folder and get_backlinks give it, and read_note gives the description of each note it links to (links). Read descriptions to choose which notes to open before reading their whole text. An AI description of text a note no longer has is left out until it is written again.',
    "- A note shows its pictures and files as links to attachments/<hash>.<ext>. See one with read_attachment (a picture comes back as an image). Never look for them on disk or in the notebook's repository.",
    ...(parts.pulls
      ? [
          '- Pass pull: true on your first reading call of each turn, so you see what the user changed elsewhere since your last turn. Later calls in the same turn need not.',
        ]
      : []),
    '- The user often hands you a note with a reference copied in Penmoss: read_note with its id and asOf. If the note was written moments ago on another device, the server pulls it and waits a few seconds; if it still has not arrived, the answer says so and when this copy last pulled. Then ask the user to keep the note open on that device until it syncs, and read again.',
    "- The user describes what some tags mean: describe_tags gives each tag's description, and its parents'. Read them before choosing tags for a note or to know what a tag is for.",
    '- read_note, search_notes, list_recent and list_folder give each note a baseVersion. Pass it to your next edit of that note; update_section requires it. replace_text goes ahead without it when find occurs exactly once, so a one-line change needs no read of a long note. Each edit returns the next baseVersion.',
    '- An edit refused with a conflict means the part changed since you read it: call read_note again and redo the edit on the current text. Never retry blindly.',
    parts.several
      ? "- For today's journal call get_daily_note with the notebook (it creates the day's note from that notebook's template, in its time zone), then append_to_note, optionally under one of its headings."
      : "- For today's journal call get_daily_note (it creates the day's note from the notebook's template, in its time zone), then append_to_note, optionally under one of its headings.",
    `- ${parts.commits}`,
    '- A folder can have an auto-incrementing key counter (e.g. PEN-1, PEN-2; configured with set_folder_keys): new notes created in it or its subfolders automatically get the next key, bare key mentions like PEN-342 link automatically across the notebook, and notes can be looked up by their key in any tool that takes id. Duplicate keys from offline edits are never silently renumbered: check list_key_conflicts and resolve with set_note_key. Legacy title-prefixed notes can be extracted with migrate_folder_keys.',
    '- trash_note moves a note to Trash; nothing deletes a note for good.',
    "- A base is a saved view over notes and their properties (a filter, formulas, and views: a table, a board or cards), kept as an Obsidian .base file. list_bases finds them, read_base gives one as YAML, query_base gives a view's rows with their values, create_base and update_base make and change them; the note tools don't read or edit them.",
    parts.comments ? `- ${parts.comments}` : COMMENTS,
  ].join('\n');
}

/** What `initialize` tells an agent about the notebooks `penmoss mcp` serves together. */
export function notebooksInstructions(served: readonly ServedNotebook[], meaning: boolean): string {
  return agentInstructions({
    header: `These are the user's git notebooks, served together: ${servedNames(served)}. Each notebook's notes are kept in its own git repository.`,
    several: true,
    meaning,
    pulls: true,
    commits:
      "Your edits are committed to each notebook's repository under its agent copy's writer a minute after they settle, and when this server stops.",
  });
}
