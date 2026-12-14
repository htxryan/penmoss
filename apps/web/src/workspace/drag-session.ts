/**
 * Shared in-flight folder-tree drag state across all open notebooks' FolderTree instances.
 *
 * Enables:
 * - Cross-notebook drag-and-drop (moving notes, folders, or mixed selections from one notebook's
 *   tree into another's folder or top level).
 * - Coordinated `.tree[data-tree-dragging="true"]` styling across all trees while a drag is active.
 * - Guaranteed cleanup via a global `window` `dragend` listener so drag state never gets stuck if
 *   the dragged row unmounts during remote sync or navigation.
 */
import type { WorkspaceTree } from '@penmoss/core/workspace';
import { useSyncExternalStore } from 'react';
import type { Source } from '../sources/registry';
import type { ItemRef } from './model';

export interface DragSession {
  /** The source notebook where the drag began (empty string when outside a SourceScope). */
  readonly sourceId: string;
  readonly source: Source | null;
  /** Snapshot of the source notebook's folder tree at drag start (for cross-notebook transfers). */
  readonly tree: WorkspaceTree;
  /** Deduplicated top-level items being moved, in visible tree order. */
  readonly items: readonly ItemRef[];
  /** Every selected row key in flight (including descendants of selected folders), for dimming and pinning. */
  readonly draggingKeys: ReadonlySet<string>;
  /** The row the pointer started dragging on. */
  readonly primary: ItemRef;
  /** Clears the source tree's selection after a successful cross-notebook move. */
  readonly clearSelection: () => void;
}

let active: DragSession | null = null;
const listeners = new Set<() => void>();
let cleanupBound = false;

function notify() {
  for (const listener of listeners) listener();
}

function bindGlobalCleanup() {
  if (cleanupBound || typeof window === 'undefined') return;
  cleanupBound = true;
  // Safety net: if a dragged row unmounts mid-drag (e.g. remote sync), dragend may never reach
  // the originating React tree, or may be skipped entirely until the next pointer interaction.
  window.addEventListener('dragend', endDragSession, true);
  window.addEventListener('pointerdown', endDragSession, true);
}

/** Begins a tree drag session, replacing any stale one. */
export function startDragSession(session: DragSession): void {
  bindGlobalCleanup();
  active = session;
  notify();
}

/** Returns the currently active tree drag session, or null when idle. */
export function getDragSession(): DragSession | null {
  return active;
}

/** Clears the active tree drag session if one is in flight. */
export function endDragSession(): void {
  if (active === null) return;
  active = null;
  notify();
}

export function subscribeDragSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Subscribes a React component to the active tree drag session. */
export function useDragSession(): DragSession | null {
  return useSyncExternalStore(subscribeDragSession, getDragSession, () => null);
}
