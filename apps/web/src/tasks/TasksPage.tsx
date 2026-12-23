/**
 * Tasks across notes (PEN-214, `/tasks`):
 * Every GFM checklist item (`- [ ]` / `- [x]`) and stacked checkbox line symbol (`☐` / `☑`)
 * across open notebooks, grouped by note, with notebook/status/search filters, conflict-safe
 * inline Yjs toggling, and jump-to-task (`/notes/<id>?task=<index>`).
 */
import { type ExtractedTask, type TaskStatusFilter, matchesTaskFilter } from '@penmoss/core/tasks';
import { displayTitle } from '@penmoss/core/titles';
import { counted } from '@penmoss/core/words';
import { isPluginKind } from '@penmoss/model/plugin-kind';
import { toggleTaskInDoc } from '@penmoss/model/tasks';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import { useEffect, useId, useMemo, useState } from 'react';
import { addressOf } from '../address';
import type { NoteListEntry } from '../notes';
import { linkHandler } from '../router';
import { Segmented, useGrowingList, type SegmentedOption } from '../shell';
import { type GitSource, useSourcesState } from '../sources';
import { ActionToast, showToast, ToastSlot, useHeldTimeout } from '../toasts';
import './tasks.css';

interface NoteTaskGroup {
  readonly source: GitSource;
  readonly entry: NoteListEntry;
  readonly tasks: readonly ExtractedTask[];
}

const STATUS_OPTIONS: readonly SegmentedOption<TaskStatusFilter>[] = [
  { value: 'open', label: 'Open', testId: 'tasks-status-open' },
  { value: 'completed', label: 'Completed', testId: 'tasks-status-completed' },
  { value: 'all', label: 'All', testId: 'tasks-status-all' },
];

/** How long Undo stays after a tick took a task out of the list. */
const TICKED_MS = 6000;

/** A task a tick just took out of the list (Open or Completed shows only its own). */
interface Ticked {
  readonly source: GitSource;
  readonly noteId: string;
  /** The task as it is now. */
  readonly task: ExtractedTask;
}

