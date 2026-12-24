import { DEFAULT_GRAPH_TUNING, graphTuningOf, type GraphTuning } from '@penmoss/core/graph-tuning';
import { displayTitle } from '@penmoss/core/titles';
/**
 * The graph's data (T17): notes as nodes and wikilinks as undirected edges,
 * from the local link index, cut down by scope (the whole vault, or the notes
 * within `depth` links of one note) and filters (top-level folder, tag,
 * orphans, the notes a search finds), optionally with tags, links to missing
 * notes and attachments as nodes, and coloured by colour groups (PEN-379).
 * Pure and DOM-free.
 */

export interface GraphNoteInput {
  readonly id: string;
  readonly title: string;
  /** The note's top-level folder (its colour), or null at the top level. */
  readonly group: string | null;
  readonly tags: readonly string[];
  /** Ids of the notes it links to or embeds (unknown ids are ignored). */
  readonly links: readonly string[];
  /** What its links to notes that do not exist name (PEN-379). */
  readonly unresolved?: readonly string[];
  /** The pictures and files it holds (PEN-379). */
  readonly attachments?: readonly GraphAttachment[];
}

interface GraphAttachment {
  /** `attachments/<hash>.<ext>`: the same file in two notes is one node. */
  readonly path: string;
  readonly name: string;
}

export type GraphScope =
  | { readonly kind: 'global' }
  | { readonly kind: 'local'; readonly id: string; readonly depth: number };

export interface GraphFilters {
  /** Top-level folders to show (null: all). The top level is `null` in the set. */
  readonly groups: ReadonlySet<string | null> | null;
  /** Only notes with this tag (null: any). */
  readonly tag: string | null;
  /** Show notes with no links. */
  readonly orphans: boolean;
  /** Show tags as nodes, linked to their notes. */
  readonly tagNodes: boolean;
  /** Only these notes: what the Filter field's search finds (null: no search, PEN-379). */
  readonly ids?: ReadonlySet<string> | null;
  /** Show links to notes that do not exist, as faint nodes (PEN-379). */
  readonly unresolved?: boolean;
  /** Show the notes' pictures and files as nodes (PEN-379). */
  readonly attachments?: boolean;
}

export const DEFAULT_FILTERS: GraphFilters = {
  groups: null,
  tag: null,
  orphans: true,
  tagNodes: false,
  ids: null,
  unresolved: false,
  attachments: false,
};

/** The graph's colours for colour groups: `--pm-graph-1` to `--pm-graph-8`. */
export const GRAPH_COLOURS = 8;

/** A colour group (PEN-379): the notes its search finds, in one of the eight colours (0–7). */
export interface ColourGroup {
  readonly ids: ReadonlySet<string>;
  readonly colour: number;
}

export interface GraphNode {
  readonly id: string;
  readonly label: string;
  readonly kind: 'note' | 'tag' | 'unresolved' | 'attachment';
  readonly group: string | null;
  /**
   * Its colour group's colour (0–7), the first group that finds it; null with colour groups
   * set and none finding it (the ungrouped colour). Absent: coloured by its folder.
   */
  readonly colour?: number | null;
  /** Edges at this node, in the shown graph. */
  degree: number;
}

interface GraphEdge {
  readonly source: string;
  readonly target: string;
  readonly tag: boolean;
}

export interface GraphData {
  readonly nodes: GraphNode[];
  readonly edges: GraphEdge[];
}

const TAG_PREFIX = 'tag:';
const UNRESOLVED_PREFIX = 'unresolved:';
const ATTACHMENT_PREFIX = 'attachment:';

/** Unique undirected edges between known notes, without self-links. */
function noteEdges(notes: ReadonlyMap<string, GraphNoteInput>): GraphEdge[] {
  // A link as one number, from its ends' places: the ids joined took a third of the graph's
  // opening at 50,000 notes.
  const places = new Map<string, number>();
  for (const id of notes.keys()) places.set(id, places.size);
  const seen = new Set<number>();
  const edges: GraphEdge[] = [];
  let from = 0;
  for (const note of notes.values()) {
    for (const target of note.links) {
      const to = places.get(target);
      if (to === undefined || to === from) continue;
      const key = from < to ? from * notes.size + to : to * notes.size + from;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: note.id, target, tag: false });
    }
    from++;
  }
  return edges;
}

