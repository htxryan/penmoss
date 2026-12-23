/**
 * The graph's input from the app (T17): every listed note with the notes it
 * links to, from this device's link index (the replica, A7), its top-level
 * folder for colour, and its tags, unresolved links and attachments (PEN-379). No server call: the graph works offline and
 * costs the Worker nothing (D20).
 */
import {
  buildTree,
  effectiveParents,
  type FolderRecord,
  type SortMode,
} from '@penmoss/core/workspace';
import type { GraphGroup } from '@penmoss/ui/graph/GraphView';
import type { GraphNoteInput } from '@penmoss/ui/graph/model';
import { displayTitle, type LocalLinks } from '../notes';

export interface GraphSource {
  readonly folders: readonly FolderRecord[];
  readonly registry: readonly { readonly id: string; readonly folderId: string | null }[];
  readonly rootSortMode: SortMode;
}

/** Each folder's top-level ancestor (itself at the top level). */
export function topLevelOf(folders: readonly FolderRecord[]): Map<string, string> {
  const parents = effectiveParents(folders);
  const top = new Map<string, string>();
  for (const folder of folders) {
    let current = folder.id;
    for (
      let parent = parents.get(current) ?? null;
      parent !== null;
      parent = parents.get(parent) ?? null
    ) {
      current = parent;
    }
    top.set(folder.id, current);
  }
  return top;
}

export function graphInput(
  local: readonly LocalLinks[],
  source: GraphSource,
): { notes: GraphNoteInput[]; groups: GraphGroup[] } {
  const top = topLevelOf(source.folders);
  const folderOf = new Map(source.registry.map((entry) => [entry.id, entry.folderId]));
  const known = new Set(local.map((note) => note.id));
  // A link written without an id resolves by its title, as the editor shows it (A303).
  const byTitle = new Map<string, string>();
  for (const note of local) {
    const title = note.title.trim().toLowerCase();
    if (title && !byTitle.has(title)) byTitle.set(title, note.id);
  }
  const targetOf = (link: LocalLinks['links'][number]): string | null =>
    link.noteId && known.has(link.noteId)
      ? link.noteId
      : link.noteId
        ? null
        : (byTitle.get(link.target.trim().toLowerCase()) ?? null);
  const notes = local.map((note): GraphNoteInput => {
    const folder = folderOf.get(note.id) ?? null;
    // A link to a note that is not here (never made, or deleted): an unresolved link (PEN-379).
    const unresolved = new Set<string>();
    const links = new Set<string>();
    for (const link of note.links) {
      const target = targetOf(link);
      if (target) links.add(target);
      else if (link.noteId) links.add(link.noteId);
      const name = target === null ? link.target.trim() : '';
      if (name) unresolved.add(name);
    }
    return {
      id: note.id,
      title: displayTitle(note.title),
      group: (folder !== null ? top.get(folder) : null) ?? null,
      tags: note.tags ?? [],
      links: [...links],
      ...(unresolved.size > 0 ? { unresolved: [...unresolved] } : {}),
      ...(note.attachments?.length ? { attachments: note.attachments } : {}),
    };
  });
  // Folders in sidebar order, then the top level.
  const tree = buildTree(source.folders, [], source.rootSortMode);
  const groups: GraphGroup[] = [
    ...tree.folders.map((folder) => ({ id: folder.id, name: folder.name })),
    { id: null, name: 'Top Level' },
  ];
  return { notes, groups };
}

/**
 * The last graph input, kept while what the graph shows is unchanged: the
 * notes, their titles, groups and links, and the groups. The note list
 * changes on every edit, so without this each typing pause would lay the
 * graph out again.
 */
export class GraphInputCache {
  private value: ReturnType<typeof graphInput> | null = null;

  get(local: readonly LocalLinks[], source: GraphSource): ReturnType<typeof graphInput> {
    const fresh = graphInput(local, source);
    if (this.value && sameInput(this.value, fresh)) return this.value;
    this.value = fresh;
    return fresh;
  }
}

function sameInput(a: ReturnType<typeof graphInput>, b: ReturnType<typeof graphInput>): boolean {
  return (
    sameList(a.groups, b.groups, (x, y) => x.id === y.id && x.name === y.name) &&
    sameList(
      a.notes,
      b.notes,
      (x, y) =>
        x.id === y.id &&
        x.title === y.title &&
        x.group === y.group &&
        sameList(x.tags, y.tags) &&
        sameList(x.links, y.links) &&
        sameList(x.unresolved ?? [], y.unresolved ?? []) &&
        sameList(
          x.attachments ?? [],
          y.attachments ?? [],
          (p, q) => p.path === q.path && p.name === q.name,
        ),
    )
  );
}

function sameList<T>(
  a: readonly T[],
  b: readonly T[],
  same: (x: T, y: T) => boolean = Object.is,
): boolean {
  return a === b || (a.length === b.length && a.every((each, i) => same(each, b[i]!)));
}
