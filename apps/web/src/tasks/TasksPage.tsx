/**
 * Tasks across notes (PEN-214, PEN-434, `/tasks`):
 * Every GFM checklist item (`- [ ]` / `- [x]`) and stacked checkbox line symbol (`☐` / `☑`)
 * across open notebooks, by note or by due date, with notebook/status/search filters, conflict-safe
 * inline ticks and due dates, and jump-to-task (`/notes/<id>?task=<index>`).
 */
import { byDue, dueDays, dueSaid, taskDue, taskWords, type DueDays } from '@penmoss/core/task-due';
import { type ExtractedTask, type TaskStatusFilter, matchesTaskFilter } from '@penmoss/core/tasks';
import { displayTitle } from '@penmoss/core/titles';
import { counted } from '@penmoss/core/words';
import { isPluginKind } from '@penmoss/model/plugin-kind';
import { setTaskDueInDoc, toggleTaskInDoc } from '@penmoss/model/tasks';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { addressOf } from '../address';
import { devicePref, useDevicePref } from '../device-pref';
import { today as todayOf } from '../journal';
import type { NoteListEntry } from '../notes';
import { linkHandler } from '../router';
import { Segmented, useGrowingList, useNow, type SegmentedOption } from '../shell';
import { type GitSource, useSourcesState } from '../sources';
import { ActionToast, showToast, ToastSlot, useHeldTimeout } from '../toasts';
import { DueButton } from './DueButton';
import './tasks.css';

/** A task in the list, and the note it is in. */
interface TaskRow {
  readonly source: GitSource;
  readonly entry: NoteListEntry;
  readonly task: ExtractedTask;
}

/** Rows under one heading: a note's, or those due around one time. */
interface TaskGroup {
  readonly key: string;
  /** The note, when the list is by note; else the heading's words. */
  readonly head: TaskRow | string;
  readonly late?: boolean;
  readonly rows: readonly TaskRow[];
}

type TaskSort = 'note' | 'due';

/** How this device last sorted the page. */
const sortPref = devicePref<TaskSort>('penmoss.tasks.sort', {
  parse: (stored) => (stored === 'due' ? 'due' : 'note'),
  serialise: (sort) => (sort === 'due' ? 'due' : null),
});

const STATUS_OPTIONS: readonly SegmentedOption<TaskStatusFilter>[] = [
  { value: 'open', label: 'Open', testId: 'tasks-status-open' },
  { value: 'completed', label: 'Completed', testId: 'tasks-status-completed' },
  { value: 'all', label: 'All', testId: 'tasks-status-all' },
];

/** How long Undo stays after a change. */
const CHANGED_MS = 6000;

/** What was just changed here, for Undo: a tick that took a task out of the list, or a due date. */
interface Changed {
  readonly source: GitSource;
  readonly noteId: string;
  /** The task as it is now. */
  readonly task: ExtractedTask;
  readonly said: ReactNode;
  /** The due date it had; absent for a tick. */
  readonly previousDue?: string | null;
}

/** A row's place on the page, for the focus to come back to it. */
const keyOf = (sourceId: string, noteId: string, index: number) => `${sourceId}:${noteId}:${index}`;
const rowKey = ({ source, entry, task }: TaskRow) => keyOf(source.id, entry.id, task.index);

