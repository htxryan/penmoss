/**
 * A base's definition (PEN-27, B3, B4): what a `.base` file holds, as Obsidian's Bases read it.
 * The base document keeps it (`@penmoss/model/base`); the renderer writes it as YAML
 * (`./yaml`). Keys Penmoss doesn't know, at the top level or in a view, are kept and written back,
 * so a file Obsidian or a plugin wrote round-trips.
 */

/** A JSON value, as YAML and the document hold alike. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** A filter: one expression, or a group of them (All, Any, None of the following are true). */
export type BaseFilter =
  | string
  | { readonly and: readonly BaseFilter[] }
  | { readonly or: readonly BaseFilter[] }
  | { readonly not: readonly BaseFilter[] };

export type SortDirection = 'ASC' | 'DESC';

export interface BaseSort {
  readonly property: string;
  readonly direction: SortDirection;
}

export interface BaseView {
  /** Penmoss's own id for the view, so two devices editing different views both keep theirs. */
  readonly id: string;
  /** `table`, `kanban` or `cards`; any other (Obsidian's List, Map, a plugin's) is kept as is. */
  readonly type: string;
  /** Unique in its base (B4). */
  readonly name: string;
  readonly filters?: BaseFilter;
  /** Its columns or card fields, in order: `file.name`, `status`, `formula.age`. */
  readonly order?: readonly string[];
  readonly sort?: readonly BaseSort[];
  readonly groupBy?: BaseSort;
  readonly groupOrder?: readonly JsonValue[];
  /** A column's summary, by property: a built-in name or one of the base's own. */
  readonly summaries?: Readonly<Record<string, string>>;
  readonly limit?: number;
  /** Every other key of the view (widths, row height, card size, picture …), in file order. */
  readonly settings?: Readonly<Record<string, JsonValue>>;
}

export interface BaseDefinition {
  /** The base's own filter ("All Views"); absent: every note. */
  readonly filters?: BaseFilter;
  /** Each formula's name and expression, in order. */
  readonly formulas: Readonly<Record<string, string>>;
  /** Each property's configuration (its `displayName`, …) by key: `status`, `formula.age`. */
  readonly properties: Readonly<Record<string, Readonly<Record<string, JsonValue>>>>;
  /** The base's own summaries: a name and its expression over `values`. */
  readonly summaries: Readonly<Record<string, string>>;
  readonly views: readonly BaseView[];
  /** Where New Note puts notes: a folder id, `/` for the top level, or absent for Automatic (B10). */
  readonly newNotesIn?: string;
  /** Top-level keys Penmoss doesn't know, kept as they were. */
  readonly extra?: Readonly<Record<string, JsonValue>>;
}

/** A base with nothing in it but one Table. */
export function emptyBase(viewId: string, filters?: BaseFilter): BaseDefinition {
  return {
    ...(filters !== undefined ? { filters } : {}),
    formulas: {},
    properties: {},
    summaries: {},
    views: [{ id: viewId, type: 'table', name: 'Table', order: ['file.name'] }],
  };
}

/** The filter a base made in a folder starts with: notes in that folder (B2). */
export function folderFilter(path: string): BaseFilter {
  return { and: [`file.inFolder(${JSON.stringify(path)})`] };
}

/** A view name not yet used in the base: `name`, or `name 2`, `name 3` … (B4). */
export function uniqueViewName(views: readonly Pick<BaseView, 'name'>[], name: string): string {
  const taken = new Set(views.map((view) => view.name.trim().toLowerCase()));
  const wanted = name.trim();
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let n = 2; ; n++) {
    const next = `${wanted} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** Why `name` can't name a view of the base (`except`: the view being renamed), or null. */
export function viewNameProblem(
  views: readonly Pick<BaseView, 'id' | 'name'>[],
  name: string,
  except?: string,
): string | null {
  const wanted = name.trim();
  if (wanted === '') return 'Give the view a name.';
  if (wanted.length > 80) return 'Use 80 characters or fewer.';
  const clash = views.some(
    (view) => view.id !== except && view.name.trim().toLowerCase() === wanted.toLowerCase(),
  );
  return clash ? 'This base already has a view with that name.' : null;
}
