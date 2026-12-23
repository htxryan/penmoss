/**
 * The note side panel's Local Graph tab (T51 item 6, A936): the open note's
 * neighbourhood, the notes within one to three links of it, drawn as the
 * graph page draws it, with Open Full Graph a click away. Loaded lazily with
 * d3-force and the graph's styles (NoteView), so a note that never shows the
 * tab never pays for them. A click on a note opens it.
 */
import { GraphCanvas } from '@penmoss/ui/graph/GraphCanvas';
import { buildGraph, DEFAULT_FILTERS, type ColourGroup } from '@penmoss/ui/graph/model';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import { useDeferredValue, useId, useMemo, useState } from 'react';
import { displayTitle, useDeferredNoteList, useNotes } from '../notes';
import { navigate, notePath } from '../router';
import { devicePref, useDevicePref } from '../device-pref';
import { useWorkspaceState } from '../workspace';
import { useSource } from '../sources';
import { GraphInputCache } from './data';
import { useGraphMatches, useGraphSettings } from './settings';
import { graphPath } from './path';
import '@penmoss/ui/app/graph/graph.css';
import { counted } from '@penmoss/core/words';
import { addressOf } from '../address';

const DEPTHS = [1, 2, 3] as const;
const DEPTH_KEY = 'penmoss.noteGraphDepth';

/** The depth last chosen on this device (2 until one is). */
const depthPref = devicePref(DEPTH_KEY, {
  parse: (stored) => {
    const value = Number(stored);
    return (DEPTHS as readonly number[]).includes(value) ? value : 2;
  },
  serialise: (depth) => String(depth),
});

export function NoteGraph({ noteId }: { readonly noteId: string }) {
  const notes = useNotes();
  // The list changes whenever a note's title or content does; links are read with it.
  const list = useDeferredNoteList();
  const snapshot = useDeferredValue(useWorkspaceState().snapshot);
  const [cache] = useState(() => new GraphInputCache());
  const [depth, setDepth] = useDevicePref(depthPref);
  const depthId = useId();
  const input = useMemo(
    () =>
      cache.get(notes.localLinks(), {
        folders: snapshot.folders,
        registry: snapshot.notes,
        rootSortMode: snapshot.rootSortMode,
      }),
    // As GraphPage: `list` stands for the note store's state, which localLinks reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, list, snapshot, cache],
  );
  // The notebook's colour groups colour its neighbourhood as they do the full graph (PEN-379).
  const source = useSource();
  const sourceId = source?.id ?? '';
  const [settings] = useGraphSettings(source);
  const matches = useGraphMatches(
    useMemo(() => ({ ...settings, query: '' }), [settings]),
    sourceId,
    list,
  );
  const colourGroups = useMemo(
    () =>
      settings.colourGroups.flatMap((group, index): ColourGroup[] => {
        const ids = matches.colours[index] ?? null;
        return group.query.trim() && ids ? [{ ids, colour: group.colour }] : [];
      }),
    [settings, matches],
  );
  const data = useMemo(
    () =>
      buildGraph(input.notes, { kind: 'local', id: noteId, depth }, DEFAULT_FILTERS, colourGroups),
    [input, noteId, depth, colourGroups],
  );
  const colourOrder = useMemo(() => input.groups.map((group) => group.id), [input]);
  const names = useMemo(
    () => new Map(input.groups.map((group) => [group.id, group.name])),
    [input],
  );
  const known = data.nodes.some((node) => node.id === noteId);
  const title = displayTitle(list.find((entry) => entry.id === noteId)?.title ?? '');
  const others = data.nodes.length - (known ? 1 : 0);
  const links = data.edges.length;

  return (
    <section className="note-graph" aria-labelledby={`${depthId}-h`} data-testid="note-graph">
      <h2 id={`${depthId}-h`} className="info-heading">
        Local Graph
      </h2>
      <div className="note-graph-bar">
        <label className="note-graph-depth" htmlFor={depthId}>
          Depth
        </label>
        <Select
          id={depthId}
          size="small"
          value={depth}
          data-event="graph.depth"
          data-testid="note-graph-depth"
          onChange={(event) => {
            const next = Number(event.target.value);
            setDepth(next);
          }}
        >
          {DEPTHS.map((value) => (
            <option key={value} value={value}>
              {counted(value, 'Link')}
            </option>
          ))}
        </Select>
        <span className="note-graph-count muted" data-testid="note-graph-count">
          {counted(others, 'note')} · {counted(links, 'link')}
        </span>
      </div>
      {known && others > 0 ? (
        <div className="note-graph-canvas">
          <GraphCanvas
            data={data}
            groups={colourOrder}
            centre={noteId}
            groupName={(group) => names.get(group) ?? null}
            onOpen={(id, newTab) => {
              if (newTab) window.open(addressOf(notePath(id)), '_blank', 'noopener');
              else navigate(notePath(id));
            }}
            label={`Local graph: ${counted(others, 'note')} within ${counted(depth, 'link')} of ${title}`}
          />
        </div>
      ) : (
        <p className="note-graph-empty muted" data-testid="note-graph-empty">
          {known
            ? 'No links yet. Link to another note with [[ and it shows here.'
            : 'This note is not in the graph yet.'}
        </p>
      )}
      <button
        type="button"
        className="btn quiet note-graph-open"
        data-ui="item"
        data-event="graph.open-full"
        data-testid="open-full-graph"
        onClick={() => navigate(graphPath(noteId, true))}
      >
        <Icon name="graph" size={16} />
        Open Full Graph
      </button>
    </section>
  );
}
