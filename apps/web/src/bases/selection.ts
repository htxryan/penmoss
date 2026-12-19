/**
 * Multi-select state and bulk property merge rules for Bases (PEN-352):
 * - Checkboxes, Select All, Shift-range select, and ⌘/Ctrl-click toggle across Table, Board, Cards
 * - Auto-prunes IDs that leave the current view, clears on view change or Escape
 * - Pure bulk property value transform supporting Set, Clear, Add, and Remove
 */
import { type PropertyType, type PropertyValue, optionValuesOf } from '@penmoss/core/properties';
import { useCallback, useEffect, useMemo, useState } from 'react';

export type BulkPropertyOp = 'set' | 'add' | 'remove' | 'clear';

/** Pure range + toggle selection transition over an ordered list of visible IDs. */
export function toggleSelection(
  current: ReadonlySet<string>,
  orderedIds: readonly string[],
  id: string,
  anchor: string | null,
  shift: boolean,
): { readonly next: ReadonlySet<string>; readonly anchor: string } {
  const next = new Set(current);
  if (shift && anchor !== null) {
    const a = orderedIds.indexOf(anchor);
    const b = orderedIds.indexOf(id);
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) next.add(orderedIds[i]!);
      return { next, anchor };
    }
  }
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return { next, anchor: id };
}

/**
 * Computes the next property value (or `undefined` to remove the property) for a bulk update.
 * For `multiselect` and `list`, `add` merges unique items and `remove` drops matching items.
 */
export function computeBulkPropertyValue(
  current: PropertyValue | undefined,
  op: BulkPropertyOp,
  value: PropertyValue | undefined,
  type: PropertyType,
): PropertyValue | undefined {
  if (op === 'clear') return undefined;
  if (op === 'set') return value;
  const listLike = type === 'multiselect' || type === 'list';
  if (!listLike) return value;
  const existing = current === undefined ? [] : optionValuesOf(current);
  const incoming = value === undefined ? [] : optionValuesOf(value);
  if (op === 'add') {
    const out = [...existing];
    for (const item of incoming) {
      if (!out.includes(item)) out.push(item);
    }
    return out;
  }
  const drop = new Set(incoming);
  return existing.filter((item) => !drop.has(item));
}

/** Fields where Escape belongs to the typing, not to the selection. */
const TEXT_ENTRY =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable="true"]';

export interface BaseSelection {
  readonly selected: ReadonlySet<string>;
  readonly ids: readonly string[];
  readonly allSelected: boolean;
  readonly someSelected: boolean;
  readonly toggle: (id: string, shift?: boolean) => void;
  readonly toggleAll: () => void;
  readonly clear: () => void;
}

export function useBaseSelection(orderedIds: readonly string[], viewKey: string): BaseSelection {
  const [state, setState] = useState<{
    readonly viewKey: string;
    readonly picked: ReadonlySet<string>;
    readonly anchor: string | null;
  }>({ viewKey, picked: new Set(), anchor: null });

  const visible = useMemo(() => new Set(orderedIds), [orderedIds]);
  const selected = useMemo(() => {
    if (state.viewKey !== viewKey || state.picked.size === 0) return new Set<string>();
    const pruned = new Set<string>();
    for (const id of state.picked) if (visible.has(id)) pruned.add(id);
    return pruned;
  }, [state.picked, state.viewKey, viewKey, visible]);

  const ids = useMemo(() => orderedIds.filter((id) => selected.has(id)), [orderedIds, selected]);
  const allSelected = orderedIds.length > 0 && ids.length === orderedIds.length;
  const someSelected = ids.length > 0 && !allSelected;

  const toggle = useCallback(
    (id: string, shift = false) => {
      setState((prev) => {
        const base = prev.viewKey === viewKey ? prev.picked : new Set<string>();
        const prevAnchor = prev.viewKey === viewKey ? prev.anchor : null;
        const { next, anchor } = toggleSelection(base, orderedIds, id, prevAnchor, shift);
        return { viewKey, picked: next, anchor };
      });
    },
    [orderedIds, viewKey],
  );

  const toggleAll = useCallback(() => {
    setState((prev) => {
      const base = prev.viewKey === viewKey ? prev.picked : new Set<string>();
      const every = orderedIds.length > 0 && orderedIds.every((id) => base.has(id));
      return {
        viewKey,
        picked: every ? new Set<string>() : new Set(orderedIds),
        anchor: null,
      };
    });
  }, [orderedIds, viewKey]);

  const clear = useCallback(() => {
    setState({ viewKey, picked: new Set(), anchor: null });
  }, [viewKey]);

  useEffect(() => {
    if (ids.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], [role="dialog"]')) return;
      // Escape still clears from a row's checkbox (it has focus after a click); only a field
      // that takes typing keeps Escape for itself.
      const target = event.target as HTMLElement | null;
      if (target?.closest(TEXT_ENTRY)) return;
      event.preventDefault();
      clear();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [ids.length, clear]);

  return { selected, ids, allSelected, someSelected, toggle, toggleAll, clear };
}
