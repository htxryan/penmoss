/**
 * The graph view (T17): the whole vault, or the notes within a few links of
 * one note, with filters (a search, top-level folder, tag, orphans, tags,
 * links to missing notes and attachments as nodes) and colour groups
 * (PEN-379), and a legend of the colours. Loaded lazily with d3-force; the
 * app passes the notes and links from its local index, and the notes each
 * search finds.
 */
import {
  DEFAULT_GRAPH_TUNING,
  GRAPH_SLIDERS,
  isDefaultTuning,
  type GraphSlider,
} from '@penmoss/core/graph-tuning';
import { counted } from '@penmoss/core/words';
import { useMemo, useState } from 'react';
import { GraphCanvas } from './GraphCanvas';
import {
  buildGraph,
  DEFAULT_GRAPH_SETTINGS,
  GRAPH_COLOURS,
  graphFiltersOf,
  MAX_COLOUR_GROUPS,
  nextColour,
  tagsOf,
  type ColourGroup,
  type GraphColourGroup,
  type GraphNoteInput,
  type GraphScope,
  type GraphSettings,
} from './model';
import { Select } from '../controls/Select';
import { Icon } from '../icons/Icon';

export interface GraphGroup {
  /** A top-level folder's id; null for notes at the top level. */
  readonly id: string | null;
  readonly name: string;
}

export interface GraphViewProps {
  readonly notes: readonly GraphNoteInput[];
  /** Top-level folders in sidebar order (their colours follow this order). */
  readonly groups: readonly GraphGroup[];
  /** The note a local graph centres on (null: only the global graph). */
  readonly note: string | null;
  /** Whether the local graph is shown. */
  readonly local: boolean;
  readonly onLocalChange: (local: boolean) => void;
  readonly onOpen: (id: string, newTab: boolean) => void;
  /** The note's title, for the local graph's heading. */
  readonly noteTitle?: string | null;
  /** The filters and colour groups, kept by the app (PEN-379); held here when absent. */
  readonly settings?: GraphSettings;
  readonly onSettingsChange?: (settings: GraphSettings) => void;
  /**
   * The notes each search finds: the Filter field's, and each colour group's in order (null:
   * not known yet, or no search).
   */
  readonly matches?: {
    readonly filter: ReadonlySet<string> | null;
    readonly colours: readonly (ReadonlySet<string> | null)[];
  };
}

const DEPTHS = [1, 2, 3, 4] as const;
const ALL = '*';
const TOP = '';

