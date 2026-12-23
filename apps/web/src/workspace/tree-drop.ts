/**
 * Dragging rows in the folder tree (T7): a drop on a row goes beside or into it; on the tree's
 * empty space, to the top level. Supports single and multi-select drags (notes, folders, and
 * mixed selections), real-time drop validation, sort-mode aware drop targets, spring-loaded
 * folder expansion, smooth edge auto-scroll, custom drag ghost, Quick Access multi-note pinning,
 * and cross-notebook drag-and-drop.
 */
import type { FolderNode, WorkspaceTree } from '@penmoss/core/workspace';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type DragEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { NOTE_DRAG_TYPE, NOTES_DRAG_TYPE } from '../notes';
import type { GitSource } from '../sources';
import type { ToastTone } from '../toasts';
import {
  endDragSession,
  getDragSession,
  startDragSession,
  useDragSession,
  type DragSession,
} from './drag-session';
import {
  dropZone,
  isFolderDescendant,
  itemsInTreeOrder,
  nameClash,
  parentOf,
  planDrop,
  rowKey,
  sortModeOf,
  type DropTarget,
  type DropZone,
  type ItemRef,
  type MovePlan,
  type Row,
} from './model';
import { placesOf, type Place } from './moved';
import { rowElement } from './tree-dom';

/** Where a drop would land now: on a row, on the top level, or nowhere. */
export type DropHint = { readonly key: string; readonly zone: DropZone } | 'root' | null;

const SPRING_EXPAND_MS = 500;
const SCROLL_EDGE_PX = 36;
const SCROLL_MIN_SPEED = 2;
const SCROLL_MAX_SPEED = 14;
const EMPTY_KEYS: ReadonlySet<string> = new Set();

export type DropValidation =
  { readonly valid: true } | { readonly valid: false; readonly reason: 'cycle' | 'noop' };

/**
 * Normalises a raw pointer drop target according to sort mode (or cross-notebook rules):
 * - Cross-notebook drops always land inside a folder or at root.
 * - Hovering a folder whose parent is non-Manual forces `zone: 'inside'` across 100% of the row
 *   (for notes and folders alike).
 * - Hovering a note inside a non-Manual folder (or non-Manual root) resolves to `'inside'` its
 *   parent folder (or `{ kind: 'root' }`) so a misleading before/after bar is never drawn.
 */
export function resolveDropTarget(
  tree: WorkspaceTree,
  raw: DropTarget,
  crossNotebook: boolean,
): DropTarget | null {
  if (raw.kind === 'root') return raw;
  if (raw.kind === 'folder') {
    const folder = tree.byId.get(raw.id);
    if (!folder) return null;
    if (crossNotebook || sortModeOf(tree, folder.effectiveParentId) !== 'manual') {
      return { kind: 'folder', id: raw.id, zone: 'inside' };
    }
    return raw;
  }
  const parentId = parentOf(tree, raw);
  if (crossNotebook || sortModeOf(tree, parentId) !== 'manual') {
    return parentId !== null ? { kind: 'folder', id: parentId, zone: 'inside' } : { kind: 'root' };
  }
  return raw;
}

/** The folder a resolved drop target places items into (null: top level). */
function destinationParent(tree: WorkspaceTree, target: DropTarget): string | null {
  if (target.kind === 'root') return null;
  if (target.kind === 'folder' && target.zone === 'inside') return target.id;
  return parentOf(tree, target);
}

/**
 * Validates a same-notebook drop in real time (used by both `onDragOver` and `onDrop`):
 * - Rejects dropping onto any currently-dragged row (clean no-op, never scrambles multi-select).
 * - Rejects moving any dragged folder into itself or a descendant (cycle).
 * - Rejects drops where no dragged item would actually move (no-op).
 */