export function TasksPage() {
  const { all: sources } = useSourcesState();
  const id = useId();
  const [tick, setTick] = useState(0);
  const [notebookId, setNotebookId] = useState('');
  const [status, setStatus] = useState<TaskStatusFilter>('open');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useDevicePref(sortPref);
  const [changed, setChanged] = useState<Changed | null>(null);
  const setHeld = useHeldTimeout(changed, CHANGED_MS, () => setChanged(null));
  // Read again each minute: at midnight another day is today.
  const now = useNow(60_000);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const offs = sources.map((source) => source.notes.subscribe(bump));
    return () => {
      for (const off of offs) off();
    };
  }, [sources]);

  const effectiveNotebookId =
    notebookId && sources.some((source) => source.id === notebookId) ? notebookId : '';

  /** Each notebook's today, in its own time zone. */
  const days = useMemo(() => {
    void tick;
    return new Map(
      sources.map((source) => {
        const today = todayOf(source.workspace.settings(), new Date(now));
        return [source.id, { today, days: dueDays(today) }] as const;
      }),
    );
  }, [sources, tick, now]);
  const dayKey = [...days.values()].map((each) => each.days.today).join();

  const { rows, notes, anyTasksInScope } = useMemo(() => {
    void tick;
    const activeSources = effectiveNotebookId
      ? sources.filter((source) => source.id === effectiveNotebookId)
      : sources;
    const byNote: { readonly updatedAt: number; readonly id: string; rows: TaskRow[] }[] = [];
    let any = false;

    for (const source of activeSources) {
      for (const entry of source.notes.list()) {
        if (entry.kind === 'base' || (entry.kind && isPluginKind(entry.kind))) continue;
        const allTasks = entry.tasks;
        if (!allTasks || allTasks.length === 0) continue;
        any = true;
        const found = allTasks
          .filter((task) =>
            matchesTaskFilter({ ...task, noteTitle: entry.title }, { status, query }),
          )
          .map((task) => ({ source, entry, task }));
        if (found.length > 0)
          byNote.push({ updatedAt: entry.updatedAt, id: entry.id, rows: found });
      }
    }

    byNote.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { notes: byNote, rows: byNote.flatMap((note) => note.rows), anyTasksInScope: any };
  }, [sources, effectiveNotebookId, status, query, tick]);

  const groups = useMemo<readonly TaskGroup[]>(() => {
    if (sort === 'note') {
      return notes.map((note) => {
        const [first] = note.rows;
        return { key: `${first!.source.id}:${note.id}`, head: first!, rows: note.rows };
      });
    }
    const none: DueDays = { today: '', tomorrow: '', week: '' };
    return byDue(rows, ({ source, task }) => ({
      due: taskDue(task),
      checked: task.checked,
      days: days.get(source.id)?.days ?? none,
    })).map(({ id: key, title, items }) => ({
      key,
      head: title,
      late: key === 'overdue',
      rows: items,
    }));
    // `days` holds the same days until `dayKey` changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, notes, rows, dayKey]);

  // By note, whole notes are drawn; by due date, a heading can hold every task there is.
  const listed = JSON.stringify([effectiveNotebookId, status, query, sort]);
  const { drawn, end } = useGrowingList(sort === 'note' ? groups.length : rows.length, listed);
  const shownGroups = useMemo(() => {
    if (sort === 'note')
      return groups.slice(0, drawn).map((group) => ({ group, rows: group.rows }));
    const shown: { readonly group: TaskGroup; readonly rows: readonly TaskRow[] }[] = [];
    let left = drawn;
    for (const group of groups) {
      if (left <= 0) break;
      shown.push({ group, rows: group.rows.slice(0, left) });
      left -= group.rows.length;
    }
    return shown;
  }, [groups, drawn, sort]);

  /** Makes `edit` in the note; false, with a toast, when it could not be saved. */
  const change = async (
    source: GitSource,
    noteId: string,
    edit: Parameters<GitSource['notes']['editNote']>[1],
  ) => {
    try {
      await source.notes.editNote(noteId, edit);
      return true;
    } catch (error) {
      showToast({
        text: `Couldn’t update task: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
      });
      return false;
    }
  };
  const toggle = (source: GitSource, noteId: string, task: ExtractedTask) =>
    change(source, noteId, (doc) => {
      toggleTaskInDoc(doc, {
        index: task.index,
        checked: !task.checked,
        expectedText: task.text,
      });
    });
  const tickTask = async ({ source, entry, task }: TaskRow) => {
    const done = await toggle(source, entry.id, task);
    if (!done || status === 'all') return;
    const checked = !task.checked;
    setChanged({
      source,
      noteId: entry.id,
      task: { ...task, checked },
      said: (
        <>
          {checked ? 'Completed' : 'Reopened'} “<bdi>{taskWords(task)}</bdi>”.
        </>
      ),
    });
  };

  /** Sets a due date, answering the task as it is then and the date it had; null when it did not. */
  const setDue = async (
    source: GitSource,
    noteId: string,
    task: ExtractedTask,
    due: string | null,
  ) => {
    let answer: ReturnType<typeof setTaskDueInDoc> | null = null;
    const done = await change(source, noteId, (doc) => {
      answer = setTaskDueInDoc(doc, { index: task.index, due, expectedText: task.text });
    });
    const result = answer as ReturnType<typeof setTaskDueInDoc> | null;
    return done && result?.changed ? result : null;
  };
  /** The row whose date was just changed: sorted by date it moves, and the focus goes with it. */
  const moved = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = moved.current;
    if (key === null) return;
    const place = `[data-row="${CSS.escape(key)}"]`;
    // The list can be read again before the date is in it: the row it was in has the focus still.
    const focused = document.activeElement;
    if (focused?.closest(place)) return;
    if (focused && focused !== document.body) moved.current = null;
    else {
      const button = list.current?.querySelector<HTMLElement>(`${place} .tasks-due`);
      if (!button) return;
      moved.current = null;
      button.focus();
    }
  }, [shownGroups]);
  const pickDue = async (row: TaskRow, due: string | null) => {
    const { source, entry, task } = row;
    if (sort === 'due') moved.current = rowKey(row);
    const set = await setDue(source, entry.id, task, due);
    if (!set) {
      moved.current = null;
      return;
    }
    const today = days.get(source.id)!.today;
    const words = <bdi>{taskWords(task) || 'Untitled task'}</bdi>;
    setChanged({
      source,
      noteId: entry.id,
      task: { ...task, index: set.index, text: set.text },
      previousDue: set.previous,
      said: due ? (
        <>
          “{words}” is due {dueSaid(due, today)}.
        </>
      ) : (
        <>“{words}” has no due date.</>
      ),
    });
  };

  const undo = () => {
    if (!changed) return;
    setChanged(null);
    const { source, noteId, task, previousDue } = changed;
    if (previousDue === undefined) void toggle(source, noteId, task);
    else {
      moved.current = keyOf(source.id, noteId, task.index);
      void setDue(source, noteId, task, previousDue);
    }
  };

  const totalTasks = rows.length;
  const countLabel =
    status === 'open'
      ? `${totalTasks} Open`
      : status === 'completed'
        ? `${totalTasks} Completed`
        : counted(totalTasks, 'Task');
  const severalNotebooks = sources.length > 1 && !effectiveNotebookId;

  const taskRow = (row: TaskRow) => {
    const { source, entry, task } = row;
    const taskHref = `/notes/${entry.id}?task=${task.index}`;
    const words = taskWords(task) || 'Untitled task';
    const { today } = days.get(source.id)!;
    return (
      <li
        key={rowKey(row)}
        className={task.checked ? 'tasks-item done' : 'tasks-item'}
        data-testid="task-row"
        data-task-index={task.index}
        data-row={rowKey(row)}
      >
        <input
          type="checkbox"
          className="tasks-check"
          checked={task.checked}
          aria-label={task.checked ? `Mark “${words}” Open` : `Complete “${words}”`}
          data-event="tasks.toggle"
          data-testid="task-checkbox"
          onChange={() => void tickTask(row)}
        />
        <a
          className="tasks-item-link"
          href={addressOf(taskHref)}
          data-ui="item"
          data-event="tasks.open"
          data-testid="task-link"
          onClick={linkHandler(taskHref)}
        >
          <span className="tasks-item-text">{words}</span>
          {sort === 'due' ? (
            <span className="tasks-item-heading t-meta" data-testid="task-note">
              {displayTitle(entry.title)}
              {severalNotebooks ? ` · ${source.name}` : null}
            </span>
          ) : task.heading ? (
            <span className="tasks-item-heading t-meta">{task.heading}</span>
          ) : null}
        </a>
        <DueButton
          due={taskDue(task)}
          today={today}
          checked={task.checked}
          words={words}
          onPick={(due) => void pickDue(row, due)}
        />
      </li>
    );
  };

  return (
    <section
      className="tags-page tasks-page"
      aria-labelledby="tasks-page-heading"
      data-testid="tasks-page"
    >
      <div className="tags-page-top tasks-page-top" data-testid="tasks-page-top">
        <div className="tasks-heading">
          <h2 id="tasks-page-heading">Tasks</h2>
          <span className="muted t-meta" data-testid="tasks-count">
            {countLabel}
          </span>
        </div>
        <div className="tags-page-tools tasks-tools">
          {sources.length > 1 ? (
            <Select
              size="small"
              aria-label="Notebook"
              data-event="tasks.filter.notebook"
              data-testid="tasks-notebook"
              value={effectiveNotebookId}
              onChange={(event) => setNotebookId(event.target.value)}
            >
              <option value="">All Notebooks</option>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </Select>
          ) : null}
          <Segmented
            name={`${id}-status`}
            label="Status"
            value={status}
            options={STATUS_OPTIONS}
            event="tasks.filter.status"
            testId="tasks-status"
            onChange={setStatus}
          />
          <Select
            size="small"
            aria-label="Sort By"
            data-tip="Sort By"
            data-event="tasks.sort"
            data-testid="tasks-sort"
            value={sort}
            onChange={(event) => setSort(event.target.value === 'due' ? 'due' : 'note')}
          >
            <option value="note">By Note</option>
            <option value="due">By Due Date</option>
          </Select>
          <label className="tags-filter tags-page-filter tasks-filter">
            <Icon name="search" size={14} />
            <input
              className="input"
              type="search"
              aria-label="Filter Tasks"
              placeholder="Filter tasks"
              value={query}
              data-event="tasks.filter.query"
              data-testid="tasks-filter"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.preventDefault();
                  setQuery('');
                }
              }}
            />
          </label>
        </div>
      </div>

      <ToastSlot>
        {changed ? (
          <ActionToast
            tone="done"
            testId={changed.previousDue === undefined ? 'tasks-ticked-toast' : 'tasks-due-toast'}
            data-event="tasks.toast.dismiss"
            icon={<Icon name="check" />}
            actions={
              <button
                type="button"
                className="toast-action"
                data-ui="submit"
                data-event="tasks.toast.undo"
                data-testid="tasks-undo"
                onClick={undo}
              >
                Undo
              </button>
            }
            onDismiss={() => setChanged(null)}
            onHold={setHeld}
          >
            <span role="status">{changed.said}</span>
          </ActionToast>
        ) : null}
      </ToastSlot>
      <div ref={list} className="tags-page-scroll tasks-scroll" data-testid="tasks-scroll">
        {groups.length === 0 ? (
          <div className="empty-state compact" data-testid="tasks-empty">
            {!anyTasksInScope ? (
              <>
                <h3>No Tasks Yet</h3>
                <p>Checklist items and checkbox symbols in your notes show up here.</p>
              </>
            ) : query.trim() ? (
              <>
                <h3>No Matching Tasks</h3>
                <p>No tasks match “{query.trim()}”.</p>
                <button
                  type="button"
                  className="btn"
                  data-ui="dismiss"
                  data-event="tasks.filter.clear"
                  onClick={() => setQuery('')}
                >
                  Clear Filter
                </button>
              </>
            ) : (
              <>
                <h3>{status === 'open' ? 'All Caught Up' : 'No Completed Tasks'}</h3>
                <p>
                  {status === 'open'
                    ? 'Every task here is complete.'
                    : 'Completed tasks appear here once ticked.'}
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="tasks-groups" data-testid="tasks-groups">
            {shownGroups.map(({ group, rows: shown }) => (
              <section
                key={group.key}
                className="tasks-group"
                data-testid="tasks-group"
                data-note-id={typeof group.head === 'string' ? undefined : group.head.entry.id}
              >
                <header className="tasks-group-head" data-late={group.late ? '' : undefined}>
                  {typeof group.head === 'string' ? (
                    <h3 className="tasks-group-name t-row-label">{group.head}</h3>
                  ) : (
                    <NoteHead row={group.head} notebook={severalNotebooks} />
                  )}
                  <span className="muted t-meta">{group.rows.length}</span>
                </header>
                <ul className="tasks-list">{shown.map(taskRow)}</ul>
              </section>
            ))}
            {end}
          </div>
        )}
      </div>
    </section>
  );
}

/** A note's heading over its tasks: its key, its title as a link, and its notebook of several. */
function NoteHead({ row, notebook }: { readonly row: TaskRow; readonly notebook: boolean }) {
  const { source, entry } = row;
  const noteHref = `/notes/${entry.id}`;
  return (
    <>
      <a
        className="tasks-note-link t-row-label"
        href={addressOf(noteHref)}
        data-ui="item"
        data-event="tasks.open-note"
        onClick={linkHandler(noteHref)}
      >
        {entry.key ? <span className="pm-key-chip">{entry.key}</span> : null}
        <span>{displayTitle(entry.title)}</span>
      </a>
      {notebook ? <span className="tasks-nb-chip t-meta">{source.name}</span> : null}
    </>
  );
}