export function buildGraph(
  input: readonly GraphNoteInput[],
  scope: GraphScope,
  filters: GraphFilters = DEFAULT_FILTERS,
  colourGroups: readonly ColourGroup[] = [],
): GraphData {
  const all = new Map(input.map((note) => [note.id, note]));
  let edges = noteEdges(all);
  let keep: Set<string>;
  const center = scope.kind === 'local' ? scope.id : null;

  if (scope.kind === 'local') {
    const adjacent = new Map<string, string[]>();
    for (const edge of edges) {
      (adjacent.get(edge.source) ?? adjacent.set(edge.source, []).get(edge.source)!).push(
        edge.target,
      );
      (adjacent.get(edge.target) ?? adjacent.set(edge.target, []).get(edge.target)!).push(
        edge.source,
      );
    }
    keep = new Set(all.has(scope.id) ? [scope.id] : []);
    let frontier = [...keep];
    for (let hop = 0; hop < scope.depth && frontier.length > 0; hop++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const other of adjacent.get(id) ?? []) {
          if (!keep.has(other)) {
            keep.add(other);
            next.push(other);
          }
        }
      }
      frontier = next;
    }
  } else {
    keep = new Set(all.keys());
  }

  // Folder, tag and search filters (the local graph's centre always stays).
  for (const id of [...keep]) {
    if (id === center) continue;
    const note = all.get(id)!;
    if (filters.groups && !filters.groups.has(note.group)) keep.delete(id);
    else if (filters.tag && !note.tags.includes(filters.tag)) keep.delete(id);
    else if (filters.ids && !filters.ids.has(id)) keep.delete(id);
  }
  edges = edges.filter((edge) => keep.has(edge.source) && keep.has(edge.target));

  const degree = new Map<string, number>();
  const bump = (id: string) => degree.set(id, (degree.get(id) ?? 0) + 1);
  for (const edge of edges) {
    bump(edge.source);
    bump(edge.target);
  }
  if (!filters.orphans) {
    for (const id of [...keep]) if (id !== center && !degree.has(id)) keep.delete(id);
  }

  // The first colour group that finds a note gives its colour (PEN-379).
  const colourOf = (id: string): number | null => {
    for (const group of colourGroups) if (group.ids.has(id)) return group.colour % GRAPH_COLOURS;
    return null;
  };
  const nodes: GraphNode[] = [...keep].map((id) => {
    const note = all.get(id)!;
    return {
      id,
      label: displayTitle(note.title),
      kind: 'note',
      group: note.group,
      ...(colourGroups.length > 0 ? { colour: colourOf(id) } : {}),
      degree: 0,
    };
  });
  /** Nodes that are not notes, each once, linked to every shown note that has it. */
  const extra = (
    prefix: string,
    kind: GraphNode['kind'],
    each: (note: GraphNoteInput) => readonly { key: string; label: string }[],
  ) => {
    const found = new Map<string, { label: string; ids: string[] }>();
    for (const id of keep) {
      for (const item of each(all.get(id)!)) {
        const entry =
          found.get(item.key) ?? found.set(item.key, { label: item.label, ids: [] }).get(item.key)!;
        if (!entry.ids.includes(id)) entry.ids.push(id);
      }
    }
    for (const [key, { label, ids }] of found) {
      const nodeId = `${prefix}${key}`;
      nodes.push({ id: nodeId, label, kind, group: null, degree: 0 });
      for (const id of ids) edges.push({ source: id, target: nodeId, tag: true });
    }
  };
  if (filters.unresolved) {
    extra(UNRESOLVED_PREFIX, 'unresolved', (note) =>
      (note.unresolved ?? []).flatMap((target) => {
        const label = target.trim();
        return label ? [{ key: label.toLowerCase(), label }] : [];
      }),
    );
  }
  if (filters.attachments) {
    extra(ATTACHMENT_PREFIX, 'attachment', (note) =>
      (note.attachments ?? []).map((file) => ({ key: file.path, label: file.name || file.path })),
    );
  }
  if (filters.tagNodes) {
    const tags = new Map<string, string[]>();
    for (const id of keep) {
      for (const tag of all.get(id)!.tags) (tags.get(tag) ?? tags.set(tag, []).get(tag)!).push(id);
    }
    for (const [tag, ids] of tags) {
      nodes.push({
        id: `${TAG_PREFIX}${tag}`,
        label: `#${tag}`,
        kind: 'tag',
        group: null,
        degree: 0,
      });
      for (const id of ids) edges.push({ source: id, target: `${TAG_PREFIX}${tag}`, tag: true });
    }
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const edge of edges) {
    byId.get(edge.source)!.degree++;
    byId.get(edge.target)!.degree++;
  }
  return { nodes, edges };
}