export function TasksPage() {
  const { all: sources } = useSourcesState();
  const id = useId();
  const [tick, setTick] = useState(0);
  const [notebookId, setNotebookId] = useState('');
  const [status, setStatus] = useState<TaskStatusFilter>('open');
  const [query, setQuery] = useState('');
  const [ticked, setTicked] = useState<Ticked | null>(null);
  const setHeld = useHeldTimeout(ticked, TICKED_MS, () => setTicked(null));

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const offs = sources.map((source) => source.notes.subscribe(bump));
    return () => {
      for (const off of offs) off();
    };
  }, [sources]);

  const effectiveNotebookId =
    notebookId && sources.some((source) => source.id === notebookId) ? notebookId : '';

  const { groups, totalTasks, anyTasksInScope } = useMemo(() => {
    void tick;
    const activeSources = effectiveNotebookId
      ? sources.filter((source) => source.id === effectiveNotebookId)
      : sources;
    const matchedGroups: NoteTaskGroup[] = [];
    let count = 0;
    let any = false;

    for (const source of activeSources) {
      for (const entry of source.notes.list()) {
        if (entry.kind === 'base' || (entry.kind && isPluginKind(entry.kind))) continue;
        const allTasks = entry.tasks;
        if (!allTasks || allTasks.length === 0) continue;
        any = true;
        const filtered = allTasks.filter((task) =>
          matchesTaskFilter({ ...task, noteTitle: entry.title }, { status, query }),
        );
        if (filtered.length === 0) continue;
        matchedGroups.push({ source, entry, tasks: filtered });
        count += filtered.length;
      }
    }

    matchedGroups.sort(
      (a, b) => b.entry.updatedAt - a.entry.updatedAt || a.entry.id.localeCompare(b.entry.id),
    );
    return { groups: matchedGroups, totalTasks: count, anyTasksInScope: any };
  }, [sources, effectiveNotebookId, status, query, tick]);

  const { drawn, end } = useGrowingList(
    groups.length,
    JSON.stringify([effectiveNotebookId, status, query]),
  );

  const toggle = async (source: GitSource, noteId: string, task: ExtractedTask) => {
    try {
      await source.notes.editNote(noteId, (doc) => {
        toggleTaskInDoc(doc, {
          index: task.index,
          checked: !task.checked,
          expectedText: task.text,
        });
      });
      return true;
    } catch (error) {
      showToast({
        text: `Couldn’t update task: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
      });
      return false;
    }
  };
  const tickTask = async (source: GitSource, noteId: string, task: ExtractedTask) => {
    const done = await toggle(source, noteId, task);
    if (!done || status === 'all') return;
    setTicked({ source, noteId, task: { ...task, checked: !task.checked } });
  };
  const undo = () => {
    if (!ticked) return;
    setTicked(null);
    void toggle(ticked.source, ticked.noteId, ticked.task);
  };

  const countLabel =
    status === 'open'
      ? `${totalTasks} Open`
      : status === 'completed'
        ? `${totalTasks} Completed`
        : counted(totalTasks, 'Task');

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
        {ticked ? (
          <ActionToast
            tone="done"
            testId="tasks-ticked-toast"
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
            onDismiss={() => setTicked(null)}
            onHold={setHeld}
          >
            <span role="status">
              {ticked.task.checked ? 'Completed' : 'Reopened'} “<bdi>{ticked.task.text}</bdi>”.
            </span>
          </ActionToast>
        ) : null}
      </ToastSlot>
      <div className="tags-page-scroll tasks-scroll" data-testid="tasks-scroll">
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
            {groups.slice(0, drawn).map(({ source, entry, tasks }) => {
              const noteTitle = displayTitle(entry.title);
              const noteHref = `/notes/${entry.id}`;
              return (
                <section
                  key={`${source.id}:${entry.id}`}
                  className="tasks-group"
                  data-testid="tasks-group"
                  data-note-id={entry.id}
                >
                  <header className="tasks-group-head">
                    <a
                      className="tasks-note-link t-row-label"
                      href={addressOf(noteHref)}
                      data-ui="item"
                      data-event="tasks.open-note"
                      onClick={linkHandler(noteHref)}
                    >
                      {entry.key ? <span className="pm-key-chip">{entry.key}</span> : null}
                      <span>{noteTitle}</span>
                    </a>
                    {sources.length > 1 && !effectiveNotebookId ? (
                      <span className="tasks-nb-chip t-meta">{source.name}</span>
                    ) : null}
                    <span className="muted t-meta">{tasks.length}</span>
                  </header>
                  <ul className="tasks-list">
                    {tasks.map((task) => {
                      const taskHref = `/notes/${entry.id}?task=${task.index}`;
                      return (
                        <li
                          key={task.index}
                          className={task.checked ? 'tasks-item done' : 'tasks-item'}
                          data-testid="task-row"
                          data-task-index={task.index}
                        >
                          <input
                            type="checkbox"
                            className="tasks-check"
                            checked={task.checked}
                            aria-label={
                              task.checked
                                ? `Mark “${task.text || 'Untitled task'}” Open`
                                : `Complete “${task.text || 'Untitled task'}”`
                            }
                            data-event="tasks.toggle"
                            data-testid="task-checkbox"
                            onChange={() => void tickTask(source, entry.id, task)}
                          />
                          <a
                            className="tasks-item-link"
                            href={addressOf(taskHref)}
                            data-ui="item"
                            data-event="tasks.open"
                            data-testid="task-link"
                            onClick={linkHandler(taskHref)}
                          >
                            <span className="tasks-item-text">{task.text || 'Untitled task'}</span>
                            {task.heading ? (
                              <span className="tasks-item-heading t-meta">{task.heading}</span>
                            ) : null}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            {end}
          </div>
        )}
      </div>
    </section>
  );
}
