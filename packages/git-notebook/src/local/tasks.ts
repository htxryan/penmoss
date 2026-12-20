/**
 * Tasks listing and inline toggling for `LocalNotebook` (PEN-214).
 */
import { matchesTaskFilter, type TaskKind, type TaskStatusFilter } from '@penmoss/core/tasks';
import { folderSubtree } from '@penmoss/core/workspace';
import { toggleTaskInDoc } from '@penmoss/model/tasks';
import { LocalError, type NoteCatalog } from './catalog';

export class LocalTasks {
  constructor(private readonly notes: NoteCatalog) {}

  /** Lists tasks across live notes in this notebook (`list_tasks`, PEN-214). */
  listTasks(
    input: {
      readonly folderId?: string | null;
      readonly status?: TaskStatusFilter;
      readonly query?: string;
      readonly limit?: number;
    } = {},
  ): {
    readonly tasks: readonly {
      readonly noteId: string;
      readonly shortId: string;
      readonly noteTitle: string;
      readonly noteKey: string | null;
      readonly folderId: string | null;
      readonly updatedAt: number;
      readonly index: number;
      readonly kind: TaskKind;
      readonly checked: boolean;
      readonly text: string;
      readonly heading?: string;
    }[];
    readonly total: number;
    readonly truncated: boolean;
  } {
    const status = input.status ?? 'open';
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

    const all: Array<{
      noteId: string;
      shortId: string;
      noteTitle: string;
      noteKey: string | null;
      folderId: string | null;
      updatedAt: number;
      index: number;
      kind: TaskKind;
      checked: boolean;
      text: string;
      heading?: string;
    }> = [];

    for (const note of notes) {
      for (const task of note.tasks) {
        if (
          !matchesTaskFilter({ ...task, noteTitle: note.title }, { status, query: input.query })
        ) {
          continue;
        }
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
          ...(task.heading ? { heading: task.heading } : {}),
        });
      }
    }

    const limit =
      input.limit !== undefined ? Math.max(1, Math.min(500, Math.floor(input.limit))) : 200;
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
    const { doc } = this.notes.requireNote(id);
    if (!Number.isInteger(input.index) || input.index < 0) {
      throw new LocalError(400, 'invalid_request', 'Task index must be a non-negative integer');
    }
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
}