export function validateSameNotebookDrop(
  tree: WorkspaceTree,
  items: readonly ItemRef[],
  target: DropTarget,
  draggingKeys: ReadonlySet<string>,
): DropValidation {
  if (items.length === 0) return { valid: false, reason: 'noop' };
  if (target.kind !== 'root' && draggingKeys.has(rowKey(target))) {
    return { valid: false, reason: 'noop' };
  }
  const dest = destinationParent(tree, target);
  if (dest !== null && !tree.byId.has(dest)) return { valid: false, reason: 'noop' };
  for (const item of items) {
    if (item.kind === 'folder' && isFolderDescendant(tree, dest, item.id)) {
      return { valid: false, reason: 'cycle' };
    }
  }
  let hasMove = false;
  for (const item of items) {
    const plan = planDrop(tree, item, target);
    if (plan.type === 'refused') return { valid: false, reason: 'cycle' };
    if (plan.type === 'move') hasMove = true;
  }
  return hasMove ? { valid: true } : { valid: false, reason: 'noop' };
}

/**
 * Determines which items a drag starting on `row` carries, in visible tree order with redundant
 * descendants deduplicated, plus all row keys visually in flight.
 */
export function computeDragSelection(
  tree: WorkspaceTree,
  row: Row,
  selected: readonly string[],
  pickedFolders: readonly string[],
): {
  readonly items: readonly ItemRef[];
  readonly draggingKeys: ReadonlySet<string>;
  readonly multi: boolean;
} {
  const inSelection =
    (row.kind === 'note' && selected.includes(row.id)) ||
    (row.kind === 'folder' && pickedFolders.includes(row.id));
  const totalSelected = selected.length + pickedFolders.length;
  if (inSelection && totalSelected > 1) {
    const raw: ItemRef[] = [
      ...pickedFolders.map((id): ItemRef => ({ kind: 'folder', id })),
      ...selected.map((id): ItemRef => ({ kind: 'note', id })),
    ];
    const items = itemsInTreeOrder(tree, raw);
    const draggingKeys = new Set<string>([row.key, ...raw.map(rowKey)]);
    return {
      items: items.length > 0 ? items : [{ kind: row.kind, id: row.id }],
      draggingKeys,
      multi: true,
    };
  }
  return {
    items: [{ kind: row.kind, id: row.id }],
    draggingKeys: new Set([row.key]),
    multi: false,
  };
}

/** Order in which batch items are applied so their relative order is preserved at `target`. */
export function batchDropOrder(items: readonly ItemRef[], target: DropTarget): readonly ItemRef[] {
  return target.kind !== 'root' && target.zone === 'after' ? [...items].reverse() : items;
}

/** Converts a resolved drop target to a row/root visual drop hint. */
export function hintForTarget(target: DropTarget): DropHint {
  return target.kind === 'root' ? 'root' : { key: rowKey(target), zone: target.zone };
}

function sameHint(a: DropHint, b: DropHint): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === 'root' || b === 'root') return false;
  return a.key === b.key && a.zone === b.zone;
}

/** Finds the nearest scrollable ancestor for edge auto-scroll during a drag. */
function findScrollContainer(element: HTMLElement | null): HTMLElement | null {
  for (let each = element?.parentElement ?? null; each; each = each.parentElement) {
    const style = getComputedStyle(each);
    if (
      each.scrollHeight > each.clientHeight + 1 &&
      (style.overflowY === 'auto' || style.overflowY === 'scroll')
    ) {
      return each;
    }
  }
  return null;
}

/** Creates an off-screen themed drag preview pill for `setDragImage`. */
function createDragGhost(label: string, count: number): HTMLDivElement {
  const ghost = document.createElement('div');
  ghost.className = 'tree-drag-ghost';
  const text = document.createElement('span');
  text.className = 'tree-drag-ghost-label';
  text.textContent = label;
  ghost.appendChild(text);
  if (count > 1) {
    const badge = document.createElement('span');
    badge.className = 'tree-drag-ghost-count';
    badge.textContent = String(count);
    ghost.appendChild(badge);
  }
  document.body.appendChild(ghost);
  return ghost;
}

