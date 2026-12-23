/**
 * The Tasks page's list as the phone draws it (PEN-214, PEN-434): core's headings, order and words
 * for due dates, so Android shows what the web's page does and works out no date itself.
 */
import type { PlainDate } from '@penmoss/core/periodic';
import {
  byDue,
  dueChoices,
  dueDays,
  dueLabel,
  dueSection,
  taskWords,
  type DueChoice,
} from '@penmoss/core/task-due';
import type { ListedTask } from '@penmoss/git-notebook/local';

/** A heading and how many tasks are under it, those not given yet among them. */
interface PhoneTaskHead {
  /** The note's id, or the due section's. */
  readonly id: string;
  /** The due section's words; the note's title. */
  readonly title: string;
  readonly count: number;
}

export interface PhoneTasks {
  readonly tasks: readonly object[];
  /** The headings of the tasks given, in order. */
  readonly heads: readonly PhoneTaskHead[];
  readonly total: number;
  readonly truncated: boolean;
  /** Today, tomorrow and next week, for the due date menu. */
  readonly choices: readonly DueChoice[];
  readonly today: string;
}

export function phoneTasks(
  listed: readonly ListedTask[],
  ask: { readonly byDueDate: boolean; readonly limit: number; readonly today: PlainDate },
): PhoneTasks {
  const { today } = ask;
  const days = dueDays(today);
  const groups = ask.byDueDate
    ? byDue(listed, ({ due, checked }) => ({ due: due ?? null, checked, days }))
    : byNote(listed);
  const limit = Math.max(1, Math.floor(ask.limit));
  const tasks: object[] = [];
  const heads: PhoneTaskHead[] = [];
  for (const { id, title, items } of groups) {
    if (tasks.length >= limit) break;
    heads.push({ id, title, count: items.length });
    for (const task of items.slice(0, limit - tasks.length)) {
      const section = task.due ? dueSection(task.due, task.checked, days) : null;
      tasks.push({
        ...task,
        head: id,
        words: taskWords(task),
        ...(task.due ? { dueLabel: dueLabel(task.due, today) } : {}),
        ...(section === 'overdue' ? { late: true } : {}),
        ...(section === 'today' && !task.checked ? { dueToday: true } : {}),
      });
    }
  }
  return {
    tasks,
    heads,
    total: listed.length,
    truncated: listed.length > tasks.length,
    choices: dueChoices(today),
    today: days.today,
  };
}

/** The tasks under their notes: they come a note at a time. */
function byNote(listed: readonly ListedTask[]) {
  const groups: { readonly id: string; readonly title: string; readonly items: ListedTask[] }[] =
    [];
  for (const task of listed) {
    const last = groups.at(-1);
    if (last && last.id === task.noteId) last.items.push(task);
    else groups.push({ id: task.noteId, title: task.noteTitle, items: [task] });
  }
  return groups;
}