export function GraphView({
  notes,
  groups,
  note,
  local,
  onLocalChange,
  onOpen,
  noteTitle,
  settings: given,
  onSettingsChange,
  matches,
}: GraphViewProps) {
  const [depth, setDepth] = useState(2);
  const [held, setHeld] = useState<GraphSettings>(DEFAULT_GRAPH_SETTINGS);
  const settings = given ?? held;
  const change = (next: Partial<GraphSettings>) => {
    const value = { ...settings, ...next };
    if (onSettingsChange) onSettingsChange(value);
    else setHeld(value);
  };
  const [editingGroups, setEditingGroups] = useState(false);
  const [tuning, setTuning] = useState(false);
  const tags = useMemo(() => tagsOf(notes), [notes]);
  const isLocal = local && note !== null;
  const scope: GraphScope = isLocal ? { kind: 'local', id: note, depth } : { kind: 'global' };
  const scopeKey = isLocal ? `local:${note}:${depth}` : 'global';
  const filters = useMemo(
    () => graphFiltersOf(settings, matches?.filter ?? null),
    [settings, matches],
  );
  // Colour groups whose notes are known; a blank search colours nothing.
  const colourGroups = useMemo(
    () =>
      settings.colourGroups.flatMap((group, index): ColourGroup[] => {
        const ids = matches?.colours[index] ?? null;
        return group.query.trim() && ids ? [{ ids, colour: group.colour }] : [];
      }),
    [settings, matches],
  );
  const data = useMemo(
    () => buildGraph(notes, scope, filters, colourGroups),
    // `scope` is rebuilt each render; scopeKey says when it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, scopeKey, filters, colourGroups],
  );
  const setGroups = (colourGroups: readonly GraphColourGroup[]) => change({ colourGroups });
  const editGroup = (index: number, next: Partial<GraphColourGroup>) =>
    setGroups(
      settings.colourGroups.map((group, at) => (at === index ? { ...group, ...next } : group)),
    );
  const moveGroup = (index: number, by: number) => {
    const list = [...settings.colourGroups];
    const [moved] = list.splice(index, 1);
    list.splice(index + by, 0, moved!);
    setGroups(list);
  };
  const grouped = settings.colourGroups.length > 0;
  const colourOrder = useMemo(() => groups.map((group) => group.id), [groups]);
  const names = useMemo(() => new Map(groups.map((group) => [group.id, group.name])), [groups]);
  const shownGroups = useMemo(() => {
    const present = new Set(data.nodes.map((node) => node.group));
    return groups.filter((group) => present.has(group.id));
  }, [data, groups]);
  const noteCount = data.nodes.filter((node) => node.kind === 'note').length;
  const linkCount = data.edges.filter((edge) => !edge.tag).length;
  const groupValue =
    settings.folder === undefined ? ALL : settings.folder === null ? TOP : settings.folder;

  return (
    <section className="pm-graph" data-testid="graph-view" aria-label="Graph">
      <div className="pm-graph-bar" role="toolbar" aria-label="Graph options">
        <div className="pm-graph-scope" role="group" aria-label="Scope">
          <button
            type="button"
            aria-pressed={!isLocal}
            onClick={() => onLocalChange(false)}
            data-event="graph.scope.all"
            data-testid="graph-global"
          >
            All Notes
          </button>
          <button
            type="button"
            aria-pressed={isLocal}
            disabled={note === null}
            onClick={() => onLocalChange(true)}
            data-event="graph.scope.local"
            data-testid="graph-local"
            title={note === null ? 'Open a note to see its local graph' : undefined}
          >
            {noteTitle ? `Around “${noteTitle}”` : 'This Note'}
          </button>
        </div>
        <label className="pm-graph-field">
          Filter
          <input
            type="search"
            className="pm-graph-input"
            value={settings.query}
            placeholder="Search notes…"
            spellCheck={false}
            aria-label="Filter the Graph"
            data-event="graph.filter"
            data-testid="graph-filter"
            onChange={(event) => change({ query: event.target.value })}
          />
        </label>
        {isLocal && (
          <label className="pm-graph-field">
            Depth
            <Select
              size="small"
              value={depth}
              onChange={(event) => setDepth(Number(event.target.value))}
              data-event="graph.depth"
              data-testid="graph-depth"
            >
              {DEPTHS.map((value) => (
                <option key={value} value={value}>
                  {counted(value, 'Link')}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="pm-graph-field">
          Folder
          <Select
            size="small"
            value={groupValue}
            data-event="graph.folder"
            data-testid="graph-folder"
            onChange={(event) => {
              const value = event.target.value;
              const next: GraphSettings = { ...settings };
              if (value === ALL) delete (next as { folder?: string | null }).folder;
              else (next as { folder?: string | null }).folder = value === TOP ? null : value;
              if (onSettingsChange) onSettingsChange(next);
              else setHeld(next);
            }}
          >
            <option value={ALL}>All Folders</option>
            {groups.map((group) => (
              <option key={group.id ?? TOP} value={group.id ?? TOP}>
                {group.name}
              </option>
            ))}
          </Select>
        </label>
        {tags.length > 0 && (
          <>
            <label className="pm-graph-field">
              Tag
              <Select
                size="small"
                value={settings.tag ?? ALL}
                data-event="graph.tag"
                data-testid="graph-tag"
                onChange={(event) =>
                  change({ tag: event.target.value === ALL ? null : event.target.value })
                }
              >
                <option value={ALL}>Any Tag</option>
                {tags.map((tag) => (
                  <option key={tag} value={tag}>
                    #{tag}
                  </option>
                ))}
              </Select>
            </label>
            <label className="pm-graph-check">
              <input
                type="checkbox"
                checked={settings.tagNodes}
                data-event="graph.tag-nodes"
                onChange={(event) => change({ tagNodes: event.target.checked })}
              />
              Tags as Nodes
            </label>
          </>
        )}
        <label className="pm-graph-check">
          <input
            type="checkbox"
            checked={settings.orphans}
            data-event="graph.orphans"
            data-testid="graph-orphans"
            onChange={(event) => change({ orphans: event.target.checked })}
          />
          Unlinked Notes
        </label>
        <label className="pm-graph-check">
          <input
            type="checkbox"
            checked={settings.unresolved}
            data-event="graph.unresolved"
            data-testid="graph-unresolved"
            onChange={(event) => change({ unresolved: event.target.checked })}
          />
          Unresolved Links
        </label>
        <label className="pm-graph-check">
          <input
            type="checkbox"
            checked={settings.attachments}
            data-event="graph.attachments"
            data-testid="graph-attachments"
            onChange={(event) => change({ attachments: event.target.checked })}
          />
          Attachments
        </label>
        {/* The two panels' toggles, equal in width as a pair (Equal answers). */}
        <div className="pm-graph-panels" role="group" aria-label="Panels">
          <button
            type="button"
            className="pm-graph-button"
            aria-pressed={editingGroups}
            aria-expanded={editingGroups}
            data-event="graph.colour-groups"
            data-testid="graph-colour-groups"
            onClick={() => setEditingGroups(!editingGroups)}
          >
            <Icon name="palette" size={14} />
            Colour Groups
          </button>
          <button
            type="button"
            className="pm-graph-button"
            aria-pressed={tuning}
            aria-expanded={tuning}
            data-event="graph.tuning"
            data-testid="graph-tuning"
            onClick={() => setTuning(!tuning)}
          >
            <Icon name="sliders" size={14} />
            Display and Forces
          </button>
        </div>
        <p className="pm-graph-count" data-testid="graph-count">
          {counted(noteCount, 'note')} · {counted(linkCount, 'link')}
        </p>
      </div>
      {editingGroups && (
        <div className="pm-graph-groups" data-testid="graph-groups">
          <ol className="pm-graph-group-list" aria-label="Colour Groups">
            {settings.colourGroups.map((group, index) => (
              <li key={index} data-testid="graph-group">
                <button
                  type="button"
                  className="pm-graph-swatch-button"
                  aria-label={`Colour ${group.colour + 1} of ${GRAPH_COLOURS}: Change Colour`}
                  title="Change Colour"
                  data-event="graph.colour-group.colour"
                  data-testid="graph-group-colour"
                  onClick={() => editGroup(index, { colour: (group.colour + 1) % GRAPH_COLOURS })}
                >
                  <span className="pm-graph-swatch" data-group={group.colour} aria-hidden="true" />
                </button>
                <input
                  type="search"
                  className="pm-graph-input"
                  value={group.query}
                  placeholder="tag:garden  path:Projects  “words”"
                  spellCheck={false}
                  aria-label={`Colour Group ${index + 1}: Search`}
                  data-event="graph.colour-group.query"
                  data-testid="graph-group-query"
                  onChange={(event) => editGroup(index, { query: event.target.value })}
                />
                <button
                  type="button"
                  className="pm-graph-icon"
                  aria-label="Move Up"
                  title="Move Up"
                  disabled={index === 0}
                  data-event="graph.colour-group.up"
                  onClick={() => moveGroup(index, -1)}
                >
                  <Icon name="chevU" size={14} />
                </button>
                <button
                  type="button"
                  className="pm-graph-icon"
                  aria-label="Move Down"
                  title="Move Down"
                  disabled={index === settings.colourGroups.length - 1}
                  data-event="graph.colour-group.down"
                  onClick={() => moveGroup(index, 1)}
                >
                  <Icon name="chevD" size={14} />
                </button>
                <button
                  type="button"
                  className="pm-graph-icon"
                  aria-label="Remove Colour Group"
                  title="Remove Colour Group"
                  data-event="graph.colour-group.remove"
                  data-testid="graph-group-remove"
                  onClick={() => setGroups(settings.colourGroups.filter((_, at) => at !== index))}
                >
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="pm-graph-button"
            disabled={settings.colourGroups.length >= MAX_COLOUR_GROUPS}
            data-event="graph.colour-group.new"
            data-testid="graph-group-new"
            onClick={() =>
              setGroups([
                ...settings.colourGroups,
                { query: '', colour: nextColour(settings.colourGroups) },
              ])
            }
          >
            <Icon name="plus" size={14} />
            New Colour Group
          </button>
        </div>
      )}
      {tuning && (
        <div className="pm-graph-tuning" data-testid="graph-tuning-panel">
          {(['display', 'forces'] as const).map((section) => (
            <fieldset key={section} className="pm-graph-sliders">
              <legend className="t-list-head">
                {section === 'display' ? 'Display' : 'Forces'}
              </legend>
              {GRAPH_SLIDERS.filter((slider) => slider.section === section).map((slider) => (
                <TuningSlider
                  key={slider.key}
                  slider={slider}
                  value={settings.tuning[slider.key]}
                  onChange={(value) =>
                    change({ tuning: { ...settings.tuning, [slider.key]: value } })
                  }
                />
              ))}
            </fieldset>
          ))}
          <button
            type="button"
            className="pm-graph-button"
            disabled={isDefaultTuning(settings.tuning)}
            data-event="graph.tuning.reset"
            data-testid="graph-tuning-reset"
            onClick={() => change({ tuning: DEFAULT_GRAPH_TUNING })}
          >
            <Icon name="undo" size={14} />
            Restore Defaults
          </button>
        </div>
      )}
      {grouped ? (
        <ul className="pm-graph-legend" aria-label="Colour Groups" data-testid="graph-legend">
          {settings.colourGroups.map((group, index) =>
            group.query.trim() ? (
              <li key={index}>
                <span className="pm-graph-swatch" data-group={group.colour} aria-hidden="true" />
                <span data-user-text="">{group.query}</span>
              </li>
            ) : null,
          )}
          <li>
            <span className="pm-graph-swatch" data-group="none" aria-hidden="true" />
            Other Notes
          </li>
        </ul>
      ) : (
        shownGroups.length > 1 && (
          <ul className="pm-graph-legend" aria-label="Folder colours">
            {shownGroups.map((group) => (
              <li key={group.id ?? TOP}>
                <span
                  className="pm-graph-swatch"
                  data-group={group.id === null ? 'none' : colourOrder.indexOf(group.id) % 8}
                  aria-hidden="true"
                />
                {group.name}
              </li>
            ))}
          </ul>
        )
      )}
      {data.nodes.length === 0 ? (
        <p className="pm-graph-empty" data-testid="graph-empty">
          {notes.length === 0 ? 'No notes yet.' : 'No notes match these filters.'}
        </p>
      ) : (
        <GraphCanvas
          data={data}
          groups={colourOrder}
          centre={isLocal ? note : null}
          groupName={(group) => names.get(group) ?? null}
          onOpen={onOpen}
          tuning={settings.tuning}
          label={
            isLocal
              ? `Local graph: ${noteCount} notes within ${depth} links of ${noteTitle ?? 'this note'}`
              : `Graph of ${noteCount} notes and ${linkCount} links`
          }
        />
      )}
    </section>
  );
}

/**
 * One Display or Forces slider (PEN-379): it moves the graph as it slides, and the notebook keeps
 * where it was let go (the app waits for a pause before writing).
 */
function TuningSlider({
  slider,
  value,
  onChange,
}: {
  readonly slider: GraphSlider;
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  return (
    <label className="pm-graph-slider">
      <span>{slider.label}</span>
      <input
        type="range"
        min={slider.min}
        max={slider.max}
        step={slider.step}
        value={value}
        aria-valuetext={`${Math.round(value * 100)}%`}
        data-event={slider.event}
        data-testid={`graph-slider-${slider.key}`}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}