export interface TreeDrop {
  readonly dropHint: DropHint;
  /** Row keys currently being dragged from this notebook (dimmed & pinned in virtual list). */
  readonly draggingKeys: ReadonlySet<string>;
  /** True while any tree drag is active across any open notebook. */
  readonly isTreeDragging: boolean;
  readonly onDragStart: (event: DragEvent<HTMLDivElement>) => void;
  readonly onDragEnd: () => void;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDragLeave: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
}

/** The tree's drag and drop: `run` applies a drop's move, and its row then takes focus. */
export function useTreeDrop({
  tree,
  treeRef,
  source,
  expanded,
  onExpandFolder,
  rowOf,
  selected,
  setSelection,
  pickedFolders,
  setPicked,
  run,
  freshTree,
  onClash,
  onCrossNotebookDrop,
  onMoved,
  onMessage,
  focusRow,
}: {
  tree: WorkspaceTree;
  treeRef: RefObject<HTMLDivElement | null>;
  source: GitSource | null;
  expanded: ReadonlySet<string>;
  onExpandFolder: (folderId: string) => void;
  rowOf: (element: HTMLElement | null) => Row | undefined;
  selected: readonly string[];
  setSelection: Dispatch<SetStateAction<readonly string[]>>;
  pickedFolders: readonly string[];
  setPicked: Dispatch<SetStateAction<readonly string[]>>;
  run: (plan: MovePlan) => boolean;
  /** The tree as the last move left it, for each of several moves in turn. */
  freshTree: () => WorkspaceTree;
  /** A single folder dropped beside one of the same name: asked first, nothing moves (PEN-311 item 10). */
  onClash: (plan: MovePlan, existing: FolderNode) => void;
  /** Items dragged from another open notebook into `folderId` (null: top level) of this notebook. */
  onCrossNotebookDrop: (session: DragSession, folderId: string | null) => void;
  /** A drop moved something: where each item was before it. */
  onMoved: (before: readonly Place[]) => void;
  /** User-facing status/error toast. */
  onMessage: (text: string, tone?: ToastTone) => void;
  focusRow: (key: string) => void;
}): TreeDrop {
  const session = useDragSession();
  const [dropHint, setDropHint] = useState<DropHint>(null);

  // Spring-loaded folder auto-expand state.
  const springFolderRef = useRef<string | null>(null);
  const springTimerRef = useRef<number | null>(null);

  // Edge auto-scroll state.
  const scrollFrameRef = useRef(0);
  const scrollVelocityRef = useRef(0);
  const scrollTargetRef = useRef<HTMLElement | null>(null);

  const clearSpringTimer = useCallback(() => {
    if (springTimerRef.current !== null) {
      window.clearTimeout(springTimerRef.current);
      springTimerRef.current = null;
    }
    springFolderRef.current = null;
  }, []);

  const stopAutoScroll = useCallback(() => {
    scrollVelocityRef.current = 0;
    scrollTargetRef.current = null;
    if (scrollFrameRef.current) {
      cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = 0;
    }
  }, []);

  const updateAutoScroll = useCallback(
    (clientY: number) => {
      const scroller = findScrollContainer(treeRef.current);
      if (!scroller) {
        stopAutoScroll();
        return;
      }
      const rect = scroller.getBoundingClientRect();
      const distTop = clientY - rect.top;
      const distBottom = rect.bottom - clientY;
      let velocity = 0;
      if (distTop >= 0 && distTop < SCROLL_EDGE_PX && scroller.scrollTop > 0) {
        const factor = (SCROLL_EDGE_PX - distTop) / SCROLL_EDGE_PX;
        velocity = -Math.max(SCROLL_MIN_SPEED, Math.round(factor * SCROLL_MAX_SPEED));
      } else if (
        distBottom >= 0 &&
        distBottom < SCROLL_EDGE_PX &&
        scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight
      ) {
        const factor = (SCROLL_EDGE_PX - distBottom) / SCROLL_EDGE_PX;
        velocity = Math.max(SCROLL_MIN_SPEED, Math.round(factor * SCROLL_MAX_SPEED));
      }
      if (velocity === 0) {
        stopAutoScroll();
        return;
      }
      scrollVelocityRef.current = velocity;
      scrollTargetRef.current = scroller;
      if (!scrollFrameRef.current) {
        const step = () => {
          const el = scrollTargetRef.current;
          const v = scrollVelocityRef.current;
          if (!el || v === 0) {
            scrollFrameRef.current = 0;
            return;
          }
          el.scrollTop += v;
          scrollFrameRef.current = requestAnimationFrame(step);
        };
        scrollFrameRef.current = requestAnimationFrame(step);
      }
    },
    [treeRef, stopAutoScroll],
  );

  // Clear local drag feedback whenever the global drag session ends (including unmount or remote sync).
  useEffect(() => {
    if (session === null) {
      setDropHint(null);
      clearSpringTimer();
      stopAutoScroll();
    }
  }, [session, clearSpringTimer, stopAutoScroll]);

  useEffect(() => {
    return () => {
      clearSpringTimer();
      stopAutoScroll();
    };
  }, [clearSpringTimer, stopAutoScroll]);

  const rawDropTarget = (event: DragEvent<HTMLElement>): DropTarget | null => {
    const targetEl = event.target as HTMLElement;
    // Virtualisation spacer elements are never drop targets.
    if (targetEl.closest('.tree-gap')) return null;
    // Dragging over an open empty folder's "Empty" row drops inside that folder, not to root.
    const emptyEl = targetEl.closest<HTMLElement>('[data-empty-folder]');
    if (emptyEl?.dataset.emptyFolder) {
      return { kind: 'folder', id: emptyEl.dataset.emptyFolder, zone: 'inside' };
    }
    const element = rowElement(event);
    const row = rowOf(element);
    if (!element || !row) return { kind: 'root' };
    const rect = element.getBoundingClientRect();
    const zone = dropZone(row.kind, event.clientY - rect.top, rect.height);
    return { kind: row.kind, id: row.id, zone };
  };

  const sourceId = source?.id ?? '';

  const onDragStart = (event: DragEvent<HTMLDivElement>) => {
    const row = rowOf(rowElement(event));
    if (!row) return;
    const { items, draggingKeys, multi } = computeDragSelection(tree, row, selected, pickedFolders);
    if (!multi && (selected.length > 1 || pickedFolders.length > 0)) {
      setSelection(row.kind === 'note' ? [row.id] : []);
      setPicked([]);
    }
    const primary: ItemRef = { kind: row.kind, id: row.id };
    startDragSession({
      sourceId,
      source,
      tree,
      items,
      draggingKeys,
      primary,
      clearSelection: () => {
        setSelection([]);
        setPicked([]);
      },
    });
    const allNotes = items.every((item) => item.kind === 'note');
    // Copy too: notes dropped on Quick Access are pinned there, not moved (T53 item 10).
    event.dataTransfer.effectAllowed = allNotes ? 'copyMove' : 'move';
    const primaryLabel = row.kind === 'folder' ? row.name : row.title;
    event.dataTransfer.setData('text/plain', primaryLabel);
    if (allNotes && items.length > 0) {
      event.dataTransfer.setData(NOTE_DRAG_TYPE, items[0]!.id);
      if (items.length > 1) {
        event.dataTransfer.setData(NOTES_DRAG_TYPE, JSON.stringify(items.map((item) => item.id)));
      }
    }
    if (typeof document !== 'undefined' && typeof event.dataTransfer.setDragImage === 'function') {
      const ghost = createDragGhost(primaryLabel, items.length);
      event.dataTransfer.setDragImage(ghost, 12, 14);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => ghost.remove());
      } else {
        setTimeout(() => ghost.remove(), 0);
      }
    }
  };

  const onDragEnd = () => {
    clearSpringTimer();
    stopAutoScroll();
    setDropHint(null);
    endDragSession();
  };

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    const active = getDragSession();
    if (!active) return;
    updateAutoScroll(event.clientY);
    const raw = rawDropTarget(event);
    if (!raw) {
      clearSpringTimer();
      setDropHint((prev) => (prev === null ? prev : null));
      return;
    }
    const crossNotebook = active.source !== null && source !== null && active.sourceId !== sourceId;
    const resolved = resolveDropTarget(tree, raw, crossNotebook);
    if (!resolved) {
      clearSpringTimer();
      setDropHint((prev) => (prev === null ? prev : null));
      return;
    }
    if (!crossNotebook) {
      const check = validateSameNotebookDrop(tree, active.items, resolved, active.draggingKeys);
      if (!check.valid) {
        event.dataTransfer.dropEffect = 'none';
        clearSpringTimer();
        setDropHint((prev) => (prev === null ? prev : null));
        return;
      }
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const nextHint = hintForTarget(resolved);
    setDropHint((previous) => (sameHint(previous, nextHint) ? previous : nextHint));

    // Spring-loaded auto-expand when hovering inside a collapsed folder.
    if (resolved.kind === 'folder' && resolved.zone === 'inside' && !expanded.has(resolved.id)) {
      if (springFolderRef.current !== resolved.id) {
        clearSpringTimer();
        const folderId = resolved.id;
        springFolderRef.current = folderId;
        springTimerRef.current = window.setTimeout(() => {
          springTimerRef.current = null;
          springFolderRef.current = null;
          onExpandFolder(folderId);
        }, SPRING_EXPAND_MS);
      }
    } else {
      clearSpringTimer();
    }
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    const active = getDragSession();
    if (!active) return;
    const raw = rawDropTarget(event);
    clearSpringTimer();
    stopAutoScroll();
    setDropHint(null);
    endDragSession();
    if (!raw) return;
    const crossNotebook = active.source !== null && source !== null && active.sourceId !== sourceId;
    const resolved = resolveDropTarget(tree, raw, crossNotebook);
    if (!resolved) return;
    event.preventDefault();

    if (crossNotebook) {
      const destFolderId = resolved.kind === 'folder' ? resolved.id : null;
      onCrossNotebookDrop(active, destFolderId);
      return;
    }

    const { items, primary, draggingKeys } = active;
    const before = placesOf(tree, items);
    if (items.length === 1) {
      const item = items[0]!;
      const plan = planDrop(tree, item, resolved);
      const existing = nameClash(tree, plan);
      if (existing) {
        onClash(plan, existing);
        return;
      }
      if (run(plan)) {
        onMoved(before);
        focusRow(rowKey(item));
      }
      return;
    }

    const check = validateSameNotebookDrop(tree, items, resolved, draggingKeys);
    if (!check.valid) {
      if (check.reason === 'cycle') {
        onMessage('A folder cannot move into itself or one of its subfolders.', 'error');
      }
      return;
    }

    const ordered = batchDropOrder(items, resolved);
    let moved = false;
    const clashes: string[] = [];
    for (const item of ordered) {
      if (resolved.kind === item.kind && resolved.id === item.id) continue;
      const now = freshTree();
      const plan = planDrop(now, item, resolved);
      const existing = nameClash(now, plan);
      if (existing) {
        clashes.push(now.byId.get(item.id)?.name ?? existing.name);
        continue;
      }
      moved = run(plan) || moved;
    }
    if (clashes.length === 1) {
      onMessage(
        `Skipped “${clashes[0]}” because a folder with that name already exists there.`,
        'error',
      );
    } else if (clashes.length > 1) {
      onMessage(`Skipped ${clashes.length} folders whose names already exist there.`, 'error');
    }
    if (moved) {
      onMoved(before);
      focusRow(rowKey(primary));
    }
  };

  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDropHint(null);
      clearSpringTimer();
      stopAutoScroll();
    }
  };

  const draggingKeys = useMemo(
    () => (session && session.sourceId === sourceId ? session.draggingKeys : EMPTY_KEYS),
    [session, sourceId],
  );

  return {
    dropHint,
    draggingKeys,
    isTreeDragging: session !== null,
    onDragStart,
    onDragEnd,
    onDragOver,
    onDragLeave,
    onDrop,
  };
}
