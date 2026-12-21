/**
 * Cross-platform bulk property update rules for Bases (PEN-352, PEN-409, A1985; amends A1907).
 *
 * Mac and Android share one rule for emptied lists: removing the last item from a `list` or
 * `multiselect` property (or replacing with an empty list) clears the property (`undefined`,
 * serialized as `JsonNull` on Android) rather than storing an empty array.
 */
import { optionValuesOf, type PropertyType, type PropertyValue } from '../properties';
import { counted } from '../ui-data/words';

export type BulkPropertyOp = 'set' | 'add' | 'remove' | 'clear';

export const BULK_PROPERTY_LIST_OPS: ReadonlyArray<{
  readonly value: BulkPropertyOp;
  readonly label: string;
}> = [
  { value: 'set', label: 'Replace' },
  { value: 'add', label: 'Add' },
  { value: 'remove', label: 'Remove' },
  { value: 'clear', label: 'Clear' },
];

export const BULK_PROPERTY_SCALAR_OPS: ReadonlyArray<{
  readonly value: BulkPropertyOp;
  readonly label: string;
}> = [
  { value: 'set', label: 'Set Value' },
  { value: 'clear', label: 'Clear' },
];

export const BULK_PROPERTY_COPY = {
  cleared: 'Cleared {name} on {notes}.',
  updated: 'Updated {name} on {notes}.',
  restored: 'Restored {name}.',
} as const;

/**
 * Computes the next property value (or `undefined` to remove the property) for a bulk update.
 * For `multiselect` and `list`, `add` merges unique items and `remove` drops matching items;
 * whenever a list-like result is empty, the property is cleared (`undefined`) on both Mac and Android.
 */
export function computeBulkPropertyValue(
  current: PropertyValue | undefined,
  op: BulkPropertyOp,
  value: PropertyValue | undefined,
  type: PropertyType,
): PropertyValue | undefined {
  if (op === 'clear') return undefined;
  const listLike = type === 'multiselect' || type === 'list';
  if (!listLike) return value;
  const existing = current === undefined ? [] : optionValuesOf(current);
  const incoming = value === undefined ? [] : optionValuesOf(value);
  if (op === 'set') {
    const next = type === 'multiselect' ? dedupe(incoming) : incoming;
    return next.length === 0 ? undefined : next;
  }
  if (op === 'add') {
    const out = [...existing];
    for (const item of incoming) {
      if (!out.includes(item)) out.push(item);
    }
    return out.length === 0 ? undefined : out;
  }
  const drop = new Set(incoming);
  const next = existing.filter((item) => !drop.has(item));
  return next.length === 0 ? undefined : next;
}

function dedupe(items: readonly string[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

/** Confirmation toast/snackbar copy after a bulk property edit or clear. */
export function bulkPropertySummary(op: BulkPropertyOp, name: string, count: number): string {
  const template = op === 'clear' ? BULK_PROPERTY_COPY.cleared : BULK_PROPERTY_COPY.updated;
  return template.replace('{name}', name).replace('{notes}', counted(count, 'note'));
}