/** Every tag on the notes, most used first (for the tag filter). */
export function tagsOf(input: readonly GraphNoteInput[]): string[] {
  const counts = new Map<string, number>();
  for (const note of input)
    for (const tag of note.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
}

/** A synthetic vault of `notes` notes and about `links` links, in clusters (perf tests). */
export function syntheticGraph(notes: number, links: number, seed = 1): GraphNoteInput[] {
  let state = seed;
  // `Math.imul`: a plain product loses its low bits past 2^53, and the numbers soon repeat, so
  // 150,000 links were 10,657 different ones.
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const groups = ['Journal', 'Projects', 'Areas', 'Reading', 'Inbox', null];
  const out = Array.from({ length: notes }, (_, i) => ({
    id: `n${i}`,
    title: `Note ${i}`,
    group: groups[i % groups.length]!,
    tags: i % 7 === 0 ? ['review'] : [],
    links: [] as string[],
  }));
  for (let i = 0; i < links; i++) {
    const from = Math.floor(random() * notes);
    // Mostly near neighbours (clusters), sometimes anywhere.
    const to =
      random() < 0.8
        ? (from + 1 + Math.floor(random() * 20)) % notes
        : Math.floor(random() * notes);
    out[from]!.links.push(`n${to}`);
  }
  return out;
}

/** A colour group as kept (PEN-379): a search, and one of the eight colours (0–7). */
export interface GraphColourGroup {
  readonly query: string;
  readonly colour: number;
}

/** The most colour groups a graph keeps. */
export const MAX_COLOUR_GROUPS = 16;

/** The longest Filter or colour group search kept. */
const MAX_QUERY = 500;

/**
 * The graph's filters and colour groups as this device keeps them for a notebook (PEN-379, plan
 * decision 11): JSON, so sets are lists; a folder of `undefined` is All Folders.
 */
export interface GraphSettings {
  /** The Filter field: a search, with operators (empty: every note). */
  readonly query: string;
  /** One top-level folder's notes (null: the top level's), or every folder's when absent. */
  readonly folder?: string | null;
  readonly tag: string | null;
  readonly orphans: boolean;
  readonly tagNodes: boolean;
  readonly unresolved: boolean;
  readonly attachments: boolean;
  readonly colourGroups: readonly GraphColourGroup[];
  /** The display and force sliders (Ryan's answer), each a multiple of Penmoss's own. */
  readonly tuning: GraphTuning;
}

export const DEFAULT_GRAPH_SETTINGS: GraphSettings = {
  query: '',
  tag: null,
  orphans: true,
  tagNodes: false,
  unresolved: false,
  attachments: false,
  colourGroups: [],
  tuning: DEFAULT_GRAPH_TUNING,
};

const text = (value: unknown, max = MAX_QUERY): string | null =>
  typeof value === 'string' ? value.slice(0, max) : null;
const flag = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

/** Kept settings read back: anything unreadable takes its default. */
export function graphSettingsOf(stored: unknown): GraphSettings {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_GRAPH_SETTINGS;
  }
  const value = stored as Record<string, unknown>;
  const groups = Array.isArray(value['colourGroups']) ? (value['colourGroups'] as unknown[]) : [];
  const folder = value['folder'];
  return {
    query: text(value['query']) ?? '',
    ...(folder === null || typeof folder === 'string' ? { folder } : {}),
    tag: text(value['tag'], 200),
    orphans: flag(value['orphans'], true),
    tagNodes: flag(value['tagNodes'], false),
    unresolved: flag(value['unresolved'], false),
    attachments: flag(value['attachments'], false),
    colourGroups: groups
      .flatMap((group): GraphColourGroup[] => {
        if (typeof group !== 'object' || group === null) return [];
        const query = text((group as Record<string, unknown>)['query']);
        const colour = (group as Record<string, unknown>)['colour'];
        return query !== null && Number.isInteger(colour) && (colour as number) >= 0
          ? [{ query, colour: (colour as number) % GRAPH_COLOURS }]
          : [];
      })
      .slice(0, MAX_COLOUR_GROUPS),
    tuning: graphTuningOf(value['tuning']),
  };
}

/** The filters `settings` ask for, with the notes the Filter field's search found. */
export function graphFiltersOf(
  settings: GraphSettings,
  ids: ReadonlySet<string> | null,
): GraphFilters {
  return {
    groups: settings.folder === undefined ? null : new Set([settings.folder]),
    tag: settings.tag,
    orphans: settings.orphans,
    tagNodes: settings.tagNodes,
    ids: settings.query.trim() ? ids : null,
    unresolved: settings.unresolved,
    attachments: settings.attachments,
  };
}

/** The colour no group uses yet (the first, when all are), for a new group. */
export function nextColour(groups: readonly GraphColourGroup[]): number {
  for (let colour = 0; colour < GRAPH_COLOURS; colour++) {
    if (!groups.some((group) => group.colour === colour)) return colour;
  }
  return groups.length % GRAPH_COLOURS;
}
