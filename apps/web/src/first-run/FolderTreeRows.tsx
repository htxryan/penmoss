/**
 * Pick Folder's tree, shared (A1620, A1703; PEN-274): the bar above it (Filter Folders and one
 * square Collapse All / Expand All) and each folder's row. The first run's Pick Folder
 * (FirstRunFolderPick.tsx) and Guided New Base's Notes step (bases/NewBaseDialog.tsx) draw the
 * same tree from `folder-tree.ts`, each with its own tracked ids and test ids.
 */
import { Icon } from '@penmoss/ui/icons';
import { Action, Filter, Marked } from './FirstRunFrame';
import { nameOf, type FolderNotebook } from './folder-tree';
import './first-run-steps.css';

/**
 * A tree's ids, each written out (an id is never built from data): its controls' tracked ids,
 * and the start of its test ids (`first-run-folder` → `-option`, `-toggle`, `-filter`, `-all` …).
 */
export interface FolderTreeIds {
  /** A folder's radio. */
  readonly choose: string;
  readonly toggle: string;
  readonly open: string;
  readonly clearFilter: string;
  readonly expandAll: string;
  readonly testId: string;
}

/** Filter Folders, and Collapse All or Expand All while nothing is filtered. */
export function FolderTreeBar({
  ids,
  query,
  onQuery,
  anyOpen,
  filtered,
  onAll,
}: {
  ids: FolderTreeIds;
  query: string;
  onQuery: (query: string) => void;
  /** Some folder is open: the button collapses them all. */
  anyOpen: boolean;
  /** A filter is on: every folder it keeps is open, so the button waits. */
  filtered: boolean;
  onAll: () => void;
}) {
  return (
    <span className="fr-row">
      <span className="fr-grow">
        <Filter
          label="Filter Folders"
          placeholder="Filter Folders"
          value={query}
          onChange={onQuery}
          testId={`${ids.testId}-filter`}
          clear={{ event: ids.clearFilter, testId: `${ids.testId}-clear` }}
        />
      </span>
      <button
        type="button"
        className="btn fr-square"
        data-ui="item"
        data-event={ids.expandAll}
        data-testid={`${ids.testId}-all`}
        aria-label={anyOpen ? 'Collapse All' : 'Expand All'}
        title={anyOpen ? 'Collapse All' : 'Expand All'}
        disabled={filtered}
        onClick={onAll}
      >
        <Icon name={anyOpen ? 'chevsTogether' : 'chevsApart'} size={16} />
      </button>
    </span>
  );
}

/**
 * One folder in the tree: a guide line for each level above (the accent on the chosen folder's
 * own line), a chevron when it holds folders, then its icon, name, count while closed and a tick
 * when chosen. A folder holding a notebook has the notebook's icon and name instead, and Open.
 * `detail`, when given, is the line under its name (Guided New Base: how many notes it holds).
 */
export function FolderRow({
  ids,
  radio,
  path,
  guides,
  chosen,
  onLine,
  dim,
  count,
  notebook,
  alreadyAdded = false,
  made = false,
  detail,
  expanded,
  query,
  onOpen,
  onToggle,
  onChoose,
}: {
  ids: FolderTreeIds;
  radio: string;
  path: string;
  guides: readonly boolean[];
  chosen: boolean;
  onLine: boolean;
  dim: boolean;
  count: number | null;
  notebook?: FolderNotebook | undefined;
  alreadyAdded?: boolean;
  made?: boolean;
  detail?: string | undefined;
  expanded: boolean | null;
  query: string;
  onOpen?: (() => void) | undefined;
  onToggle: () => void;
  onChoose: () => void;
}) {
  const name = nameOf(path);
  const text = (
    <>
      <Icon name={notebook ? 'notebook' : 'folder'} size={16} />
      <span className="fr-grow fr-frow-text">
        <span className="fr-ellipsis">
          <Marked text={name} query={query} />
        </span>
        {notebook ? (
          <span className="fr-frow-notebook" data-testid={`${ids.testId}-notebook-chip`}>
            {alreadyAdded
              ? `Notebook: ${notebook.name} · Already Added`
              : `Notebook: ${notebook.name}`}
          </span>
        ) : made ? (
          <span className="muted">New, made at the first sync</span>
        ) : detail ? (
          <span className="muted">{detail}</span>
        ) : null}
      </span>
      {count !== null ? <span className="fr-frow-count">{count}</span> : null}
    </>
  );
  return (
    <div
      className="fr-frow-line"
      data-on-line={onLine || undefined}
      data-dim={dim || undefined}
      data-chosen={chosen || undefined}
    >
      {guides.map((lit, level) => (
        <span key={level} className="fr-guide" data-lit={lit || undefined} aria-hidden="true" />
      ))}
      {expanded === null ? (
        <span className="fr-twisty" aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="fr-twisty"
          data-ui="item"
          data-event={ids.toggle}
          data-testid={`${ids.testId}-toggle`}
          aria-expanded={expanded}
          aria-label={expanded ? `Collapse ${name}` : `Expand ${name}`}
          onClick={onToggle}
        >
          <Icon name={expanded ? 'chevD' : 'chevR'} size={14} />
        </button>
      )}
      {notebook ? (
        <div
          className="fr-frow fr-frow-held"
          data-testid={`${ids.testId}-notebook`}
          data-path={path}
        >
          {text}
          {onOpen ? (
            <Action
              data-event={ids.open}
              icon="folder"
              testId={`${ids.testId}-open`}
              onClick={onOpen}
            >
              Open
            </Action>
          ) : null}
        </div>
      ) : (
        <label className="fr-frow" data-testid={`${ids.testId}-option`} data-path={path}>
          <input
            type="radio"
            name={radio}
            checked={chosen}
            data-event={ids.choose}
            onChange={onChoose}
          />
          {text}
          {chosen ? <Icon name="check" size={16} /> : null}
        </label>
      )}
    </div>
  );
}
