/**
 * Tasks listing, inline toggling and due dates for `LocalNotebook` (PEN-214, PEN-434).
 */
import { parsePlainDate } from '@penmoss/core/periodic';
import { taskDue } from '@penmoss/core/task-due';
import { matchesTaskFilter, type TaskKind, type TaskStatusFilter } from '@penmoss/core/tasks';
import { folderSubtree } from '@penmoss/core/workspace';
import { setTaskDueInDoc, toggleTaskInDoc } from '@penmoss/model/tasks';
import { LocalError, type NoteCatalog } from './catalog';

/** `recent`: by note, the last edited first. `due`: the soonest first, then those with no date. */
export type TaskSort = 'recent' | 'due';

export interface ListedTask {
  readonly noteId: string;
  readonly shortId: string;
  readonly noteTitle: string;
  readonly noteKey: string | null;
  readonly folderId: string | null;
  readonly updatedAt: number;
  readonly index: number;
  readonly kind: TaskKind;
  readonly checked: boolean;
  /** The task's text, its due date in it. */
  readonly text: string;
  /** `2026-12-24`; absent without one. */
  readonly due?: string;
  readonly codeDate?: true;
  readonly heading?: string;
}

/** Soonest first; no date last. Tasks of one day compare equal, so a stable sort keeps their order. */
export function compareDue(
  a: { readonly due?: string | undefined },
  b: { readonly due?: string | undefined },
): number {
  if (a.due === b.due) return 0;
  if (a.due === undefined) return 1;
  if (b.due === undefined) return -1;
  return a.due < b.due ? -1 : 1;
}

/** A day an agent or the CLI gave, refused when it is none. */
function dayGiven(value: string, name: string): string {
  if (!parsePlainDate(value)) {
    throw new LocalError(400, 'invalid_request', `${name} must be a day as YYYY-MM-DD`);
  }
  return value;
}

export class LocalTasks {
  constructor(private readonly notes: NoteCatalog) {}

  /** Lists tasks across live notes in this notebook (`list_tasks`, PEN-214). */
  listTasks(
    input: {
      readonly folderId?: string | null;
      readonly status?: TaskStatusFilter;
      readonly query?: string;
      readonly limit?: number;
      readonly sort?: TaskSort;
      /** Only tasks due on this day or before it, late ones among them. */
      readonly dueBy?: string;
    } = {},
  ): {
    readonly tasks: readonly ListedTask[];
    readonly total: number;
    readonly truncated: boolean;
  } {
    const status = input.status ?? 'open';
    const dueBy = input.dueBy === undefined ? null : dayGiven(input.dueBy, 'dueBy');
    let allowedFolders: ReadonlySet<string> | null = null;
    if (input.folderId !== undefined && input.folderId !== null) {
      if (!this.notes.folder(input.folderId)) {
        throw new LocalError(404, 'not_found', 'No such folder');
      }
      allowedFolders = folderSubtree(this.notes.folders(), input.folderId);
    }
    const namer = this.notes.refNamer();
    const notes = this.notes
      .live()
      .filter((note) => {
        if (input.folderId === null) return note.folderId === null;
        if (allowedFolders) return note.folderId !== null && allowedFolders.has(note.folderId);
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));

    const all: ListedTask[] = [];

    for (const note of notes) {
      for (const task of note.tasks) {
        if (
          !matchesTaskFilter({ ...task, noteTitle: note.title }, { status, query: input.query })
        ) {
          continue;
        }
        const due = taskDue(task);
        if (dueBy !== null && (due === null || due > dueBy)) continue;
        all.push({
          noteId: note.id,
          shortId: namer(note.id),
          noteTitle: note.title,
          noteKey: note.key,
          folderId: note.folderId,
          updatedAt: note.updatedAt,
          index: task.index,
          kind: task.kind,
          checked: task.checked,
          text: task.text,
          ...(due ? { due } : {}),
          ...(task.codeDate ? { codeDate: task.codeDate } : {}),
          ...(task.heading ? { heading: task.heading } : {}),
        });
      }
    }

    if (input.sort === 'due') all.sort(compareDue);
    const limit = input.limit !== undefined ? Math.max(1, Math.floor(input.limit)) : 200;
    const tasks = all.slice(0, limit);
    return { tasks, total: all.length, truncated: all.length > limit };
  }

  /** Conflict-safe inline toggle of a task in one note (`toggle_task`, PEN-214). */
  toggleTask(
    id: string,
    input: {
      readonly index: number;
      readonly checked?: boolean;
      readonly expectedText?: string;
    },
  ): {
    readonly id: string;
    readonly shortId: string;
    readonly toggled: boolean;
    readonly index: number;
    readonly checked: boolean;
    readonly text: string;
  } {
    const doc = this.docOf(id, input.index);
    const result = toggleTaskInDoc(doc, {
      index: input.index,
      ...(input.checked !== undefined ? { checked: input.checked } : {}),
      ...(input.expectedText !== undefined ? { expectedText: input.expectedText } : {}),
    });
    if (!result.toggled && result.kind === undefined) {
      throw new LocalError(404, 'not_found', 'No matching task at that index');
    }
    return {
      id,
      shortId: this.notes.refNamer()(id),
      toggled: result.toggled,
      index: result.index,
      checked: result.checked,
      text: result.text,
    };
  }

  /** Sets, changes or removes (null) one task's due date (`set_task_due`, PEN-434). */
  setTaskDue(
    id: string,
    input: {
      readonly index: number;
      readonly due: string | null;
      readonly expectedText?: string;
    },
  ): {
    readonly id: string;
    readonly shortId: string;
    readonly changed: boolean;
    readonly index: number;
    readonly checked: boolean;
    readonly text: string;
    readonly due: string | null;
    readonly previous: string | null;
  } {
    const doc = this.docOf(id, input.index);
    const { kind, ...result } = setTaskDueInDoc(doc, {
      index: input.index,
      due: input.due === null ? null : dayGiven(input.due, 'due'),
      ...(input.expectedText !== undefined ? { expectedText: input.expectedText } : {}),
    });
    if (kind === undefined) {
      throw new LocalError(404, 'not_found', 'No matching task at that index');
    }
    return { id, shortId: this.notes.refNamer()(id), ...result };
  }

  /** The note a change to its task `index` is made in. */
  private docOf(id: string, index: number) {
    const { doc } = this.notes.requireNote(id);
    if (!Number.isInteger(index) || index < 0) {
      throw new LocalError(400, 'invalid_request', 'Task index must be a non-negative integer');
    }
    return doc;
  }
}
