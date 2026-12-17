/**
 * Plugin layouts (PEN-376): a view whose `type` a plugin draws (Map is the first). The app runs
 * the query as for any view and hands the plugin's frame the view's rows, with every property
 * its options name added to the columns, so a Map's coordinates come with each row even when the
 * view doesn't show them as a column.
 */
import type { JsonValue, BaseView } from './definition';
import type { QueryJson } from './query';

/** One row as a layout's frame gets it: its note, its title, and each column's value. */
export interface LayoutRow {
  readonly id: string;
  readonly title: string;
  readonly key?: string;
  readonly values: Readonly<Record<string, JsonValue>>;
  readonly types?: Readonly<Record<string, string>>;
}

/** What a plugin layout's frame draws (`baseView.get`, `baseView.changed`). */
export interface LayoutState {
  readonly base: { readonly id: string | null; readonly title: string };
  readonly view: {
    readonly id: string;
    readonly name: string;
    readonly type: string;
    readonly settings: Readonly<Record<string, JsonValue>>;
  };
  readonly columns: readonly { readonly id: string; readonly label: string }[];
  readonly rows: readonly LayoutRow[];
  readonly groups: readonly { readonly label: string; readonly rows: readonly string[] }[] | null;
  readonly total: number;
  readonly embedded: boolean;
  readonly readOnly: boolean;
}

/** The properties a layout's Property options name in this view (`note.coordinates` …). */
export function optionProperties(
  view: BaseView,
  options: readonly { readonly key: string; readonly type: string }[],
): string[] {
  const out: string[] = [];
  for (const option of options) {
    if (option.type !== 'property') continue;
    const value = view.settings?.[option.key];
    if (typeof value === 'string' && value.trim() !== '' && !out.includes(value)) out.push(value);
  }
  return out;
}

/** The view with `ids` added to its columns (once each), so the query gives their values. */
export function withColumns(view: BaseView, ids: readonly string[]): BaseView {
  const order = view.order?.length ? [...view.order] : ['file.name'];
  const bare = (id: string) => (id.startsWith('note.') ? id.slice(5) : id);
  for (const id of ids) {
    if (!order.some((each) => bare(each) === bare(id))) order.push(id);
  }
  return { ...view, order };
}

/** A layout's state from the query's JSON: rows titled, settings as the view keeps them. */
export function layoutState(
  json: QueryJson,
  view: BaseView,
  titleOf: (id: string) => string,
  base: { readonly id: string | null; readonly title: string },
  where: { readonly embedded: boolean; readonly readOnly: boolean },
): LayoutState {
  return {
    base,
    view: { id: view.id, name: view.name, type: view.type, settings: view.settings ?? {} },
    columns: json.columns.map((column) => ({ id: column.id, label: column.label })),
    rows: json.rows.map((row) => ({
      id: row.id,
      title: titleOf(row.id),
      ...(row.key ? { key: row.key } : {}),
      values: row.values,
      ...(row.types ? { types: row.types } : {}),
    })),
    groups: json.groups?.map((group) => ({ label: group.label, rows: group.rows })) ?? null,
    total: json.total,
    embedded: where.embedded,
    readOnly: where.readOnly,
  };
}

/** The base with `view` in place of its view of the same id (to query a view with more columns). */
export function withView<B extends { readonly views: readonly BaseView[] }>(
  base: B,
  view: BaseView,
): B {
  return { ...base, views: base.views.map((each) => (each.id === view.id ? view : each)) };
}
